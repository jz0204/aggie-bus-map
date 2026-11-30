"""TAMU route geometry and service-day timetables."""

from collections import defaultdict
import csv
import hashlib
from datetime import datetime, time, timedelta
import io
import json
from pathlib import Path
from zipfile import ZipFile
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
CENTRAL = ZoneInfo("America/Chicago")
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def meters(a, b):
    # Local tangent-plane projection for the Bryan–College Station service area.
    return (((a[0] - b[0]) * 110870) ** 2 + ((a[1] - b[1]) * 95880) ** 2) ** 0.5


def seconds(value):
    h, m, s = map(int, value.split(":"))
    return h * 3600 + m * 60 + s


def align(stops, shape):
    """Match repeated stops on loops in travel order, including the return to the terminal."""
    start = 0
    matches, error = [], 0
    for stop in stops:
        distances = [meters(stop, point) for point in shape[start:]]
        best = min(distances)
        index = start + next(
            i for i, distance in enumerate(distances) if distance <= best + 3
        )
        matches.append(index)
        error += meters(stop, shape[index])
        start = min(index + 1, len(shape) - 1)
    return error, matches


class Network:
    def __init__(
        self, data, timetable=None, calendars=None, exceptions=None, dates=None
    ):
        self.data = data
        self.timetable = timetable or {}
        self.calendars = calendars or {}
        self.exceptions = exceptions or {}
        self.dates = dates
        self.generation = "gtfs" if dates else "reference"
        self.version = self.generation
        stops = data["stops"]
        for index, p in enumerate(data["patterns"]):
            p["id"] = index
            points = [stops[s]["pos"] for s in p["stops"]]
            keys = p.pop("shapes", [])
            options = [
                (align(points, data["shapes"][k]), k)
                for k in keys
                if data["shapes"].get(k)
            ]
            if options:
                (_, p["indices"]), p["shape"] = min(
                    options, key=lambda option: option[0][0]
                )
            else:
                key = f"stops-{index}"
                data["shapes"][key] = points
                p["shape"], p["indices"] = key, list(range(len(points)))

    @classmethod
    def reference(cls):
        return cls(json.loads((ROOT / "data/reference.json").read_text()))

    def in_calendar(self, epoch):
        if not self.dates:
            return False
        day = datetime.fromtimestamp(epoch, CENTRAL).date()
        # Trips using 24:xx on the final service day are still valid after midnight.
        if self.dates[0] <= day <= self.dates[1]:
            return True
        if day == self.dates[1] + timedelta(days=1):
            return any(self.trips_at(epoch, horizon=0).values())
        return False

    def service_runs(self, service, day):
        override = self.exceptions.get((service, day))
        if override is not None:
            return override
        calendar = self.calendars.get(service)
        return bool(
            calendar
            and calendar[0] <= day <= calendar[1]
            and calendar[2][day.weekday()]
        )

    def trips_at(self, epoch, horizon=7200):
        local_day = datetime.fromtimestamp(epoch, CENTRAL).date()
        result = defaultdict(list)
        for offset in (-1, 0, 1):
            day = local_day + timedelta(days=offset)
            # GTFS time is measured from local noon minus 12 hours on the service day.
            midnight = int(datetime.combine(day, time(12), CENTRAL).timestamp()) - 43200
            active = {}
            for pid, trips in self.timetable.items():
                for service, arr, dep in trips:
                    if service not in active:
                        active[service] = self.service_runs(service, day)
                    if not active[service] or midnight + arr[-1] < epoch:
                        continue
                    if midnight + dep[0] <= epoch + horizon:
                        result[pid].append((midnight, arr, dep))
        return result

    def metadata(self, now):
        return {
            **self.data,
            "mode": "scheduled" if self.in_calendar(now) else "reference",
            "source": self.generation,
            "version": self.version,
            "validThrough": str(self.dates[1]) if self.dates else None,
        }


def load_gtfs(source):
    def day(value):
        return datetime.strptime(value, "%Y%m%d").date()

    with ZipFile(source) as archive:
        version = hashlib.sha256(
            str([(i.filename, i.CRC) for i in archive.infolist()]).encode()
        ).hexdigest()[:16]
        members = {Path(k).name: k for k in archive.namelist()}
        if sum(i.file_size for i in archive.infolist()) > 300 * 1024**2:
            raise ValueError("GTFS exceeds import limit")

        def table(name):
            entry = members.get(name + ".txt")
            if entry:
                with (
                    archive.open(entry) as obj,
                    io.TextIOWrapper(obj, encoding="utf-8-sig", newline="") as stream,
                ):
                    yield from csv.DictReader(stream)

        raw_routes = list(table("routes"))
        ids = {
            r["route_id"]: r["route_short_name"].strip() or r["route_id"]
            for r in raw_routes
        }
        routes = {
            ids[r["route_id"]]: {
                "name": r["route_long_name"] or ids[r["route_id"]],
                "color": "#" + (r.get("route_color") or "762739"),
            }
            for r in raw_routes
        }
        stops = {
            r["stop_id"]: {
                "name": r["stop_name"],
                "code": r.get("stop_code") or r["stop_id"],
                "pos": [float(r["stop_lat"]), float(r["stop_lon"])],
            }
            for r in table("stops")
            if r.get("stop_lat") and r.get("stop_lon")
        }
        lines = defaultdict(list)
        for r in table("shapes"):
            lines[r["shape_id"]].append(
                (
                    int(r["shape_pt_sequence"]),
                    [float(r["shape_pt_lat"]), float(r["shape_pt_lon"])],
                )
            )
        shapes = {k: [p for _, p in sorted(v)] for k, v in lines.items()}
        trips = {r["trip_id"]: r for r in table("trips")}
        groups = defaultdict(list)
        for r in table("stop_times"):
            if r["stop_id"] in stops:
                groups[r["trip_id"]].append((int(r["stop_sequence"]), r))
        calendar = {
            r["service_id"]: (
                day(r["start_date"]),
                day(r["end_date"]),
                [r[k] == "1" for k in DAYS],
            )
            for r in table("calendar")
        }
        exceptions = {
            (r["service_id"], day(r["date"])): r["exception_type"] == "1"
            for r in table("calendar_dates")
        }
        freq = defaultdict(list)
        for r in table("frequencies"):
            freq[r["trip_id"]].append(r)
    dates = [d for start, end, _ in calendar.values() for d in (start, end)] + [
        d for _, d in exceptions
    ]
    patterns, pattern_ids, services = [], {}, defaultdict(list)
    for tid, rows in groups.items():
        if tid not in trips or len(rows) < 2:
            continue
        tr = trips[tid]
        rows = [r for _, r in sorted(rows, key=lambda item: item[0])]
        stop_ids = tuple(r["stop_id"] for r in rows)
        board = tuple(r.get("pickup_type", "") in ("", "0") for r in rows)
        alight = tuple(r.get("drop_off_type", "") in ("", "0") for r in rows)
        rid, direction, shape = (
            ids[tr["route_id"]],
            tr.get("direction_id", "0"),
            tr.get("shape_id"),
        )
        key = (rid, direction, shape, stop_ids, board, alight)
        arr = [
            seconds(t)
            if (t := r.get("arrival_time") or r.get("departure_time"))
            else None
            for r in rows
        ]
        dep = [
            seconds(t)
            if (t := r.get("departure_time") or r.get("arrival_time"))
            else None
            for r in rows
        ]
        if arr[0] is None or arr[-1] is None:
            continue
        last = 0
        for i in range(1, len(arr)):
            if arr[i] is not None:
                for j in range(last + 1, i):
                    arr[j] = dep[j] = round(
                        dep[last] + (arr[i] - dep[last]) * (j - last) / (i - last)
                    )
                last = i
        if any(d < a for a, d in zip(arr, dep)) or any(
            a < d for d, a in zip(dep, arr[1:])
        ):
            continue
        if key not in pattern_ids:
            pattern_ids[key] = len(patterns)
            patterns.append(
                {
                    "route": rid,
                    "direction": direction,
                    "stops": stop_ids,
                    "shapes": [shape],
                    "times": [s - arr[0] for s in arr],
                    "board": board,
                    "alight": alight,
                }
            )
        pid = pattern_ids[key]
        if tid in freq:
            # An interval without exact_times is headway service, not a dated departure.
            for block in freq[tid]:
                if block.get("exact_times") == "1":
                    for start in range(
                        seconds(block["start_time"]),
                        seconds(block["end_time"]),
                        int(block["headway_secs"]),
                    ):
                        delta = start - dep[0]
                        services[pid].append(
                            (
                                tr["service_id"],
                                [t + delta for t in arr],
                                [t + delta for t in dep],
                            )
                        )
        else:
            services[pid].append((tr["service_id"], arr, dep))
    if not patterns or not dates or not services:
        raise ValueError("GTFS contains no dated trips")
    network = Network(
        dict(routes=routes, stops=stops, shapes=shapes, patterns=patterns),
        services,
        calendar,
        exceptions,
        (min(dates), max(dates)),
    )
    network.version = version
    return network

"""Find walk–ride–walk and one-transfer journeys using directed stop patterns."""

from collections import defaultdict
from functools import lru_cache
from .network import meters

ACCESS_METERS = 1100
TRANSFER_METERS = 350
TERMINAL_TRANSFER_METERS = 600
HORIZON = 7200


class Planner:
    def __init__(self, network, walking):
        self.network = network
        self.walking = walking
        self.stops = network.data["stops"]
        self.transfer_targets = {
            a: [
                b
                for b, end in self.stops.items()
                if b != a
                and meters(start["pos"], end["pos"]) <= self.transfer_limit(start, end)
            ]
            for a, start in self.stops.items()
        }

    @lru_cache(maxsize=4096)
    def transfer(self, a, b):
        start, end = self.stops[a], self.stops[b]
        return self.walk(start, end, self.transfer_limit(start, end))

    @staticmethod
    def transfer_limit(start, end):
        return (
            TERMINAL_TRANSFER_METERS
            if start["name"] == end["name"]
            else TRANSFER_METERS
        )

    def walk(self, start, end, limit):
        leg = self.walking.leg(start["pos"], end["pos"], limit)
        if leg:
            leg.update(start=start["name"], end=end["name"])
        return leg

    def access(self, point, reverse=False):
        found = {}
        for sid, stop in self.stops.items():
            start, end = (stop, point) if reverse else (point, stop)
            leg = self.walk(start, end, ACCESS_METERS)
            if leg:
                found[sid] = leg
        return found

    @staticmethod
    def store(labels, stop, when, legs):
        if stop not in labels or when < labels[stop][0]:
            labels[stop] = (when, legs)

    def rides(self, labels, trips, scheduled, cutoff):
        results = {}
        for p in self.network.data["patterns"]:
            ids, route, pid = p["stops"], p["route"], p["id"]
            # Undated previews use standard numbered routes. Calendar-specific
            # combinations are available in the directory and in actual timetables.
            if not scheduled and not route.isdigit():
                continue
            for board, sid in enumerate(ids[:-1]):
                if sid not in labels or ("board" in p and not p["board"][board]):
                    continue
                ready, prev = labels[sid]
                if scheduled:
                    runs = (
                        (base + dep[board], [base + a for a in arr])
                        for base, arr, dep in trips[pid]
                        if ready <= base + dep[board] <= cutoff
                    )
                else:
                    runs = [
                        (ready, [ready + t - p["times"][board] for t in p["times"]])
                    ]
                for depart, arrives in runs:
                    for end in range(board + 1, len(ids)):
                        target = ids[end]
                        if target == sid or ("alight" in p and not p["alight"][end]):
                            continue
                        when = arrives[end]
                        if when <= depart or (
                            target in results and results[target][0] <= when
                        ):
                            continue
                        leg = {
                            "kind": "ride",
                            "route": route,
                            "start": self.stops[sid]["name"],
                            "end": self.stops[target]["name"],
                            "boardId": sid,
                            "alightId": target,
                            "stopCount": end - board,
                            "seconds": when - depart,
                            "pattern": pid,
                            "boardIndex": board,
                            "alightIndex": end,
                            "depart": depart if scheduled else None,
                            "arrive": when if scheduled else None,
                        }
                        results[target] = (when, [*prev, leg])
        return results

    def materialize(self, legs, elapsed, scheduled):
        output = []
        for step in legs:
            if step["kind"] == "ride":
                p = self.network.data["patterns"][step["pattern"]]
                a, b = step["boardIndex"], step["alightIndex"]
                path = self.network.data["shapes"][p["shape"]][
                    p["indices"][a] : p["indices"][b] + 1
                ]
                step = {
                    **step,
                    "points": [
                        self.stops[step["boardId"]]["pos"],
                        *path,
                        self.stops[step["alightId"]]["pos"],
                    ],
                }
            elif step["meters"] < 5 and len(legs) > 1:
                continue
            output.append(step)
        return {
            "mode": "transit",
            "seconds": int(elapsed),
            "legs": output,
            "scheduled": scheduled,
        }

    def plan(self, start, end, when):
        scheduled = self.network.in_calendar(when)
        mode = "scheduled" if scheduled else "reference"
        if any(
            not (30.40 <= p["pos"][0] <= 30.83 and -96.65 <= p["pos"][1] <= -96.18)
            for p in (start, end)
        ):
            return {
                "mode": mode,
                "when": when,
                "options": [],
                "outside": True,
                "version": self.network.version,
            }
        trips = self.network.trips_at(when, HORIZON) if scheduled else defaultdict(list)
        first, last = self.access(start), self.access(end, reverse=True)
        labels = {k: (when + leg["seconds"], [leg]) for k, leg in first.items()}
        options = []
        first_ride = self.rides(labels, trips, scheduled, when + HORIZON)

        def finish(rides):
            choices = [
                (arrival + last[s]["seconds"], legs + [last[s]])
                for s, (arrival, legs) in rides.items()
                if s in last
            ]
            if choices:
                arrival, legs = min(choices, key=lambda x: x[0])
                options.append(self.materialize(legs, arrival - when, scheduled))

        finish(first_ride)
        transfer_labels = {}
        for a, (arrival, legs) in first_ride.items():
            buffer = 60 if scheduled else 0
            self.store(transfer_labels, a, arrival + buffer, legs)
            for b in self.transfer_targets[a]:
                walk = self.transfer(a, b)
                if walk:
                    self.store(
                        transfer_labels,
                        b,
                        arrival + buffer + walk["seconds"],
                        [*legs, walk],
                    )
        second = self.rides(transfer_labels, trips, scheduled, when + HORIZON)
        # Only show a transfer if it reaches the destination sooner than the direct ride.
        if first_ride:
            finish(second)
        if len(options) == 2 and options[1]["seconds"] >= options[0]["seconds"] - 60:
            options.pop()
        options.sort(key=lambda x: x["seconds"])
        direct = self.walk(start, end, 3000)
        if direct:
            options.append(
                {
                    "mode": "walk",
                    "seconds": direct["seconds"],
                    "scheduled": False,
                    "legs": [direct],
                }
            )
        return {
            "mode": mode,
            "when": when,
            "options": options,
            "version": self.network.version,
        }

"""Read the same public, anonymous session as the TAMU rider website."""

import base64
from datetime import UTC, datetime
from http.cookiejar import CookieJar
import json
import re
import threading
import time
import urllib.parse
import urllib.request
from .network import CENTRAL

HOST = "https://aggiespirit.ts.tamu.edu"
MAX_AGE = 180
USER_AGENT = "AggieAtlas/1.0 (College Station public transit map)"


def public_form_token(html):
    match = re.search(
        r"""RouteMap\.init\(\s*routeMapOptions\s*,\s*[^,]+,\s*["']([\w+/=]+)["']""",
        html,
    )
    if not match:
        raise ValueError("Rider map form unavailable")
    token = base64.b64decode(match[1], validate=True).decode()
    if not token or not token.isprintable():
        raise ValueError("Invalid rider map form")
    return token


def positions(groups, routes, now):
    found, stale = {}, 0
    for group in groups:
        for direction in group.get("vehiclesByDirections") or []:
            for bus in direction.get("vehicles") or []:
                loc = bus.get("location") or {}
                try:
                    lat, lon = float(loc["latitude"]), float(loc["longitude"])
                    stamp = datetime.fromisoformat(loc["lastGpsDate"])
                    if stamp.tzinfo is None:
                        stamps = [
                            stamp.replace(tzinfo=CENTRAL, fold=i).timestamp()
                            for i in (0, 1)
                        ]
                        stamp_s = max(
                            (s for s in stamps if s <= now + 30), default=min(stamps)
                        )
                    else:
                        stamp_s = stamp.timestamp()
                    if not (30.3 < lat < 31 and -96.8 < lon < -96):
                        continue
                    if not -30 <= now - stamp_s <= MAX_AGE:
                        stale += 1
                        continue
                    rid = routes.get(bus.get("routeKey") or group["routeKey"])
                    uid = bus.get("key") or bus["name"]
                    if not rid or (uid in found and found[uid]["seen"] >= stamp_s):
                        continue
                    found[uid] = {
                        "id": uid,
                        "name": bus.get("name") or "Bus",
                        "route": rid,
                        "pos": [lat, lon],
                        "seen": int(stamp_s),
                        "direction": bus.get("directionName") or "",
                    }
                except (KeyError, ValueError, TypeError, OverflowError):
                    continue
    return list(found.values()), stale


def stop_departures(payload, now):
    found = []
    for group in payload["routeStopSchedules"]:
        if group.get("isClosedRegularStop") or group.get("isEndOfRoute"):
            continue
        for item in group.get("stopTimes") or []:
            if (
                item.get("isCancelled")
                or item.get("isLastPoint")
                or item.get("isOffRoute")
            ):
                continue
            estimate = (
                item.get("estimatedDepartTimeUtc") if item.get("isRealtime") else None
            )
            value = estimate or item.get("scheduledDepartTimeUtc")
            if not value:
                continue
            stamp = datetime.fromisoformat(value)
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=UTC)
            when = int(stamp.timestamp())
            if now <= when <= now + 7200:
                found.append(
                    {
                        "route": group["routeNumber"],
                        "when": when,
                        "live": bool(estimate),
                        "direction": group.get("directionName") or "",
                    }
                )
    return sorted(found, key=lambda r: r["when"])


class Tracker:
    def __init__(self, host=HOST):
        self.host = host
        self.lock = threading.Lock()
        self.session = None
        self.token = None
        self.route_keys = {}
        self.metadata_until = 0
        self.until = 0
        self.result = None
        self.session_until = 0
        self.retry_after = 0
        self.stop_cache = {}

    def read(self, path, data=None, content_type="application/x-www-form-urlencoded"):
        headers = {"User-Agent": USER_AGENT, "Referer": self.host + "/RouteMap"}
        if data is not None:
            headers.update(
                {
                    "RequestVerificationToken": self.token,
                    "X-Requested-With": "XMLHttpRequest",
                    "Content-Type": content_type,
                    "Accept": "application/json",
                }
            )
        req = urllib.request.Request(self.host + path, data=data, headers=headers)
        with self.session.open(req, timeout=6) as response:
            body = response.read(4 * 1024 * 1024 + 1)
        if len(body) > 4 * 1024 * 1024:
            raise ValueError("Unexpected feed size")
        return body

    def open_session(self, now):
        if now < self.retry_after:
            raise OSError("Rider map is unavailable")
        if self.session is None or now >= self.session_until:
            self.session = urllib.request.build_opener(
                urllib.request.HTTPCookieProcessor(CookieJar())
            )
            self.token = public_form_token(self.read("/RouteMap").decode())
            self.session_until = now + 900

    def departures(self, code):
        with self.lock:
            now = time.time()
            cached = self.stop_cache.get(code)
            if cached and now < cached[0]:
                return [d for d in cached[1] if d["when"] >= now]
            try:
                self.open_session(now)
                body = json.dumps(
                    {
                        "stopCode": code,
                        "date": str(datetime.fromtimestamp(now, CENTRAL).date()),
                    }
                ).encode()
                result = stop_departures(
                    json.loads(
                        self.read(
                            "/Schedule/GetStopEstimates", body, "application/json"
                        )
                    ),
                    now,
                )
                self.stop_cache[code] = (now + 25, result)
                return result
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                if self.session is not None:
                    self.session = None
                    self.retry_after = now + 25
                return None

    def get(self):
        with self.lock:
            now = time.time()
            if now < self.until:
                if self.result["vehicles"]:
                    fresh = [
                        v for v in self.result["vehicles"] if now - v["seen"] <= MAX_AGE
                    ]
                    return {
                        **self.result,
                        "vehicles": fresh,
                        "status": "live" if fresh else "stale",
                    }
                return self.result
            try:
                self.open_session(now)
                if now >= self.metadata_until:
                    base = json.loads(self.read("/RouteMap/GetBaseData/", b""))
                    self.route_keys = {
                        r["key"]: r["shortName"]
                        for r in base["routes"]
                        if r.get("shortName")
                    }
                    if not self.route_keys:
                        raise ValueError("Missing route metadata")
                    self.metadata_until = now + 900
                body = urllib.parse.urlencode(
                    [("routeKeys[]", k) for k in self.route_keys]
                ).encode()
                groups = json.loads(self.read("/RouteMap/GetVehicles/", body))
                if not isinstance(groups, list):
                    raise ValueError("Vehicle feed format changed")
                now = time.time()
                buses, stale = positions(groups, self.route_keys, now)
                state = "live" if buses else "stale" if stale else "empty"
                self.result = {"status": state, "vehicles": buses, "checked": int(now)}
                self.until = now + 25
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                self.session = None
                self.retry_after = now + 25
                self.result = {
                    "status": "unavailable",
                    "vehicles": [],
                    "checked": int(now),
                }
                self.until = now + 30
            return self.result

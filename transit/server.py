"""Same-origin application server. Run from the checkout with python3 -m transit.server."""

import argparse
from gzip import compress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import math
import mimetypes
import os
import tempfile
import threading
import time
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import Request, urlopen
from zipfile import BadZipFile
from .live import Tracker, USER_AGENT
from .network import Network, ROOT, load_gtfs
from .planner import Planner
from .walking import Walking

GTFS_URL = "https://transport.tamu.edu/webFS/gtfs/google_transit.zip"
REFRESH = 6 * 3600


class App:
    def __init__(self, offline=False):
        self.walking = Walking()
        self.planner = Planner(Network.reference(), self.walking)
        self.tracker = Tracker()
        self.offline = offline
        self.cache = ROOT / ".cache/gtfs.zip"
        if self.cache.exists():
            try:
                self.planner = Planner(load_gtfs(self.cache), self.walking)
            except (OSError, KeyError, ValueError, BadZipFile):
                pass
        if not offline:
            threading.Thread(target=self.refresh_loop, daemon=True).start()

    def refresh_loop(self):
        while True:
            try:
                if self.cache.exists() and self.planner.network.generation == "gtfs":
                    delay = REFRESH - (time.time() - self.cache.stat().st_mtime)
                    if delay > 0:
                        time.sleep(min(delay, REFRESH))
                with urlopen(
                    Request(GTFS_URL, headers={"User-Agent": USER_AGENT}), timeout=20
                ) as response:
                    body = response.read(65 * 1024**2)
                if len(body) >= 65 * 1024**2:
                    raise ValueError("GTFS download exceeds limit")
                planner = Planner(load_gtfs(BytesIO(body)), self.walking)
                self.cache.parent.mkdir(exist_ok=True)
                with tempfile.NamedTemporaryFile(
                    dir=self.cache.parent, delete=False
                ) as tmp:
                    tmp.write(body)
                os.replace(tmp.name, self.cache)
                self.planner = planner
                print(
                    f"Loaded TAMU timetable through {planner.network.dates[1]}.",
                    flush=True,
                )
                time.sleep(REFRESH)
            except (
                OSError,
                ValueError,
                BadZipFile,
                KeyError,
                RuntimeError,
                IndexError,
            ) as exc:
                print(
                    f"TAMU timetable refresh unavailable ({type(exc).__name__}). Retrying in 10 minutes.",
                    flush=True,
                )
                time.sleep(600)

    def live(self):
        if self.offline:
            return {
                "status": "unavailable",
                "vehicles": [],
                "checked": int(time.time()),
            }
        return self.tracker.get()

    def departures(self, stop_id):
        network = self.planner.network
        stop = network.data["stops"].get(stop_id)
        if not stop:
            return None
        now = int(time.time())
        rows = (
            None if self.offline else self.tracker.departures(stop.get("code", stop_id))
        )
        if rows is not None:
            return {"source": "rider-map", "departures": rows}
        if not network.in_calendar(now):
            return {"source": "unavailable", "departures": []}
        upcoming = network.trips_at(now)
        times = set()
        for p in network.data["patterns"]:
            for i, sid in enumerate(p["stops"][:-1]):
                if stop_id != sid or ("board" in p and not p["board"][i]):
                    continue
                for base, _, dep in upcoming[p["id"]]:
                    if now <= base + dep[i] <= now + 7200:
                        times.add((base + dep[i], p["route"]))
        return {
            "source": "timetable",
            "departures": [
                {"route": r, "when": t, "live": False} for t, r in sorted(times)
            ],
        }


def address_search(address):
    q = address.strip()
    if not 3 <= len(q) <= 180:
        raise ValueError("Enter a College Station or Bryan street address.")
    if "college station" not in q.lower() and "bryan" not in q.lower():
        q += ", College Station, TX"
    query = urlencode(dict(address=q, benchmark="Public_AR_Current", format="json"))
    req = Request(
        "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?" + query,
        headers={"User-Agent": USER_AGENT},
    )
    with urlopen(req, timeout=6) as response:
        matches = json.load(response)["result"]["addressMatches"]
    return [
        {
            "name": m["matchedAddress"].title(),
            "pos": [m["coordinates"]["y"], m["coordinates"]["x"]],
        }
        for m in matches
        if 30.3 < m["coordinates"]["y"] < 31 and -96.8 < m["coordinates"]["x"] < -96
    ][:6]


def point(obj):
    if (
        not isinstance(obj, dict)
        or not isinstance(obj.get("name"), str)
        or not isinstance(obj.get("pos"), list)
        or len(obj["pos"]) != 2
    ):
        raise ValueError("Choose a starting point and a destination.")
    lat, lon = obj["pos"]
    if not all(
        isinstance(v, (float, int)) and math.isfinite(v) for v in [lat, lon]
    ) or not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError("Invalid map coordinates.")
    return {"name": obj["name"][:160], "pos": [lat, lon]}


class Handler(BaseHTTPRequestHandler):
    server_version = "AggieAtlas"

    def log_request(self, code="-", size="-"):
        # Keep rider queries and precise locations out of access logs.
        pass

    def send(self, content, kind, code=200, cache="no-store"):
        compressible = kind.startswith(
            ("text/", "application/json", "application/javascript")
        )
        gzip = (
            len(content) > 4096
            and compressible
            and "gzip" in self.headers.get("Accept-Encoding", "")
        )
        if gzip:
            content = compress(content, compresslevel=3)
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(content)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def json(self, obj, code=200):
        self.send(
            json.dumps(obj, separators=(",", ":"), allow_nan=False).encode(),
            "application/json",
            code,
        )

    def do_GET(self):
        path = urlsplit(self.path).path
        app = self.server.app
        if path == "/api/health":
            network = app.planner.network
            return self.json(
                {
                    "ok": True,
                    "routes": len(network.data["routes"]),
                    "version": network.version,
                    "mode": "scheduled"
                    if network.in_calendar(time.time())
                    else "reference",
                }
            )
        if path == "/api/network":
            return self.json(app.planner.network.metadata(time.time()))
        if path == "/api/live":
            return self.json(app.live())
        if path.startswith("/api/departures/"):
            rows = app.departures(unquote(path.removeprefix("/api/departures/")))
            return (
                self.json(rows)
                if rows is not None
                else self.json({"error": "Unknown stop."}, 404)
            )
        root = ROOT / "dist"
        file = (root / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        if not file.is_relative_to(root) or not file.is_file():
            return self.json({"error": "Page unavailable."}, 404)
        kind = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        self.send(
            file.read_bytes(),
            kind,
            cache="public, max-age=31536000, immutable"
            if path.startswith("/assets/")
            else "no-cache",
        )

    do_HEAD = do_GET

    def do_POST(self):
        path = urlsplit(self.path).path
        if path not in ("/api/plan", "/api/address"):
            return self.json({"error": "Unknown endpoint."}, 404)
        if self.headers.get_content_type() != "application/json":
            return self.json({"error": "Send a JSON request."}, 415)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192:
                return self.json({"error": "Invalid request size."}, 400)
            obj = json.loads(self.rfile.read(length))
            if not isinstance(obj, dict):
                raise ValueError("Invalid request.")
            if path == "/api/address":
                if self.server.app.offline:
                    raise OSError()
                return self.json({"places": address_search(str(obj.get("query", "")))})
            origin, destination = point(obj.get("from")), point(obj.get("to"))
            return self.json(
                self.server.app.planner.plan(origin, destination, int(time.time()))
            )
        except (ValueError, UnicodeError) as exc:
            return self.json({"error": str(exc)[:120]}, 400)
        except (OSError, KeyError):
            return self.json(
                {
                    "error": "Address lookup is unavailable. Choose a place or pick a point on the map."
                },
                503,
            )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "3000")))
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Use bundled data without contacting upstream services",
    )
    args = parser.parse_args()
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.app = App(args.offline)
    print(f"Aggie Atlas listening on port {args.port}.", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()

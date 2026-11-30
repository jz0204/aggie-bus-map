import base64
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import threading
import time
import unittest
from urllib.parse import parse_qs
from zipfile import ZipFile

from transit.live import Tracker, positions, stop_departures
from transit.network import CENTRAL, Network, load_gtfs
from transit.planner import Planner
from transit.walking import Walking


def timetable():
    # Two directional routes, an overnight trip, and an exception-only service day.
    tables = {
        "routes": "route_id,route_short_name,route_long_name\nr,01,First\ns,03,Second",
        "stops": "stop_id,stop_name,stop_lat,stop_lon\na,North,30.67,-96.3\nb,Transfer,30.65,-96.3\nc,South,30.63,-96.3",
        "trips": "route_id,service_id,trip_id,direction_id,shape_id\nr,work,first,0,line\ns,work,second,0,\nr,work,late,0,line",
        "stop_times": "trip_id,stop_sequence,stop_id,arrival_time,departure_time\n"
        "first,1,a,08:00:00,08:00:00\nfirst,2,b,08:10:00,08:10:00\n"
        "second,1,b,08:13:00,08:13:00\nsecond,2,c,08:20:00,08:20:00\n"
        "late,1,a,24:15:00,24:15:00\nlate,2,b,24:25:00,24:25:00",
        "shapes": "shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon\nline,1,30.67,-96.3\nline,2,30.65,-96.3",
        "calendar": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nwork,1,0,0,0,0,0,0,20261101,20261201",
        "calendar_dates": "service_id,date,exception_type\nwork,20261123,2\nwork,20261128,1",
    }
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for name, text in tables.items():
            archive.writestr(name + ".txt", text)
    output.seek(0)
    return load_gtfs(output)


def epoch(t):
    return int(datetime.fromisoformat(t).replace(tzinfo=CENTRAL).timestamp())


class PlanningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.walking = Walking()
        cls.network = timetable()
        cls.planner = Planner(cls.network, cls.walking)

    def options(self, a, b, t):
        stops = self.network.data["stops"]
        return self.planner.plan(stops[a], stops[b], epoch(t))["options"]

    def test_scheduled_direct_ride_includes_wait(self):
        trip = self.options("a", "b", "2026-11-30T07:55")[0]
        self.assertTrue(trip["scheduled"])
        self.assertEqual(trip["seconds"], 15 * 60)
        self.assertEqual(trip["legs"][0]["depart"], epoch("2026-11-30T08:00"))

    def test_transfer_wait_and_correct_stop_order(self):
        trip = self.options("a", "c", "2026-11-30T07:55")[0]
        self.assertEqual([leg["route"] for leg in trip["legs"]], ["01", "03"])
        self.assertEqual(trip["seconds"], 25 * 60)
        self.assertFalse(
            any(
                o["mode"] == "transit"
                for o in self.options("c", "a", "2026-11-30T07:55")
            )
        )

    def test_calendar_cancellation_and_extra_service(self):
        self.assertFalse(
            any(
                o["mode"] == "transit"
                for o in self.options("a", "b", "2026-11-23T07:55")
            )
        )
        self.assertTrue(
            any(
                o["mode"] == "transit"
                for o in self.options("a", "b", "2026-11-28T07:55")
            )
        )

    def test_after_midnight_uses_previous_service_day(self):
        trip = self.options("a", "b", "2026-12-01T00:10")[0]
        self.assertEqual(trip["legs"][0]["depart"], epoch("2026-12-01T00:15"))

    def test_expired_feed_only_offers_undated_estimates(self):
        trip = self.options("a", "b", "2027-02-01T07:55")[0]
        self.assertFalse(trip["scheduled"])
        self.assertIsNone(trip["legs"][0]["depart"])

    def test_reference_transfer_between_msc_bays(self):
        planner = Planner(Network.reference(), self.walking)
        result = planner.plan(
            planner.stops["1216"], planner.stops["3514"], int(time.time())
        )
        trip = result["options"][0]
        self.assertEqual(
            [s["route"] for s in trip["legs"] if s["kind"] == "ride"], ["12", "35"]
        )
        transfer = next(s for s in trip["legs"] if s["kind"] == "walk")
        self.assertFalse(transfer["approximate"])
        self.assertGreater(transfer["meters"], 250)

    def test_geographic_range_and_pedestrian_paths(self):
        offline = Planner(Network.reference(), self.walking)
        self.assertEqual(len(offline.network.data["routes"]), 22)
        feed = offline.plan(
            offline.stops["0050"], offline.stops["0100"], int(time.time())
        )
        self.assertEqual(feed["mode"], "reference")
        bus = next(o for o in feed["options"] if o["mode"] == "transit")
        self.assertGreater(
            len(next(leg for leg in bus["legs"] if leg["kind"] == "ride")["points"]), 3
        )
        walk = next(o for o in feed["options"] if o["mode"] == "walk")["legs"][0]
        self.assertFalse(walk["approximate"])
        self.assertGreater(len(walk["points"]), 5)
        self.assertFalse(
            offline.plan(
                {"name": "Houston", "pos": [29.76, -95.37]},
                offline.stops["0100"],
                int(time.time()),
            )["options"]
        )


class LiveTests(unittest.TestCase):
    def test_fresh_stale_and_invalid_positions(self):
        now = epoch("2026-11-07T13:27:00")

        def bus(key, stamp):
            return {
                "key": key,
                "name": "Test bus",
                "location": {
                    "lastGpsDate": stamp,
                    "latitude": 30.6145,
                    "longitude": -96.3425,
                },
            }

        payload = [
            {
                "routeKey": "r",
                "vehiclesByDirections": [
                    {
                        "vehicles": [
                            bus("fresh", "2026-11-07T13:26:35"),
                            bus("old", "2026-11-07T13:00:00"),
                            bus("bad", "invalid"),
                        ]
                    }
                ],
            }
        ]
        rows, stale = positions(payload, {"r": "01"}, now)
        self.assertEqual([(v["id"], v["route"]) for v in rows], [("fresh", "01")])
        self.assertEqual(stale, 1)

    def test_stop_departures_separate_predictions_from_schedule(self):
        now = epoch("2026-11-30T08:00")
        predicted = {
            "estimatedDepartTimeUtc": "2026-11-30T14:05:30",
            "isRealtime": True,
        }
        planned = {
            "scheduledDepartTimeUtc": "2026-11-30T14:04:00Z",
            "isRealtime": False,
        }
        group = {
            "routeNumber": "03",
            "stopTimes": [
                predicted,
                planned,
                {**predicted, "isCancelled": True},
                {**planned, "isOffRoute": True},
            ],
        }
        result = stop_departures({"routeStopSchedules": [group]}, now)
        self.assertEqual(
            [(t["when"] - now, t["live"]) for t in result], [(240, False), (330, True)]
        )

    def test_public_session_and_vehicle_endpoint(self):
        calls = []

        class RiderMap(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                calls.append(self.path)
                self.send_response(200)
                self.send_header("Set-Cookie", "rider=public-test; Path=/")
                self.end_headers()
                token = base64.b64encode(b"fixture-form").decode()
                self.wfile.write(
                    f'RouteMap.init(routeMapOptions, "en", "{token}", false)'.encode()
                )

            def do_POST(self):
                calls.append(self.path)
                body = self.rfile.read(int(self.headers["Content-Length"])).decode()
                valid = (
                    self.headers.get("Cookie") == "rider=public-test"
                    and self.headers.get("RequestVerificationToken") == "fixture-form"
                )
                if self.path.endswith("GetBaseData/"):
                    reply = {"routes": [{"key": "route-key", "shortName": "04"}]}
                else:
                    valid = valid and parse_qs(body) == {"routeKeys[]": ["route-key"]}
                    reply = [
                        {
                            "routeKey": "route-key",
                            "vehiclesByDirections": [
                                {
                                    "vehicles": [
                                        {
                                            "key": "v",
                                            "name": "Test 1",
                                            "location": {
                                                "latitude": 30.61,
                                                "longitude": -96.34,
                                                "lastGpsDate": datetime.now(
                                                    CENTRAL
                                                ).isoformat(),
                                            },
                                        }
                                    ]
                                }
                            ],
                        }
                    ]
                self.send_response(200 if valid else 403)
                self.end_headers()
                self.wfile.write(json.dumps(reply).encode())

        server = ThreadingHTTPServer(("127.0.0.1", 0), RiderMap)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            tracker = Tracker("http://127.0.0.1:" + str(server.server_port))
            self.assertEqual(tracker.get()["vehicles"][0]["route"], "04")
            self.assertEqual(tracker.get()["status"], "live")
            self.assertEqual(
                calls, ["/RouteMap", "/RouteMap/GetBaseData/", "/RouteMap/GetVehicles/"]
            )
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()

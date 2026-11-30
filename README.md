# Aggie Atlas

A web map and trip planner for the Aggie Spirit buses in Bryan–College Station. Choose a starting point and destination from campus buildings, addresses, bus stops, GPS, or a dropped pin. The planner shows where to board, where to transfer, and how to walk the first and last legs. Each trip opens in Google Maps, and each walking leg has its own directions link.

## Run

Use Node.js 22.12 or later, npm, and Python 3.11 or later with the America/Chicago time zone database. The Python application uses the standard library.

```sh
npm ci
npm run build
npm start
```

The production build and API share port 3000. Set `PORT` to change it. For frontend development, `npm run dev` starts Vite on port 5173 and the API on loopback port 8765. Set `API_PORT` to change the development API port. Restart the development command after changing Python code.

Browser geolocation requires HTTPS or localhost and the rider’s permission. Location is sent to this app when the rider requests a trip. Address lookup sends the submitted address to the US Census Geocoder. Opening a Google Maps link sends the selected endpoints to Google, which calculates its own directions. Bookmarks stay in the browser. The app doesn’t require a Google API key.

## Public transit data

| Capability | Source and behavior |
| --- | --- |
| Vehicle positions | The public [TAMU Aggie Spirit rider map](https://aggiespirit.ts.tamu.edu/RouteMap) issues an anonymous browser session. The server uses its public form, reads route keys from `GetBaseData`, and requests `GetVehicles` once per shared polling interval. Only GPS fixes within three minutes are shown. Select a marker for the vehicle, route, and fix time. |
| Upcoming departures | Expand a stop in the route directory. The server reads `Schedule/GetStopEstimates` and labels live predictions and scheduled times separately. Cancelled and off-route departures are excluded. A valid local timetable can supply scheduled departures during an outage. |
| Timetables and routing | The server downloads [TAMU’s GTFS archive](https://transport.tamu.edu/webFS/gtfs/google_transit.zip), also listed in the [Transitland Atlas](https://github.com/transitland/transitland-atlas/blob/master/feeds/transport.tamu.edu.dmfr.json). A validated download replaces the cached archive atomically. The server refreshes it every six hours and retries a failed download after ten minutes. |
| Saved route network | A published GTFS-derived snapshot covers 22 routes and 203 stops. Without a valid timetable, the app uses directed stop order and archived ride durations. It labels the result **Route preview** and excludes bus waits from the estimate. A dated timetable with no service returns no scheduled connection. |
| Walking | Campus walking legs use a bundled OpenStreetMap pedestrian and street graph. Outside its coverage, the planner labels local walking connections as approximate. Google Maps provides a separate option for turn-by-turn walking guidance. |

The planner searches direct rides and one-transfer connections, with up to 1.1 km of walking at each end. Nearby stops can connect by a walk of up to 350 m, or 600 m for bays with the same name. Dated trips use the College Station service calendar, service exceptions, pickup and drop-off permissions, transfer time, and departures after midnight. Boardings must fall within the next two hours. Frequency-only service without a published exact departure time does not generate a scheduled boarding.

For verification, a [published rider-map response](https://github.com/Soulless9801/Transit/tree/eab4edd38e8868123c5529126599f1d5c041a004/aggiepulse/tests/collector/fixtures) captured on November 7, 2026 contained GPS fixes for three buses. The adapter decoded all three at capture time and excluded them as stale at development time. The production app never loads recorded vehicles. Current end-to-end access depends on egress to `aggiespirit.ts.tamu.edu` and `transport.tamu.edu`. The rider website’s endpoints can change.

## Map data

- **Campus geometry and pedestrian network** — © OpenStreetMap contributors, available under [ODbL 1.0](https://www.openstreetmap.org/copyright). The [HeatWise campus extract](https://github.com/sheida-ghahremani/heatwise-ai-fortyguard/tree/4ee670575a951b9c72d3941660a98df998e08a85/data/osm) was converted to the compact derived database in [public/campus.json](public/campus.json), also available under ODbL 1.0.
- **Canopy shading** — USGS 3DEP Texas Red River 2018 lidar, processed in [the HeatWise canopy dataset](https://github.com/sheida-ghahremani/heatwise-ai-fortyguard/tree/4ee670575a951b9c72d3941660a98df998e08a85/data/lidar). The atlas renders a reduced-resolution canopy overlay for orientation.
- **Reference routes, shapes, stops and travel durations** — Texas A&M Transportation Services GTFS, via the pinned [AggiePulse static export](https://github.com/Soulless9801/Transit/tree/eab4edd38e8868123c5529126599f1d5c041a004/aggiepulse/app/frontend/public/static). Regenerate the bundled route and street databases with `python3 scripts/prepare_reference.py`.
- **Address lookup and optional street map** — the [US Census Geocoder](https://geocoding.geo.census.gov/geocoder/) is queried only on explicit address lookup. The Street basemap switch loads standard OpenStreetMap tiles. Both are optional for campus searches and routing.

## Checks

```sh
npm test
npm run build
python3 -m transit.server --offline --port 3080
```

The unit suite covers routing, transfers, service dates, after-midnight service, GPS freshness, and anonymous rider-map requests. With the offline server running, a separate shell with Python Playwright and Chromium installed can run `python3 tests/browser_smoke.py` to exercise GPS, the map, saved routes, directions, and Google Maps handoff on desktop and mobile.

The health endpoint is `/api/health`. `/api/network` reports route coverage and timetable mode. `/api/live` distinguishes live fixes, an empty response, stale fixes, and feed unavailability. Application access logs omit trip coordinates and address queries.

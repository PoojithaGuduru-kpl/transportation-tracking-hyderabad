# Hyderabad Transport App

GTFS-backed Hyderabad bus tracker with a map, route filter, schedule-based live vehicle positions, and direct stop-to-stop route search.

## Structure

```text
hyderabad-transport-app/
|-- start-app.bat
|-- package.json
|-- BUILD_APP.md
|-- backend/
|   |-- server.js
|   |-- routes.js
|   |-- db.js
|   |-- package.json
|   `-- public/
|-- data/
|   |-- stops.txt
|   |-- routes.txt
|   |-- trips.txt
|   `-- stop_times.txt
`-- frontend/
    |-- index.html
    |-- style.css
    `-- script.js
```

## Run

Fastest option on Windows: double-click `start-app.bat`.

Command line option:

```bash
node backend/server.js
```

Then open `http://localhost:3000` in a browser.

For the sample data, set the tracker time to `08:15` to see route `8A` in motion.

## API

- `GET /api/health` shows data loading status.
- `GET /api/stops?q=secunderabad` searches stops.
- `GET /api/routes` lists routes.
- `GET /api/routes/:routeId/stops` returns stop geometry for drawing a route path.
- `GET /api/vehicles?route_id=ROUTE_8A&time=08:15` returns active and upcoming buses from the schedule. Omit `time` for the current clock time.
- `GET /api/search?from=secunderabad&to=charminar` finds direct trips, stops, and estimated timing.

## Data Note

The tracker estimates live positions from static GTFS `stop_times.txt` by interpolating between stops. For true GPS tracking, connect an official GTFS-Realtime VehiclePositions feed and replace `/api/vehicles` with those live coordinates.

The provided `telangana_opendata_gtfs_tgsrtc_08_february_2026.zip` could not be extracted because its zip central directory is corrupted. Put clean extracted GTFS files in the `data/` folder and restart the backend.

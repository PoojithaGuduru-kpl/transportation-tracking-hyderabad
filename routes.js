const express = require("express");
const { db, findDirectRoutes, findStops, getRouteStops, getVehicles } = require("./db");

const router = express.Router();

function dataStatus() {
  return {
    ready: db.ready,
    missingFiles: db.missingFiles,
    counts: {
      stops: db.stops.length,
      routes: db.routes.length,
      trips: db.trips.length,
      stopTimes: db.stopTimes.length
    }
  };
}

router.get("/health", (req, res) => {
  res.json(dataStatus());
});

router.get("/stops", (req, res) => {
  const query = req.query.q;
  const limit = Number(req.query.limit) || 50;

  if (query) {
    res.json(findStops(query, limit));
    return;
  }

  res.json(db.stops.slice(0, limit));
});

router.get("/routes", (req, res) => {
  res.json(db.routes);
});

router.get("/routes/:routeId/stops", (req, res) => {
  const route = db.routeById.get(req.params.routeId);

  if (!route) {
    res.status(404).json({ message: "Route not found." });
    return;
  }

  res.json({
    route,
    stops: getRouteStops(req.params.routeId)
  });
});

router.get("/vehicles", (req, res) => {
  if (!db.ready) {
    res.status(503).json({
      message: "GTFS data is not ready. Add stops.txt, routes.txt, trips.txt, and stop_times.txt to the data folder.",
      ...dataStatus()
    });
    return;
  }

  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const now = new Date();
  let timeSeconds;

  if (req.query.time) {
    const [hours, minutes, seconds = 0] = String(req.query.time).split(":").map(Number);

    if (
      Number.isNaN(hours) ||
      Number.isNaN(minutes) ||
      Number.isNaN(seconds) ||
      hours < 0 ||
      hours > 23 ||
      minutes < 0 ||
      minutes > 59 ||
      seconds < 0 ||
      seconds > 59
    ) {
      res.status(400).json({ message: "Use time in HH:MM or HH:MM:SS format." });
      return;
    }

    timeSeconds = hours * 3600 + minutes * 60 + seconds;
  }

  res.json(getVehicles({ routeId: req.query.route_id, limit, now, timeSeconds }));
});

router.get("/search", (req, res) => {
  const { from, to } = req.query;

  if (!db.ready) {
    res.status(503).json({
      message: "GTFS data is not ready. Add stops.txt, routes.txt, trips.txt, and stop_times.txt to the data folder.",
      ...dataStatus()
    });
    return;
  }

  if (!from || !to) {
    res.status(400).json({ message: "Provide both from and to query parameters." });
    return;
  }

  const fromMatches = findStops(from, 5);
  const toMatches = findStops(to, 5);
  const fromStop = fromMatches[0];
  const toStop = toMatches[0];

  if (!fromStop || !toStop) {
    res.status(404).json({
      message: "Stops not found",
      fromMatches,
      toMatches
    });
    return;
  }

  const routes = findDirectRoutes(fromStop.stop_id, toStop.stop_id);

  res.json({
    from: fromStop,
    to: toStop,
    routes,
    message: routes.length ? undefined : "No direct bus trips found between these stops in the static GTFS data."
  });
});

module.exports = router;

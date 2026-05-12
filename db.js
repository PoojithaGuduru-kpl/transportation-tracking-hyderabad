const fs = require("fs");
const path = require("path");
const csv = require("csv-parser");

const dataDir = path.resolve(__dirname, "../data");
const APP_TIME_ZONE = "Asia/Kolkata";

const db = {
  stops: [],
  routes: [],
  trips: [],
  stopTimes: [],
  stopById: new Map(),
  routeById: new Map(),
  tripById: new Map(),
  stopTimesByTripId: new Map(),
  ready: false,
  missingFiles: []
};

const requiredFiles = {
  stops: "stops.txt",
  routes: "routes.txt",
  trips: "trips.txt",
  stopTimes: "stop_times.txt"
};

function readCsv(fileName) {
  const filePath = path.join(dataDir, fileName);

  return new Promise((resolve, reject) => {
    if (!fs.existsSync(filePath)) {
      resolve({ rows: [], missing: fileName });
      return;
    }

    const rows = [];
    fs.createReadStream(filePath)
      .pipe(csv())
      .on("data", (row) => rows.push(row))
      .on("end", () => resolve({ rows }))
      .on("error", reject);
  });
}

function timeToSeconds(value) {
  if (!value) return null;
  const [hours, minutes, seconds] = value.split(":").map(Number);
  if ([hours, minutes, seconds].some(Number.isNaN)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function secondsToTime(totalSeconds) {
  if (totalSeconds === null || totalSeconds === undefined) return null;
  const hours = Math.floor(totalSeconds / 3600) % 24;
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function buildIndexes() {
  db.stopById = new Map(db.stops.map((stop) => [stop.stop_id, stop]));
  db.routeById = new Map(db.routes.map((route) => [route.route_id, route]));
  db.tripById = new Map(db.trips.map((trip) => [trip.trip_id, trip]));
  db.stopTimesByTripId = new Map();

  for (const stopTime of db.stopTimes) {
    if (!db.stopTimesByTripId.has(stopTime.trip_id)) {
      db.stopTimesByTripId.set(stopTime.trip_id, []);
    }

    db.stopTimesByTripId.get(stopTime.trip_id).push({
      ...stopTime,
      stop_sequence_number: Number(stopTime.stop_sequence),
      arrival_seconds: timeToSeconds(stopTime.arrival_time),
      departure_seconds: timeToSeconds(stopTime.departure_time)
    });
  }

  for (const times of db.stopTimesByTripId.values()) {
    times.sort((a, b) => a.stop_sequence_number - b.stop_sequence_number);
  }
}

async function loadData() {
  const [stopsResult, routesResult, tripsResult, stopTimesResult] = await Promise.all([
    readCsv(requiredFiles.stops),
    readCsv(requiredFiles.routes),
    readCsv(requiredFiles.trips),
    readCsv(requiredFiles.stopTimes)
  ]);

  db.stops = stopsResult.rows;
  db.routes = routesResult.rows;
  db.trips = tripsResult.rows;
  db.stopTimes = stopTimesResult.rows;
  db.missingFiles = [stopsResult, routesResult, tripsResult, stopTimesResult]
    .map((result) => result.missing)
    .filter(Boolean);

  buildIndexes();
  db.ready = db.missingFiles.length === 0;

  return {
    stops: db.stops.length,
    routes: db.routes.length,
    trips: db.trips.length,
    stopTimes: db.stopTimes.length,
    missingFiles: db.missingFiles
  };
}

function findStops(query, limit = 10) {
  const text = normalize(query);
  if (!text) return [];

  return db.stops
    .filter((stop) => normalize(stop.stop_name).includes(text))
    .slice(0, limit);
}

function findDirectRoutes(fromStopId, toStopId, limit = 20) {
  const matchesByRoute = new Map();

  for (const [tripId, times] of db.stopTimesByTripId.entries()) {
    const fromTime = times.find((time) => time.stop_id === fromStopId);
    const toTime = times.find((time) => time.stop_id === toStopId);

    if (!fromTime || !toTime || fromTime.stop_sequence_number >= toTime.stop_sequence_number) {
      continue;
    }

    const trip = db.tripById.get(tripId);
    if (!trip) continue;

    const route = db.routeById.get(trip.route_id);
    const key = trip.route_id;
    const durationSeconds =
      toTime.arrival_seconds !== null && fromTime.departure_seconds !== null
        ? toTime.arrival_seconds - fromTime.departure_seconds
        : null;

    const candidate = {
      route_id: trip.route_id,
      route_short_name: route?.route_short_name || "",
      route_long_name: route?.route_long_name || "",
      trip_id: tripId,
      headsign: trip.trip_headsign || "",
      departure_time: fromTime.departure_time,
      arrival_time: toTime.arrival_time,
      estimated_minutes:
        durationSeconds !== null && durationSeconds >= 0 ? Math.round(durationSeconds / 60) : null,
      stops: times
        .filter(
          (time) =>
            time.stop_sequence_number >= fromTime.stop_sequence_number &&
            time.stop_sequence_number <= toTime.stop_sequence_number
        )
        .map((time) => {
          const stop = db.stopById.get(time.stop_id);
          return {
            stop_id: time.stop_id,
            stop_name: stop?.stop_name || time.stop_id,
            arrival_time: time.arrival_time,
            departure_time: time.departure_time
          };
        })
    };

    const existing = matchesByRoute.get(key);
    if (!existing || (candidate.departure_time || "") < (existing.departure_time || "")) {
      matchesByRoute.set(key, candidate);
    }
  }

  return Array.from(matchesByRoute.values())
    .sort((a, b) => (a.departure_time || "").localeCompare(b.departure_time || ""))
    .slice(0, limit);
}

function parseCoordinate(value) {
  const coordinate = Number(value);
  return Number.isFinite(coordinate) ? coordinate : null;
}

function getTripStops(tripId) {
  const times = db.stopTimesByTripId.get(tripId) || [];

  return times.map((time) => {
    const stop = db.stopById.get(time.stop_id);

    return {
      stop_id: time.stop_id,
      stop_name: stop?.stop_name || time.stop_id,
      stop_lat: parseCoordinate(stop?.stop_lat),
      stop_lon: parseCoordinate(stop?.stop_lon),
      arrival_time: time.arrival_time,
      departure_time: time.departure_time,
      arrival_seconds: time.arrival_seconds,
      departure_seconds: time.departure_seconds,
      stop_sequence: time.stop_sequence_number
    };
  });
}

function interpolatePosition(fromStop, toStop, progress) {
  const boundedProgress = Math.max(0, Math.min(1, progress));

  if (
    fromStop.stop_lat === null ||
    fromStop.stop_lon === null ||
    toStop.stop_lat === null ||
    toStop.stop_lon === null
  ) {
    return {
      lat: fromStop.stop_lat,
      lon: fromStop.stop_lon
    };
  }

  return {
    lat: fromStop.stop_lat + (toStop.stop_lat - fromStop.stop_lat) * boundedProgress,
    lon: fromStop.stop_lon + (toStop.stop_lon - fromStop.stop_lon) * boundedProgress
  };
}

function timePartsInZone(now = new Date(), timeZone = APP_TIME_ZONE) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });

  const parts = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]));

  return {
    hours: Number(parts.hour),
    minutes: Number(parts.minute),
    seconds: Number(parts.second)
  };
}

function currentSecondsOfDay(now = new Date()) {
  const { hours, minutes, seconds } = timePartsInZone(now);
  return hours * 3600 + minutes * 60 + seconds;
}

function localTimeString(now = new Date()) {
  return secondsToTime(currentSecondsOfDay(now));
}

function localDateTimeString(now = new Date()) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(now);
}

function getRouteStops(routeId) {
  const trip = db.trips.find((candidate) => candidate.route_id === routeId);
  return trip ? getTripStops(trip.trip_id) : [];
}

function buildVehicle(trip, nowSeconds, status, generatedAt = new Date()) {
  const route = db.routeById.get(trip.route_id);
  const stops = getTripStops(trip.trip_id).filter((stop) => stop.stop_lat !== null && stop.stop_lon !== null);

  if (stops.length === 0) return null;

  const firstStop = stops[0];
  const lastStop = stops[stops.length - 1];
  const serviceStart = firstStop.departure_seconds ?? firstStop.arrival_seconds;
  const serviceEnd = lastStop.arrival_seconds ?? lastStop.departure_seconds;

  let previousStop = firstStop;
  let nextStop = stops[1] || firstStop;
  let segmentProgress = 0;
  let tripProgress = 0;

  if (status === "in_transit") {
    for (let index = 0; index < stops.length - 1; index += 1) {
      const fromStop = stops[index];
      const toStop = stops[index + 1];
      const fromSeconds = fromStop.departure_seconds ?? fromStop.arrival_seconds;
      const toSeconds = toStop.arrival_seconds ?? toStop.departure_seconds;

      if (fromSeconds === null || toSeconds === null) continue;

      if (nowSeconds >= fromSeconds && nowSeconds <= toSeconds) {
        previousStop = fromStop;
        nextStop = toStop;
        segmentProgress = toSeconds === fromSeconds ? 1 : (nowSeconds - fromSeconds) / (toSeconds - fromSeconds);
        break;
      }

      if (nowSeconds > toSeconds) {
        previousStop = toStop;
        nextStop = stops[index + 2] || toStop;
        segmentProgress = 0;
      }
    }

    if (serviceStart !== null && serviceEnd !== null && serviceEnd > serviceStart) {
      tripProgress = Math.max(0, Math.min(1, (nowSeconds - serviceStart) / (serviceEnd - serviceStart)));
    }
  }

  const position =
    status === "scheduled" ? { lat: firstStop.stop_lat, lon: firstStop.stop_lon } : interpolatePosition(previousStop, nextStop, segmentProgress);

  const etaSeconds = status === "in_transit" && nextStop.arrival_seconds !== null ? nextStop.arrival_seconds - nowSeconds : null;

  return {
    vehicle_id: `BUS-${trip.trip_id}`,
    status,
    source: "GTFS schedule",
    route_id: trip.route_id,
    route_short_name: route?.route_short_name || "",
    route_long_name: route?.route_long_name || "",
    trip_id: trip.trip_id,
    headsign: trip.trip_headsign || "",
    lat: position.lat,
    lon: position.lon,
    progress: Math.round(tripProgress * 100),
    previous_stop: {
      stop_id: previousStop.stop_id,
      stop_name: previousStop.stop_name,
      departure_time: previousStop.departure_time
    },
    next_stop: {
      stop_id: nextStop.stop_id,
      stop_name: nextStop.stop_name,
      arrival_time: nextStop.arrival_time,
      eta_minutes: etaSeconds !== null && etaSeconds >= 0 ? Math.ceil(etaSeconds / 60) : null
    },
    starts_at: firstStop.departure_time || firstStop.arrival_time,
    ends_at: lastStop.arrival_time || lastStop.departure_time,
    updated_at: generatedAt.toISOString(),
    updated_at_local: localDateTimeString(generatedAt),
    time_zone: APP_TIME_ZONE
  };
}

function getVehicles({ routeId, limit = 30, now = new Date(), timeSeconds } = {}) {
  const nowSeconds = Number.isFinite(timeSeconds) ? timeSeconds : currentSecondsOfDay(now);
  const active = [];
  const upcoming = [];

  for (const trip of db.trips) {
    if (routeId && trip.route_id !== routeId) continue;

    const stops = getTripStops(trip.trip_id);
    if (stops.length < 2) continue;

    const firstStop = stops[0];
    const lastStop = stops[stops.length - 1];
    const serviceStart = firstStop.departure_seconds ?? firstStop.arrival_seconds;
    const serviceEnd = lastStop.arrival_seconds ?? lastStop.departure_seconds;

    if (serviceStart === null || serviceEnd === null) continue;

    if (nowSeconds >= serviceStart && nowSeconds <= serviceEnd) {
      const vehicle = buildVehicle(trip, nowSeconds, "in_transit", now);
      if (vehicle) active.push(vehicle);
      continue;
    }

    if (serviceStart > nowSeconds) {
      const vehicle = buildVehicle(trip, nowSeconds, "scheduled", now);
      if (vehicle) upcoming.push(vehicle);
    }
  }

  active.sort((a, b) => a.route_short_name.localeCompare(b.route_short_name));
  upcoming.sort((a, b) => (a.starts_at || "").localeCompare(b.starts_at || ""));

  return {
    generated_at: now.toISOString(),
    generated_at_local: localDateTimeString(now),
    time_zone: APP_TIME_ZONE,
    local_time: secondsToTime(nowSeconds),
    now_seconds: nowSeconds,
    active: active.slice(0, limit),
    upcoming: upcoming.slice(0, limit),
    note:
      "Positions are schedule-based GTFS estimates. Connect an official GTFS-Realtime vehicle feed to replace these with GPS positions."
  };
}

module.exports = {
  db,
  loadData,
  findStops,
  findDirectRoutes,
  getRouteStops,
  getVehicles,
  secondsToTime,
  localTimeString,
  APP_TIME_ZONE
};

const API_BASE = window.location.protocol === "file:" ? "http://localhost:3000/api" : "/api";
const HYDERABAD_CENTER = [17.385, 78.4867];

const form = document.getElementById("route-form");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const routeFilter = document.getElementById("route-filter");
const timeFilter = document.getElementById("time-filter");
const refreshButton = document.getElementById("refresh-button");
const vehicleList = document.getElementById("vehicle-list");
const activeCount = document.getElementById("active-count");
const upcomingCount = document.getElementById("upcoming-count");

let map;
let routeLayer;
let markerLayer;
let refreshTimer;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function initMap() {
  if (!window.L) {
    document.getElementById("map").innerHTML = '<div class="map-fallback">Map library unavailable. Vehicle data still updates below.</div>';
    return;
  }

  map = L.map("map", { zoomControl: true }).setView(HYDERABAD_CENTER, 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  routeLayer = L.layerGroup().addTo(map);
  markerLayer = L.layerGroup().addTo(map);
}

async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`);
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.message || "Request failed.");
  }

  return data;
}

function routeLabel(route) {
  return route.route_short_name || route.route_long_name || route.route_id;
}

async function loadStatus() {
  try {
    const status = await apiGet("/health");

    if (!status.ready) {
      statusEl.className = "status warning";
      statusEl.textContent = `GTFS data missing: ${status.missingFiles.join(", ") || "unknown files"}.`;
      return false;
    }

    statusEl.className = "status";
    statusEl.textContent = `Loaded ${status.counts.stops} stops, ${status.counts.routes} routes, ${status.counts.trips} trips. Tracking refreshes every 30 seconds.`;
    return true;
  } catch (error) {
    statusEl.className = "status warning";
    statusEl.textContent = "Backend is not running. Start it with npm start inside the backend folder.";
    return false;
  }
}

async function loadRoutes() {
  const routes = await apiGet("/routes");
  routeFilter.innerHTML = '<option value="">All routes</option>';

  routes.forEach((route) => {
    const option = document.createElement("option");
    option.value = route.route_id;
    option.textContent = routeLabel(route);
    routeFilter.appendChild(option);
  });
}

async function drawRouteShape(routeId) {
  if (!map || !routeLayer) return;

  routeLayer.clearLayers();
  if (!routeId) return;

  const data = await apiGet(`/routes/${encodeURIComponent(routeId)}/stops`);
  const points = data.stops
    .map((stop) => [Number(stop.stop_lat), Number(stop.stop_lon)])
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));

  if (points.length < 2) return;

  L.polyline(points, { color: "#0b7285", weight: 5, opacity: 0.75 }).addTo(routeLayer);
  points.forEach((point, index) => {
    const stop = data.stops[index];
    L.circleMarker(point, {
      radius: 5,
      color: "#0b7285",
      fillColor: "#ffffff",
      fillOpacity: 1,
      weight: 2
    })
      .bindTooltip(stop.stop_name)
      .addTo(routeLayer);
  });
  map.fitBounds(points, { padding: [36, 36], maxZoom: 14 });
}

function vehicleMarker(vehicle) {
  const label = escapeHtml(vehicle.route_short_name || vehicle.route_id);
  const statusClass = vehicle.status === "in_transit" ? "active" : "scheduled";

  return L.divIcon({
    className: `bus-marker ${statusClass}`,
    html: `<span>${label}</span>`,
    iconSize: [46, 28],
    iconAnchor: [23, 14]
  });
}

function renderMapVehicles(vehicles) {
  if (!map || !markerLayer) return;

  markerLayer.clearLayers();
  const points = [];

  vehicles.forEach((vehicle) => {
    if (!Number.isFinite(Number(vehicle.lat)) || !Number.isFinite(Number(vehicle.lon))) return;

    const point = [Number(vehicle.lat), Number(vehicle.lon)];
    points.push(point);

    L.marker(point, { icon: vehicleMarker(vehicle) })
      .bindPopup(
        `<strong>${escapeHtml(vehicle.route_short_name || vehicle.route_id)}</strong><br>` +
          `${escapeHtml(vehicle.headsign || vehicle.route_long_name)}<br>` +
          `${escapeHtml(vehicle.status === "in_transit" ? "Next" : "Starts")}: ${escapeHtml(vehicle.next_stop?.stop_name || vehicle.previous_stop?.stop_name)}`
      )
      .addTo(markerLayer);
  });

  if (points.length && !routeFilter.value) {
    map.fitBounds(points, { padding: [36, 36], maxZoom: 13 });
  }
}

function renderVehicles(data) {
  const vehicles = [...data.active, ...data.upcoming];
  activeCount.textContent = data.active.length;
  upcomingCount.textContent = data.upcoming.length;

  renderMapVehicles(vehicles);

  if (!vehicles.length) {
    vehicleList.innerHTML = `<div class="empty compact">No active or upcoming buses found for this route today.</div>`;
    return;
  }

  vehicleList.innerHTML = vehicles
    .map((vehicle) => {
      const isActive = vehicle.status === "in_transit";
      const title = vehicle.route_short_name || vehicle.route_id;
      const detail = isActive
        ? `Next: ${vehicle.next_stop?.stop_name || "Unknown"}${vehicle.next_stop?.eta_minutes != null ? ` in ${vehicle.next_stop.eta_minutes} min` : ""}`
        : `Starts at ${vehicle.starts_at || "--"} from ${vehicle.previous_stop?.stop_name || "first stop"}`;

      return `
        <article class="vehicle-row">
          <div>
            <strong>${escapeHtml(title)}</strong>
            <span>${escapeHtml(vehicle.headsign || vehicle.route_long_name || "Hyderabad service")}</span>
          </div>
          <div class="vehicle-meta">
            <span class="pill ${isActive ? "live" : ""}">${isActive ? "Live" : "Scheduled"}</span>
            <small>${escapeHtml(detail)}</small>
          </div>
        </article>
      `;
    })
    .join("");
}

async function loadVehicles() {
  const routeId = routeFilter.value;
  const params = new URLSearchParams();
  if (routeId) params.set("route_id", routeId);
  if (timeFilter.value) params.set("time", timeFilter.value);

  const query = params.toString() ? `?${params}` : "";
  const data = await apiGet(`/vehicles${query}`);
  renderVehicles(data);
}

function renderRoutes(data) {
  if (!data.routes || data.routes.length === 0) {
    resultEl.innerHTML = `<div class="empty">${escapeHtml(data.message || "No direct routes found.")}</div>`;
    return;
  }

  resultEl.innerHTML = data.routes
    .map((route) => {
      const name = route.route_short_name || route.route_long_name || route.headsign || `Route ${route.route_id}`;
      const stops = route.stops
        .map(
          (stop) => `
            <li>
              <time>${escapeHtml(stop.arrival_time || stop.departure_time || "--")}</time>
              <span>${escapeHtml(stop.stop_name)}</span>
            </li>
          `
        )
        .join("");

      return `
        <article class="route-card">
          <h3>${escapeHtml(name)}</h3>
          <div class="route-meta">
            <span>${escapeHtml(route.departure_time || "--")} to ${escapeHtml(route.arrival_time || "--")}</span>
            <span>${route.estimated_minutes ? `${route.estimated_minutes} min` : "Timing unavailable"}</span>
            <span>${route.stops.length} stops</span>
          </div>
          <ul class="stop-list">${stops}</ul>
        </article>
      `;
    })
    .join("");
}

async function refreshTracking() {
  try {
    await drawRouteShape(routeFilter.value);
    await loadVehicles();
  } catch (error) {
    statusEl.className = "status warning";
    statusEl.textContent = error.message;
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const from = document.getElementById("from").value.trim();
  const to = document.getElementById("to").value.trim();

  resultEl.innerHTML = `<div class="empty">Searching...</div>`;

  try {
    const params = new URLSearchParams({ from, to });
    const data = await apiGet(`/search?${params}`);
    renderRoutes(data);
  } catch (error) {
    resultEl.innerHTML = `<div class="empty">${escapeHtml(error.message || "Search failed.")}</div>`;
  }
});

routeFilter.addEventListener("change", refreshTracking);
timeFilter.addEventListener("change", refreshTracking);
refreshButton.addEventListener("click", refreshTracking);

async function start() {
  initMap();
  const ready = await loadStatus();
  if (!ready) return;

  await loadRoutes();
  await refreshTracking();
  refreshTimer = window.setInterval(refreshTracking, 30000);
}

window.addEventListener("beforeunload", () => {
  if (refreshTimer) window.clearInterval(refreshTimer);
});

start();

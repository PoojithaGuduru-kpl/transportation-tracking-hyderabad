const express = require("express");
const cors = require("cors");
const path = require("path");
const routes = require("./routes");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", routes);

db.loadData()
  .then((summary) => {
    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
      console.log(
        `Loaded ${summary.stops} stops, ${summary.routes} routes, ${summary.trips} trips, ${summary.stopTimes} stop times.`
      );
    });
  })
  .catch((error) => {
    console.error("Failed to load GTFS data:", error.message);
    process.exit(1);
  });

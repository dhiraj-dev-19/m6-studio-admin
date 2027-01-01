import { database } from "./db.js";
import { createApp } from "./app.js";
const db = database();
await db.query("SELECT revision FROM gym_settings");
const server = createApp(
  db,
  process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:" + (process.env.PORT || 3000) : undefined),
).listen(Number(process.env.PORT || 3000), "0.0.0.0");
process.on("SIGTERM", () => server.close(() => db.end()));

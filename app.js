import express from "express";
import { webhook, configured } from "./whatsapp.js";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { hash, verify } from "@node-rs/argon2";
import { createHash, randomBytes } from "node:crypto";
import { snapshot, mutate, fail } from "./records.js";
const digest = (s) => createHash("sha256").update(s).digest();
const fake = hash(randomBytes(32), {
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
});
const csrf = (t) => digest("csrf:" + t).toString("hex");
export function createApp(db, origin) {
  const secure = new URL(origin).protocol === "https:";
  if (
    new URL(origin).origin !== origin ||
    (!secure &&
      (process.env.NODE_ENV === "production" ||
        !["localhost", "127.0.0.1"].includes(new URL(origin).hostname)))
  )
    throw Error(
      "Set APP_ORIGIN to the exact HTTPS origin without trailing slash",
    );
  const app = express(),
    cookie = secure ? "__Host-m6" : "m6local",
    options = { httpOnly: true, sameSite: "lax", secure, path: "/" };
  app.set("trust proxy", 1);
  app.use(
    helmet({
      strictTransportSecurity: secure ? undefined : false,
      contentSecurityPolicy: {
        directives: {
          "upgrade-insecure-requests": secure ? [] : null,
          "frame-ancestors": ["'none'"],
          "form-action": ["'self'"],
        },
      },
    }),
  );
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/healthz", (req, res) => res.sendStatus(200));
  webhook(app, db);
  app.use(express.static("public", { index: "index.html" }));
  const api = express.Router();
  app.use("/api/v1", api);
  api.use(
    (req, res, next) => {
      if (
        req.method !== "GET" &&
        (req.get("origin") !== origin || !req.is("application/json"))
      )
        return res.sendStatus(403);
      next();
    },
    express.json({ limit: "20kb" }),
  );
  api.post(
    "/auth/login",
    rateLimit({ windowMs: 900000, limit: 12, skipSuccessfulRequests: true }),
    rateLimit({
      windowMs: 900000,
      limit: 25,
      keyGenerator: () => "single-admin",
      skipSuccessfulRequests: true,
    }),
    async (req, res) => {
      let { email, password } = req.body || {};
      if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        password.length > 128 ||
        email.length > 254
      )
        fail("Invalid credentials", 401);
      let a = (
        await db.query("SELECT * FROM admins WHERE enabled AND email=$1", [
          email.trim().toLowerCase(),
        ])
      ).rows[0];
      if (!(await verify(a?.password_hash || (await fake), password)) || !a)
        fail("Invalid credentials", 401);
      const t = randomBytes(32).toString("hex");
      await db.transaction(async (c) => {
        if (
          !(
            await c.query(
              "SELECT id FROM admins WHERE id=$1 AND enabled AND password_hash=$2 FOR UPDATE",
              [a.id, a.password_hash],
            )
          ).rowCount
        )
          fail("Sign in again", 401);
        await c.query(
          "DELETE FROM sessions WHERE expires_at<=now() OR last_seen_at<=now()-interval '30 minutes'",
        );
        await c.query(
          "INSERT INTO sessions(token_digest,admin_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
          [digest(t), a.id],
        );
        await c.query(
          "INSERT INTO audit_events(admin_id,action,entity) VALUES($1,'login','session')",
          [a.id],
        );
      });
      res
        .cookie(cookie, t, { ...options, maxAge: 28800000 })
        .json({ csrf: csrf(t) });
    },
  );
  api.use(async (req, res, next) => {
    const t = req.headers.cookie
      ?.split(/;\s*/)
      .find((x) => x.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    if (!t || !/^[a-f0-9]{64}$/.test(t)) fail("Sign in required", 401);
    if (req.method !== "GET" && req.get("X-CSRF-Token") !== csrf(t))
      fail("Refresh and try again", 403);
    const session = (
      await db.query(
        "UPDATE sessions s SET last_seen_at=now() FROM admins a WHERE a.id=s.admin_id AND a.enabled AND s.token_digest=$1 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' RETURNING a.id,a.email",
        [digest(t)],
      )
    ).rows[0];
    if (!session) fail("Session expired", 401);
    req.admin = session;
    req.token = t;
    next();
  });
  api.post("/auth/logout", async (req, res) => {
    await db.query("DELETE FROM sessions WHERE token_digest=$1", [
      digest(req.token),
    ]);
    res.clearCookie(cookie, options).json({ ok: true });
  });
  api.get("/auth/me", (req, res) =>
    res.json({ email: req.admin.email, csrf: csrf(req.token) }),
  );
  api.get("/dashboard", async (req, res) =>
    res.json(
      await db.transaction(async (c) => {
        await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        const data = await snapshot(c);
        data.whatsappConfigured = configured(process.env);
        return data;
      }),
    ),
  );
  api.post("/:action", async (req, res) => {
    const key = req.get("Idempotency-Key"),
      { revision, id, values } = req.body || {};
    if (
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key) ||
      !values ||
      typeof values !== "object" ||
      !Object.values(values).every(
        (x) => typeof x === "string" && x.length <= 1500,
      )
    )
      fail("Invalid request");
    const fingerprint = digest(
      JSON.stringify([req.params.action, req.body]),
    ).toString("hex");
    const result = await db.transaction(async (c) => {
      const state = (
        await c.query("SELECT revision FROM gym_settings WHERE id=1 FOR UPDATE")
      ).rows[0];
      const prev = (await c.query("SELECT * FROM requests WHERE id=$1", [key]))
        .rows[0];
      if (prev) {
        if (prev.fingerprint !== fingerprint) fail("Conflicting request", 409);
        return prev.result;
      }
      if (state.revision !== revision)
        fail("Records changed. Reload the dashboard before saving.", 409);
      const result = await mutate(
        c,
        req.params.action,
        id,
        values,
        req.admin.id,
        key,
      );
      await c.query("UPDATE gym_settings SET revision=revision+1");
      await c.query(
        "INSERT INTO audit_events(admin_id,action,entity,entity_id) VALUES($1,$2,$3,$4)",
        [req.admin.id, req.params.action, result.entity, result.id],
      );
      await c.query(
        "INSERT INTO requests(id,fingerprint,result) VALUES($1,$2,$3)",
        [key, fingerprint, result],
      );
      return result;
    });
    res.json(result);
  });
  app.use((err, req, res, next) => {
    if (err.public) return res.status(err.status).json({ error: err.message });
    if (err.code === "23503" || err.code === "23505")
      return res
        .status(409)
        .json({ error: "Duplicate or linked record. Check existing records." });
    if (/^22|^23/.test(err.code) || err.status === 400 || err.status === 413)
      return res.status(400).json({ error: "Check the supplied values." });
    console.error("Request failed", err.code || err.name);
    res
      .status(500)
      .json({ error: "Server unavailable. Refresh before trying again." });
  });
  return app;
}

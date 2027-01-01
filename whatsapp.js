import express from "express";
import { createHmac, timingSafeEqual } from "node:crypto";

export const dayIST = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
export function configured(env) {
  return Boolean(
    env.WA_ACCESS_TOKEN &&
    env.WA_APP_SECRET &&
    env.WA_VERIFY_TOKEN &&
    /^v\d+\.\d+$/.test(env.WA_VERSION || "") &&
    /^\d+$/.test(env.WA_PHONE_ID || "") &&
    /^[a-z0-9_]+$/.test(env.WA_TEMPLATE || "") &&
    /^[a-z]{2,3}(_[A-Z]{2})?$/.test(env.WA_LANGUAGE || ""),
  );
}
export async function sendTemplate(row, env, request = fetch) {
  if (!configured(env) || env.WA_SEND_ENABLED !== "true")
    throw Error("WhatsApp disabled");
  const parameters = [
    row.full_name.replace(/\s+/g, " ").trim(),
    new Date(row.expiry).toLocaleDateString("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
  ].map((text) => ({ type: "text", text }));
  const res = await request(
    "https://graph.facebook.com/" +
      env.WA_VERSION +
      "/" +
      env.WA_PHONE_ID +
      "/messages",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: "Bearer " + env.WA_ACCESS_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: row.whatsapp.slice(1),
        type: "template",
        template: {
          name: env.WA_TEMPLATE,
          language: { code: env.WA_LANGUAGE },
          components: [{ type: "body", parameters }],
        },
      }),
    },
  );
  if (!res.ok) return { error: "HTTP " + res.status };
  const id = (await res.json()).messages?.[0]?.id;
  if (!id) throw Error("Missing message ID");
  return { id };
}

// Atomic reservation before network I/O. Never replay an uncertain submission.
const candidates = ` FROM notifications n
JOIN member_plan_assignments a ON a.id=n.assignment_id
JOIN members m ON m.id=a.member_id CROSS JOIN gym_settings g
WHERE n.scheduled_on=$1::date AND n.status='Scheduled'
AND n.attempts=0 AND n.provider_id IS NULL
AND n.expiry_snapshot=a.expires_on AND a.starts_on<=n.scheduled_on
AND a.cancelled_on IS NULL AND g.reminders_enabled AND m.consent_at IS NOT NULL
AND m.whatsapp ~ '^[+][1-9][0-9]{9,14}$'
AND NOT EXISTS (SELECT 1 FROM member_plan_assignments other
 WHERE other.member_id=m.id AND other.starts_on>a.starts_on AND other.cancelled_on IS NULL)`;
export async function run(
  db,
  { env = process.env, day = dayIST(), live = false, request = fetch } = {},
) {
  const count = { eligible: 0, sent: 0, failed: 0 };
  count.eligible = Number(
    (await db.query("SELECT count(*) AS total" + candidates, [day])).rows[0]
      .total,
  );
  if (!live) return count;
  if (!configured(env) || env.WA_SEND_ENABLED !== "true")
    throw Error("WhatsApp disabled or incomplete configuration");
  await db.query(
    "UPDATE notifications SET status='Skipped' WHERE scheduled_on<$1 AND status='Scheduled' AND attempts=0",
    [day],
  );
  for (let i = 0; i < count.eligible; i++) {
    const row = await db.transaction(async (c) => {
      const r = (
        await c.query(
          "SELECT n.id,m.full_name,m.whatsapp,n.expiry_snapshot::text AS expiry" +
            candidates +
            " ORDER BY n.id LIMIT 1 FOR UPDATE OF n,m,a,g SKIP LOCKED",
          [day],
        )
      ).rows[0];
      if (r)
        await c.query(
          "UPDATE notifications SET attempts=1,status='Failed',last_error='Submission unconfirmed; check Meta before retrying' WHERE id=$1",
          [r.id],
        );
      return r;
    });
    if (!row) break;
    let result;
    try {
      result = await sendTemplate(row, env, request);
    } catch {
      count.failed++;
      continue;
    }
    if (result.id) {
      await db.query(
        "UPDATE notifications SET status='Sent',provider_id=$2,last_error=NULL WHERE id=$1",
        [row.id, result.id],
      );
      count.sent++;
    } else {
      await db.query("UPDATE notifications SET last_error=$2 WHERE id=$1", [
        row.id,
        result.error,
      ]);
      count.failed++;
    }
  }
  return count;
}
function same(a, b) {
  if (!a || typeof b !== "string") return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function webhook(app, db, env = process.env) {
  const path = "/webhooks/whatsapp";
  app.get(path, (req, res) => {
    if (
      req.query["hub.mode"] !== "subscribe" ||
      !same(env.WA_VERIFY_TOKEN, req.query["hub.verify_token"]) ||
      typeof req.query["hub.challenge"] !== "string"
    )
      return res.sendStatus(403);
    res.type("text").send(req.query["hub.challenge"]);
  });
  app.post(
    path,
    express.raw({ type: "application/json", limit: "512kb" }),
    async (req, res) => {
      if (!env.WA_APP_SECRET || !env.WA_PHONE_ID || !Buffer.isBuffer(req.body))
        return res.sendStatus(403);
      const sig =
        "sha256=" +
        createHmac("sha256", env.WA_APP_SECRET).update(req.body).digest("hex");
      if (!same(sig, req.get("x-hub-signature-256")))
        return res.sendStatus(403);
      let event;
      try {
        event = JSON.parse(req.body);
      } catch {
        return res.sendStatus(400);
      }
      if (event.object !== "whatsapp_business_account")
        return res.sendStatus(400);
      for (const entry of event.entry || [])
        for (const { value } of entry.changes || []) {
          if (value?.metadata?.phone_number_id !== env.WA_PHONE_ID) continue;
          for (const s of value.statuses || []) {
            if (!s.id) continue;
            if (["delivered", "read"].includes(s.status))
              await db.query(
                "UPDATE notifications SET status='Delivered',delivered_at=coalesce(delivered_at,now()),last_error=NULL WHERE provider_id=$1",
                [s.id],
              );
            if (s.status === "failed")
              await db.query(
                "UPDATE notifications SET status='Failed',last_error='Meta delivery failed' WHERE provider_id=$1 AND status='Sent'",
                [s.id],
              );
          }
        }
      res.sendStatus(200);
    },
  );
}

import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { hash } from "@node-rs/argon2";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createApp } from "./app.js";
import { createServer } from "node:http";
import { once } from "node:events";
test("Admin lifecycle and PostgreSQL transactions", async (t) => {
  const db = new PGlite();
  await db.exec(await readFile("schema.sql", "utf8"));
  const email = "owner@example.invalid",
    password = randomUUID();
  await db.query(
    "INSERT INTO admins(email,password_hash,display_name) VALUES($1,$2,'Test')",
    [email, await hash(password)],
  );
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await db.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  server.on("request", createApp(db, origin));
  let cookie = "",
    csrf = "";
  async function call(path, status = 200, data, key = randomUUID()) {
    const res = await fetch(origin + "/api/v1/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        origin,
        cookie,
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": key,
      },
      body: JSON.stringify(data),
    });
    let body = await res.json().catch(() => ({}));
    assert.equal(res.status, status, path + " " + body.error);
    if (body.csrf) {
      cookie = res.headers.get("set-cookie").split(";")[0];
      csrf = body.csrf;
    }
    return body;
  }
  await call("dashboard", 401);
  await call("auth/login", 401, { email, password: "incorrect" });
  await call("auth/login", 200, { email, password });
  const token = csrf;
  csrf = "";
  await call("pay", 403, {});
  csrf = token;
  let d = await call("dashboard");
  assert.equal(d.members.length, 0);
  assert.equal(d.plans.length, 5);
  let values = {
    name: "Test",
    phone: "9999999999",
    wa: "9999999999",
    address: "Test",
    age: "24",
    join: d.today,
    plan: "1",
    start: d.today,
    end: "2099-01-01",
    discount: "0",
    paid: "500",
    method: "Cash",
    due: d.today,
  };
  await call("edit", 422, { revision: 0, values: { ...values, paid: "1500" } });
  assert.equal((await call("dashboard")).members.length, 0);
  let result = await call("edit", 200, { revision: 0, values });
  d = await call("dashboard");
  assert.equal(d.logs.length, 3);
  assert.equal(d.members[0].status, "Pending payment");
  let key = randomUUID(),
    payment = {
      revision: 1,
      values: {
        bill: String(d.bills[0].id),
        amount: "999",
        date: d.today,
        method: "UPI",
      },
    };
  await call("pay", 200, payment, key);
  await call("pay", 200, payment, key);
  await call("pay", 409, payment);
  d = await call("dashboard");
  assert.equal(d.bills[0].events.length, 2);
  assert.equal(d.members[0].status, "Active");
  const id = d.members[0].id;
  await call("renew", 422, { revision: 2, id, values });
  await call("renew", 200, {
    revision: 2,
    id,
    values: { ...values, start: "2099-01-02", end: "2099-02-01" },
  });
  d = await call("dashboard");
  assert.equal(d.members[0].end, "2099-01-01");
  assert.equal(d.members[0].history.length, 1);
  await call("refund", 200, {
    revision: 3,
    id: d.bills[1].id,
    values: { method: "Cash" },
  });
  await call("auth/logout", 200, {});
  await call("dashboard", 401);
  await call("auth/login", 200, { email, password });
  await db.query(
    "update sessions set last_seen_at=now()-interval '31 minutes'",
  );
  await call("dashboard", 401);
});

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

  const { chromium } = await import("playwright-core");
  const b = await chromium.launch({ channel: "msedge" });
  t.after(() => b.close());
  let p = await b.newPage();
  p.on("pageerror", (e) => console.log("error", e.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 120));
  });
  p.setDefaultTimeout(2600);
  const click = (s) => p.locator(s).first().click(),
    act = (a) => click('[data-act="' + a + '"]');
  await p.goto(origin);
  await p.fill("[name=email]", email);
  await p.fill("[name=password]", password);
  await click("form button");
  await p.waitForSelector("aside");
  for (let a of [
    "Reports",
    "Plans & Offers",
    "Notifications",
    "Payments",
    "Expiries",
    "Settings",
    "Members",
  ])
    await act(a);
  await act("edit");
  for (let [k, v] of Object.entries({
    name: "Example",
    age: "25",
    phone: "9999999999",
    wa: "9999999999",
    address: "Test",
  }))
    await p.fill("[name=" + k + "]", v);
  await click("dialog form button");
  await p.waitForSelector("dialog", { state: "hidden" });
  await act("pay:M6-001");
  await click("dialog form button");
  await p.waitForSelector("dialog", { state: "hidden" });
  await p.reload();
  await p.waitForSelector("aside");
  await act("Members");
  console.log((await p.innerText("tbody")).slice(0, 120));
  await act("logout");
  await p.waitForSelector("#login");
  console.log("PASS");
});

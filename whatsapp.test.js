import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import express from "express";
import { once } from "node:events";
import { run, webhook } from "./whatsapp.js";
test("Consent, date windows, duplicate runs and authenticated delivery callbacks", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile("schema.sql", "utf8"));
  await db.exec(`
insert into admins(email,display_name,password_hash) values ('test@example.invalid','Test','disabled');
update gym_settings set reminders_enabled=true;
insert into members(full_name,phone,whatsapp,consent_at,address,age,joined_on)
select 'Test '||i,'+919999999999','+919999999999',now(),'Test',25,'2030-01-01' from generate_series(1,5) as i;
insert into member_plan_assignments(member_id,plan_id,plan_name,starts_on,expires_on,created_by)
select id,id,name,'2030-01-01','2030-01-31',1 from plans;
insert into notifications(assignment_id,expiry_snapshot,days_before)
select id,expires_on,d from member_plan_assignments cross join unnest(array[7,3,1]) d;
update members set consent_at=null where id=2;
update member_plan_assignments set cancelled_on='2030-01-04' where id=3;
insert into member_plan_assignments(member_id,plan_id,plan_name,starts_on,expires_on,created_by)
values(4,4,'Renewal','2030-02-01','2031-01-31',1);`);
  const env = {
    WA_PHONE_ID: "123",
    WA_APP_SECRET: "test",
    WA_VERIFY_TOKEN: "test",
    WA_ACCESS_TOKEN: "dummy",
    WA_TEMPLATE: "expiry",
    WA_VERSION: "v23.0",
    WA_LANGUAGE: "en",
    WA_SEND_ENABLED: "true",
  };
  let payloads = [];
  const request = async (url, options) => {
    payloads.push(JSON.parse(options.body));
    return {
      ok: true,
      json: async () => ({ messages: [{ id: "m" + payloads.length }] }),
    };
  };
  const job = (day) => run(db, { day, env, request, live: true });
  assert.equal((await run(db, { day: "2030-01-24" })).eligible, 2);
  assert.equal((await job("2030-01-23")).sent, 0);
  for (const day of ["2030-01-24", "2030-01-28", "2030-01-30"]) {
    assert.equal((await job(day)).sent, 2);
    assert.equal((await job(day)).sent, 0);
  }
  assert.equal(payloads.length, 6);
  await db.exec(
    "UPDATE notifications SET attempts=0,status='Scheduled',provider_id=null WHERE scheduled_on='2030-01-30' AND assignment_id=1",
  );
  await assert.rejects(
    run(db, {
      day: "2030-01-30",
      env: { ...env, WA_SEND_ENABLED: "false" },
      live: true,
      request,
    }),
  );
  const failure = await run(db, {
    day: "2030-01-30",
    env,
    live: true,
    request: async () => {
      throw Error("Timeout");
    },
  });
  assert.equal(failure.failed, 1);
  assert.equal((await job("2030-01-30")).sent, 0);
  assert.deepEqual(
    payloads[0].template.components[0].parameters.map((x) => x.text),
    ["Test 1", "31 January 2030"],
  );
  let app = express();
  webhook(app, db, env);
  let server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const path =
    "http://127.0.0.1:" + server.address().port + "/webhooks/whatsapp";
  assert.equal(
    await (
      await fetch(
        path + "?hub.mode=subscribe&hub.verify_token=test&hub.challenge=123",
      )
    ).text(),
    "123",
  );
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "123" },
              statuses: [
                { id: "m1", status: "delivered" },
                { id: "m2", status: "failed" },
              ],
            },
          },
        ],
      },
    ],
  });
  const post = (signature) =>
    fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-hub-signature-256": signature,
      },
      body,
    });
  assert.equal((await post("invalid")).status, 403);
  assert.equal(
    (
      await post(
        "sha256=" + createHmac("sha256", "test").update(body).digest("hex"),
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (
      await db.query(
        "select status from notifications where provider_id in ('m1','m2') order by provider_id",
      )
    ).rows.map((r) => r.status),
    ["Delivered", "Failed"],
  );
});

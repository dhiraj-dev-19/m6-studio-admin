// Local, disposable database. Never load .env.local or use a production pool here.
import { PGlite } from "@electric-sql/pglite";
import { hash } from "@node-rs/argon2";
import { readFile } from "node:fs/promises";
import { createApp } from "./app.js";
import { dayIST } from "./whatsapp.js";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { once } from "node:events";
export const email = "test@m6.example",
  password = "Studio-Test-20";
export async function sandbox(port = 0) {
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL)
    throw Error(
      "Run only in a local test environment without database credentials",
    );
  for (const name of Object.keys(process.env))
    if (name.startsWith("WA_")) delete process.env[name];
  const db = new PGlite();
  await db.exec(await readFile("schema.sql", "utf8"));
  await db.query(
    "INSERT INTO admins(email,password_hash,display_name) VALUES($1,$2,'QA')",
    [email, await hash(password)],
  );
  await db.query(
    "UPDATE gym_settings SET name='M6 · Test only',phone='+12025550120',email=$1,reminders_enabled=false",
    [email],
  );
  let names =
    "Ananya,Priya,Meera,Sneha,Isha,Neha,Aditi,Riya,Anjali,Diya,Sakshi,Gauri,Shreya,Shweta,Anushka,Tanvi,Vaishnavi,Nisha,Kavya,Aarohi".split(
      ",",
    );
  for (let i = 1; i <= 20; i++) {
    const phone = "+120255501" + String(i - 1).padStart(2, "0");
    const plan = ((i - 1) % 5) + 1;
    const days = [
      1, 3, 7, 100, 12, 0, 20, 40, 60, 8, 9, 16, 28, 80, 15, -6, 10, 11, 90, 17,
    ][i - 1];
    await db.query(
      `INSERT INTO members(full_name,age,phone,whatsapp,address,joined_on)
 VALUES($1,$2,$3,$3,'Test address',($4::date+$5::integer+1 - make_interval(months=>$6))::date)`,
      [
        names[i - 1] + " Sample",
        20 + i,
        phone,
        dayIST(),
        days,
        [1, 3, 6, 12, 1][plan - 1],
      ],
    );
    await db.query(
      `INSERT INTO member_plan_assignments(member_id,plan_id,plan_name,starts_on,expires_on,created_by) SELECT m.id,p.id,p.name,m.joined_on,$3::date+$4::integer,1 FROM members m,plans p WHERE m.id=$1 AND p.id=$2`,
      [i, plan, dayIST(), days],
    );
    await db.query(
      `INSERT INTO invoices(assignment_id,price,due_on) SELECT $1,price,$2::date+$3::integer FROM plans WHERE id=$4`,
      [i, dayIST(), i === 18 ? -1 : 1, plan],
    );
  }
  await db.exec(`UPDATE member_plan_assignments SET cancelled_on=starts_on+2 WHERE id=17;
 INSERT INTO payments(invoice_id,kind,amount,paid_on,method,request_id,recorded_by)
 SELECT i.id,'payment',CASE WHEN i.id=19 THEN 500 ELSE i.total END,a.starts_on,'UPI',gen_random_uuid(),1 FROM invoices i JOIN member_plan_assignments a ON a.id=i.id WHERE i.id NOT IN (18,20);
 INSERT INTO notifications(assignment_id,expiry_snapshot,days_before,status)
 SELECT id,expires_on,d,'Skipped' FROM member_plan_assignments CROSS JOIN unnest(ARRAY[7,3,1]) d;`);
  const server = createServer().listen(port, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://localhost:" + server.address().port;
  const app = createApp(db, origin);
  server.on("request", (req, res) => {
    if (req.headers.host !== new URL(origin).host) {
      res.writeHead(403);
      return res.end();
    }
    if (req.url === "/" || req.url === "/index.html") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.end(html);
    }
    app(req, res);
  });
  const html = (await readFile("public/index.html", "utf8"))
    .replace(
      "<body>",
      '<body><div style="background:#ffda92;color:#321420;text-align:center;padding:6px;font-weight:bold;position:relative;z-index:5">TEST ONLY · Fictional data · WhatsApp off</div>',
    )
    .replace("M6 • Studio admin", "TEST • M6");
  return { origin, db, server };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { origin } = await sandbox(39191);
  console.log("Test dashboard:", origin, "Restart to reset data.");
}

import { database } from "./db.js";
import { readFile } from "node:fs/promises";
import { password, input, confirm } from "@inquirer/prompts";
import { hash } from "@node-rs/argon2";
const activate = process.argv[2] === "activate";
if (activate) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
const db = database();
try {
  if (process.argv[2] === "migrate") {
    await db.transaction(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(614892)");
      await c.query(
        "CREATE TABLE IF NOT EXISTS m6_migrations(version integer primary key)",
      );
      if (
        !(await c.query("SELECT 1 FROM m6_migrations WHERE version=1")).rowCount
      ) {
        await c.query(
          await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
        );
        await c.query("INSERT INTO m6_migrations VALUES (1)");
      }
    });
    console.log("Schema ready");
  } else if (process.argv[2] === "account" || activate) {
    const email = activate ? "m6.thepowerstudio@gmail.com" : (await input({ message: "Admin email" }))
      .trim()
      .toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw Error("Invalid email");
    if (activate) {
      const branch = await db.query("SELECT current_setting('neon.branch_id',true) AS id");
      if (branch.rows[0].id !== "br-falling-credit-brhmngzs") throw Error("Unexpected branch");
    }
    const existing = (await db.query("select email, enabled from admins")).rows[0];
    if (activate && (!existing || existing.enabled || existing.email !== email))
      throw Error("No pending M6 account. An active password cannot be reset here.");
    if (activate) console.log("Activate M6 production admin:", email);
    if (
      !activate && existing &&
      (email !== existing.email ||
        !(await confirm({
          message: "Reset this admin password and revoke all sessions?",
          default: false,
        })))
    )
      throw Error("Account unchanged");
    const secret = await password({ message: "New password (8–128 characters)", mask: "*" });
    if (
      Array.from(secret).length < 8 ||
      secret.length > 128 ||
      secret !== (await password({ message: "Repeat password", mask: "*" }))
    )
      throw Error("Invalid length or mismatch");
    const digest = await hash(secret, {
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    await db.transaction(async (c) => {
      const result = await c.query(
        activate
          ? "UPDATE admins SET password_hash=$2, enabled=true WHERE email=$1 AND NOT enabled RETURNING id"
          : existing
          ? "UPDATE admins SET password_hash=$2 WHERE email=$1 RETURNING id"
          : "INSERT INTO admins(email,password_hash,display_name) VALUES($1,$2,'Studio admin') RETURNING id",
        [email, digest],
      );
      if (!result.rowCount) throw Error("No account changed");
      await c.query("DELETE FROM sessions");
      await c.query(
        "INSERT INTO audit_events(admin_id,action,entity) VALUES($1,'account setup','admin')",
        [result.rows[0].id],
      );
    });
    console.log("Admin account ready");
  } else throw Error("Use migrate or account");
} finally {
  await db.end();
}

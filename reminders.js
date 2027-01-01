import { database } from "./db.js";
import { run } from "./whatsapp.js";
const db = database();
try {
  const live = process.argv[2] === "--send";
  const result = await run(db, { live });
  console.log(live ? "Dispatch" : "Dry run", result);
  if (result.failed) process.exitCode = 1;
} catch (e) {
  console.error(
    "Reminder job failed. Check configuration, database and message history.",
    e.code || e.name,
  );
  process.exitCode = 1;
} finally {
  await db.end();
}

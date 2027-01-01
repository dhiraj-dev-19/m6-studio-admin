import { sandbox, email, password } from "./sandbox.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const { origin, server, db } = await sandbox();
const browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
let errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("response", (r) => {
  if (r.status() >= 500) errors.push(r.url());
});
p.setDefaultTimeout(4000);
const act = (a) =>
  p
    .locator('[data-act="' + a + '"]:visible')
    .first()
    .click();
const fill = async (fields) => {
  for (const [k, v] of Object.entries(fields))
    await p.fill("dialog [name=" + k + "]", v);
};
const save = async () => {
  await p.click("dialog form button");
  await p.waitForSelector("dialog", { state: "hidden" });
};
const state = () => p.evaluate(() => db);
const login = async () => {
  await p.fill("[name=email]", email);
  await p.fill("[name=password]", password);
  await p.click("#login button");
  await p.waitForSelector("aside");
};
try {
  await p.goto(origin);
  await login();
  assert.equal((await state()).members.length, 20);
  await act("Members");
  await act("next");
  await act("prev");
  await act("sort:0");
  await p.fill("#query", "Ananya");
  assert.equal(await p.locator("tbody tr").count(), 1);
  await p.fill("#query", "doesnotexist");
  await p.waitForSelector(".empty");
  await p.fill("#query", "");
  await p.selectOption("#filter", "Cancelled");
  assert.equal(await p.locator("tbody tr").count(), 1);
  await p.selectOption("#filter", "");
  await p.evaluate(() => (window.print = () => {}));
  async function print() {
    await p.locator("[data-act=print]:visible").last().click();
    await p.emulateMedia({ media: "print" });
    assert.ok(await p.isVisible("#paper"));
    assert.ok((await p.pdf()).length > 3000);
    await p.emulateMedia({ media: "screen" });
    await p.evaluate(() => window.onafterprint?.());
  }
  await print();
  console.log(
    "Directory, pagination, sorting, filters, empty state, directory PDF passed",
  );
  await act("edit");
  await fill({
    name: "Local Example",
    phone: "9999999999",
    age: "26",
    address: "Sample address",
    paid: "2000",
  });
  await p.check("dialog [name=same]");
  await p.click("dialog form button");
  await p.waitForSelector("dialog .error:not(:empty)");
  await fill({ paid: "0" });
  await save();
  let id = await p.evaluate(() => profile);
  await act("edit:" + id);
  await fill({ age: "27" });
  await save();
  assert.equal((await state()).members[0].age, 27);
  await act("pay:" + id);
  await fill({ amount: "500" });
  await save();
  await act("tab:Payments");
  assert.match(await p.innerText("tbody"), /Partially paid/);
  await act("pay:" + id);
  await save();
  assert.equal((await state()).members[0].status, "Active");
  await act("tab:Payments");
  await print();
  let bid = (await state()).bills.find((b) => b.member === id).id;
  await act("receipt:" + bid);
  await print();
  await act("refund:" + bid);
  await save();
  assert.match(await p.innerText("tbody"), /Refunded/);
  assert.equal(
    (await state()).members.find((m) => m.id === id).status,
    "Active",
  );
  await act("tab:Overview");
  await print();
  await act("cancel:" + id);
  await save();
  assert.equal((await state()).members[0].status, "Cancelled");
  console.log(
    "Registration, validation, edit, partial/full payment, receipt, payment history, refund, profile PDF, cancellation passed",
  );
  await act("Payments");
  await p.fill("#query", "M6-020");
  await act("receipt:20");
  await act("void:20");
  await save();
  assert.equal((await state()).bills.find((b) => b.id === 20).cancel, true);
  assert.equal(
    (await state()).members.find((m) => m.id === "M6-020").status,
    "Active",
  );
  await act("Expiries");
  await p.selectOption("#filter", "7");
  await act("renew:M6-001");
  await fill({ paid: "1499" });
  await save();
  await act("tab:Membership");
  assert.equal(
    (await state()).members.find((m) => m.id === "M6-001").history.length,
    1,
  );
  await act("Expiries");
  await p.fill("#query", "M6-001");
  await p.waitForSelector(".empty");
  await act("Notifications");
  await act("preview:1");
  await act("close");
  console.log(
    "Void, expiring members, renewal history and reminder preview passed",
  );
  await act("Plans & Offers");
  await act("plan");
  await fill({
    name: "Sandbox",
    price: "2000",
    renew: "1900",
    benefits: "Test",
    description: "Test",
  });
  await save();
  await act("plan:6");
  await fill({ price: "2100" });
  await save();
  assert.equal((await state()).plans.at(-1).price, 2100);
  await act("delete:6");
  await save();
  assert.equal((await state()).plans.length, 5);
  await act("offer");
  await fill({ name: "Test offer", limit: "3" });
  await save();
  await act("offer:4");
  await fill({ used: "2" });
  await save();
  assert.equal((await state()).offers.at(-1).used, 2);
  await act("Settings");
  await p.fill("#settings [name=owner]", "Test Owner");
  await p.click("#settings button");
  await p.waitForFunction(() => db.gym.owner === "Test Owner");
  await act("Reports");
  await p.selectOption("#period", "Today");
  await print();
  await p.reload();
  await p.waitForSelector("aside");
  assert.equal((await state()).gym.owner, "Test Owner");
  console.log(
    "Plans, offers, settings, report filters, report PDF, reload passed",
  );
  for (let width of [360, 768, 1280]) {
    await p.setViewportSize({ width, height: 800 });
    for (let a of [
      "Overview",
      "Members",
      "Plans & Offers",
      "Notifications",
      "Payments",
      "Expiries",
      "Reports",
      "Settings",
    ]) {
      if (width < 1181) await p.click("button.menu");
      await act(a);
      assert.ok(
        await p.evaluate(() => document.body.scrollWidth <= innerWidth),
        a + " overflow " + width,
      );
    }
  }
  await act("logout");
  await p.waitForSelector("#login");
  assert.deepEqual(errors, []);
  console.log("All eight sections at 360/768/1280px, logout, JS errors passed");
} catch (e) {
  console.log(await p.locator(".error").allTextContents(), errors);
  throw e;
} finally {
  await browser.close();
  server.close();
  await db.close();
}

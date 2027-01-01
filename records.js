export function fail(message, status = 422) {
  throw Object.assign(Error(message), { public: true, status });
}
const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
const code = (id) => "M6-" + String(id).padStart(3, "0");
const int = (x) => {
  if (!/^\d{1,9}$/.test(x)) fail("Enter a whole number");
  return Number(x);
};
const cents = (x) => {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(x)) fail("Invalid amount");
  return Math.round(Number(x) * 100);
};
const phone = (x) => {
  let s = String(x).replace(/[ ()-]/g, "");
  if (/^\d{10}$/.test(s)) s = "+91" + s;
  else if (/^91\d{10}$/.test(s)) s = "+" + s;
  if (!/^\+[1-9]\d{9,14}$/.test(s)) fail("Enter a valid phone number");
  return s;
};
const date = (x) => {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(x) ||
    !Number.isFinite(Date.parse(x)) ||
    new Date(x).toISOString().slice(0, 10) !== x
  )
    fail("Invalid date");
  return x;
};
const required = (v, ...keys) => {
  if (keys.some((k) => !v[k]?.trim())) fail("Complete all required fields");
};
const status = (x) => (x ? "Active" : "Inactive");
export async function snapshot(c) {
  const rows = async (s) => (await c.query(s)).rows;
  let [g] = await rows("SELECT * FROM gym_settings");
  const gym = {
    name: g.name,
    owner: g.owner_name,
    address: g.address,
    email: g.email,
    phone: g.phone,
    instagram: g.instagram,
    morning: g.morning,
    evening: g.evening,
    template: g.reminder_text,
    reminders: g.reminders_enabled,
  };
  const plans = (await rows("SELECT * FROM plans ORDER BY id")).map((p) => ({
    id: +p.id,
    name: p.name,
    fee: +p.joining_fee,
    price: +p.price,
    renew: +p.renewal_price,
    discount: +p.discount,
    description: p.description,
    benefits: p.benefits,
    trainer: p.trainer,
    duration: p.duration_months,
    status: status(p.active),
  }));
  const offers = (await rows("SELECT * FROM offers ORDER BY id")).map((o) => ({
    id: +o.id,
    name: o.name,
    status: status(o.active),
    limit: o.claim_limit ?? 0,
    used: o.claimed,
  }));
  const now = today();
  let members = (
    await rows(
      "SELECT *, joined_on::text AS joined FROM members ORDER BY id DESC",
    )
  ).map((m) => ({
    id: code(m.id),
    name: m.full_name,
    phone: m.phone,
    wa: m.whatsapp,
    consent: !!m.consent_at,
    address: m.address,
    age: m.age,
    join: m.joined,
    history: [],
  }));
  let terms = await rows(
    "SELECT a.*,a.starts_on::text AS start,a.expires_on::text AS expiry,a.cancelled_on::text AS cancelled,i.id AS bill,i.total,i.due_on::text AS due,i.voided_at FROM member_plan_assignments a JOIN invoices i ON i.assignment_id=a.id ORDER BY starts_on DESC",
  );
  let events = new Map();
  for (let e of await rows(
    "SELECT *,paid_on::text AS day FROM payments ORDER BY id",
  )) {
    if (!events.has(+e.invoice_id)) events.set(+e.invoice_id, []);
    events.get(+e.invoice_id).push({
      date: e.day,
      amount: (e.kind === "refund" ? -1 : 1) * Number(e.amount),
      method: e.method,
      ref: e.reference,
      notes: e.notes,
    });
  }
  let bills = terms.map((t) => ({
    id: +t.bill,
    member: code(t.member_id),
    plan: t.plan_name,
    total: Number(t.total),
    due: t.due,
    cancel: !!t.voided_at,
    events: events.get(+t.bill) || [],
  }));
  for (let m of members) {
    let all = terms.filter((t) => code(t.member_id) === m.id),
      t = all.find((x) => x.start <= now) || all.at(-1);
    let paid = (events.get(+t.bill) || []).reduce(
      (s, e) => s + Math.round(e.amount * 100),
      0,
    );
    Object.assign(m, {
      term: +t.id,
      plan: +t.plan_id,
      start: t.start,
      end: t.expiry,
      cancel: t.cancelled || "",
      lastEnd: all[0].expiry,
      status: t.cancelled
        ? "Cancelled"
        : t.expiry < now
          ? "Expired"
          : !t.voided_at &&
              !(events.get(+t.bill) || []).some((e) => e.amount < 0) &&
              paid < cents(t.total)
            ? "Pending payment"
            : "Active",
      history: all
        .filter((x) => x !== t)
        .map((x) => ({ start: x.start, end: x.expiry, name: x.plan_name })),
    });
  }
  const logs = (
    await rows(
      "SELECT n.id,n.status,n.days_before AS days,n.scheduled_on::text AS day,n.expiry_snapshot::text AS expiry,a.member_id FROM notifications n JOIN member_plan_assignments a ON a.id=n.assignment_id",
    )
  ).map((l) => ({
    id: +l.id,
    member: code(l.member_id),
    status: l.status,
    date: l.day,
    end: l.expiry,
    days: l.days,
    message: g.reminder_text
      .replaceAll(
        "{name}",
        members.find((m) => m.id === code(l.member_id)).name,
      )
      .replaceAll("{date}", l.expiry),
  }));
  return {
    members,
    plans,
    bills,
    offers,
    logs,
    gym,
    revision: g.revision,
    today: now,
  };
}
export async function mutate(c, action, id, v, admin, key) {
  const run = (sql, ...args) => c.query(sql, args);
  const one = async (...args) =>
    (await run(...args)).rows[0] || fail("Record not found", 404);
  const now = today(),
    mid = () => int(String(id).replace(/^M6-/, ""));
  const saved = (entity, id) => ({ entity, id: Number(id) });
  async function event(invoice, kind, amount, day, method) {
    await run(
      "INSERT INTO payments(invoice_id,kind,amount,paid_on,method,reference,notes,request_id,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      invoice,
      kind,
      amount / 100,
      day,
      method,
      v.ref || "",
      v.notes || "",
      key,
      admin,
    );
  }
  switch (action) {
    case "edit":
    case "renew": {
      let who,
        renew = action === "renew";
      if (!renew) {
        required(v, "name", "address", "phone", "wa");
        if (date(v.join) > now || !int(v.age))
          fail("Check age and joining date");
        let mobile = phone(v.phone),
          wa = phone(v.same ? v.phone : v.wa);
        let fields = [
          v.name,
          mobile,
          wa,
          !!v.consent,
          v.address,
          v.age,
          v.join,
        ];
        if (id) {
          who = mid();
          await one(
            "UPDATE members SET full_name=$1,phone=$2,whatsapp=$3,consent_at=CASE WHEN $4 AND whatsapp=$3 THEN coalesce(consent_at,now()) END,address=$5,age=$6,joined_on=$7 WHERE id=$8 AND $7<=(SELECT min(starts_on) FROM member_plan_assignments WHERE member_id=$8) RETURNING id",
            ...fields,
            who,
          );
          await run(
            "UPDATE notifications SET status='Skipped' WHERE status='Scheduled' AND assignment_id IN (SELECT a.id FROM member_plan_assignments a JOIN members m ON a.member_id=m.id WHERE m.id=$1 AND m.consent_at IS NULL)",
            who,
          );
          return saved("member", who);
        }
        who = (
          await one(
            "INSERT INTO members(full_name,phone,whatsapp,consent_at,address,age,joined_on) VALUES($1,$2,$3,CASE WHEN $4 THEN now() END,$5,$6,$7) RETURNING id",
            ...fields,
          )
        ).id;
      } else who = mid();
      const m = await one(
        "SELECT *,joined_on::text AS joined FROM members WHERE id=$1 FOR UPDATE",
        who,
      );
      const p = await one(
        "SELECT * FROM plans WHERE active AND id=$1",
        int(v.plan),
      );
      if (
        date(v.start) < m.joined ||
        date(v.end) < v.start ||
        (!renew && v.start > now)
      )
        fail("Check membership dates");
      if (renew) {
        const latest = await one(
          "SELECT expires_on::text AS expiry FROM member_plan_assignments WHERE member_id=$1 ORDER BY starts_on DESC LIMIT 1",
          who,
        );
        if (v.start <= latest.expiry) fail("Renew after the last term ends");
        await run(
          "UPDATE notifications SET status='Skipped' WHERE status='Scheduled' AND assignment_id IN (SELECT id FROM member_plan_assignments WHERE member_id=$1)",
          who,
        );
      }
      const price = renew ? p.renewal_price : p.price,
        fee = renew ? "0" : p.joining_fee,
        total = cents(price) + cents(fee) - cents(v.discount);
      if (cents(v.paid) > total) fail("Check discount and payment amount");
      const t = await one(
        "INSERT INTO member_plan_assignments(member_id,plan_id,plan_name,starts_on,expires_on,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
        who,
        p.id,
        p.name,
        v.start,
        v.end,
        admin,
      );
      const i = await one(
        "INSERT INTO invoices(assignment_id,price,joining_fee,discount,due_on) VALUES($1,$2,$3,$4,$5) RETURNING id",
        t.id,
        price,
        fee,
        v.discount,
        date(v.due),
      );
      if (cents(v.paid))
        await event(i.id, "payment", cents(v.paid), now, v.method);
      await run(
        "INSERT INTO notifications(assignment_id,expiry_snapshot,days_before,status) SELECT $1,$2::date,d,CASE WHEN $3 AND reminders_enabled AND $2::date-d>=greatest($4::date,$5::date) THEN 'Scheduled' ELSE 'Skipped' END FROM gym_settings CROSS JOIN unnest(ARRAY[7,3,1]) AS d",
        t.id,
        v.end,
        !!m.consent_at,
        now,
        v.start,
      );
      return saved("member", who);
    }
    case "cancel": {
      let t = await one(
        "UPDATE member_plan_assignments SET cancelled_on=$1 WHERE id=(SELECT id FROM member_plan_assignments WHERE member_id=$2 AND starts_on<=$1 ORDER BY starts_on DESC LIMIT 1) AND cancelled_on IS NULL RETURNING id",
        now,
        mid(),
      );
      await run(
        "UPDATE notifications SET status='Skipped' WHERE assignment_id=$1 AND status='Scheduled'",
        t.id,
      );
      return saved("term", t.id);
    }
    case "pay":
    case "refund":
    case "void": {
      const invoice = int(action === "pay" ? v.bill : id);
      const b = await one(
        "SELECT * FROM invoices WHERE id=$1 AND voided_at IS NULL FOR UPDATE",
        invoice,
      );
      const e = await one(
        "SELECT coalesce(sum(amount),0) AS total,min(method) AS method,bool_or(kind='refund') AS refunded FROM payments WHERE invoice_id=$1",
        invoice,
      );
      const paid = cents(e.total);
      if (e.refunded) fail("Already refunded");
      if (action === "pay") {
        if (
          !cents(v.amount) ||
          paid + cents(v.amount) > cents(b.total) ||
          date(v.date) > now
        )
          fail("Check payment date and balance");
        await event(invoice, "payment", cents(v.amount), v.date, v.method);
      } else if (action === "refund") {
        if (!paid) fail("Nothing to refund");
        await event(invoice, "refund", paid, now, v.method || e.method);
      } else {
        if (paid) fail("Cannot void a paid bill");
        await run("UPDATE invoices SET voided_at=now() WHERE id=$1", invoice);
      }
      return saved("invoice", invoice);
    }
    case "plan": {
      required(v, "name", "benefits", "description");
      let args = [
        v.name,
        int(v.duration),
        !!v.trainer,
        cents(v.price) / 100,
        cents(v.renew) / 100,
        cents(v.fee) / 100,
        cents(v.discount) / 100,
        v.description,
        v.benefits,
        v.status === "Active",
      ];
      let cols =
        "name,duration_months,trainer,price,renewal_price,joining_fee,discount,description,benefits,active";
      let row = await one(
        id
          ? "UPDATE plans SET (" +
              cols +
              ")=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) WHERE id=$11 RETURNING id"
          : "INSERT INTO plans(" +
              cols +
              ") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        ...args,
        ...(id ? [int(id)] : []),
      );
      return saved("plan", row.id);
    }
    case "delete":
      await one("DELETE FROM plans WHERE id=$1 RETURNING id", int(id));
      return saved("plan", id);
    case "offer": {
      required(v, "name");
      const o = await one(
        id
          ? "UPDATE offers SET name=$1,claimed=$2,claim_limit=$3,active=$4 WHERE id=$5 RETURNING id"
          : "INSERT INTO offers(name,claimed,claim_limit,active) VALUES($1,$2,$3,$4) RETURNING id",
        v.name,
        int(v.used),
        int(v.limit) || null,
        v.status === "Active",
        ...(id ? [int(id)] : []),
      );
      return saved("offer", o.id);
    }
    case "settings":
      required(
        v,
        "name",
        "owner",
        "phone",
        "email",
        "address",
        "instagram",
        "morning",
        "evening",
        "template",
      );
      await run(
        "UPDATE gym_settings SET name=$1,owner_name=$2,phone=$3,email=$4,address=$5,instagram=$6,morning=$7,evening=$8,reminder_text=$9,reminders_enabled=$10",
        v.name,
        v.owner,
        phone(v.phone),
        v.email,
        v.address,
        v.instagram,
        v.morning,
        v.evening,
        v.template,
        !!v.reminders,
      );
      return saved("settings", 1);
    default:
      fail("Unknown operation", 404);
  }
}

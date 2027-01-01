const $ = (s) => document.querySelector(s),
  app = $("#app"),
  modal = $("#modal");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const money = (n) =>
    "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }),
  num = (n) => Math.round(n * 100) / 100;
let today = new Date().toLocaleDateString("sv-SE", {
  timeZone: "Asia/Kolkata",
});
const shift = (days, d = today) =>
  new Date(Date.parse(d) + days * 86400000).toISOString().slice(0, 10);
function months(d, m) {
  const a = new Date(d);
  const day = a.getUTCDate();
  a.setUTCDate(1);
  a.setUTCMonth(a.getUTCMonth() + Number(m) + 1, 0);
  a.setUTCDate(Math.min(day, a.getUTCDate()));
  return a.toISOString().slice(0, 10);
}
const date = (d) =>
    d
      ? new Date(d).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
      : "—",
  left = (m) => (Date.parse(m.end) - Date.parse(today)) / 86400000;
const states = ["Active", "Expired", "Cancelled", "Pending payment"],
  methods = ["UPI", "Cash", "Bank transfer", "Debit card", "Credit card"];
let db,
  csrf = "",
  locked,
  sequence = 0;
const member = (id) => db.members.find((m) => m.id === id),
  plan = (id) => db.plans.find((p) => p.id == id),
  bill = (id) => db.bills.find((b) => b.id == id);
const paid = (b) => num(b.events.reduce((s, e) => s + e.amount, 0)),
  refunded = (b) => b.events.some((e) => e.amount < 0),
  balance = (b) => (b.cancel || refunded(b) ? 0 : num(b.total - paid(b))),
  bs = (b) =>
    b.cancel
      ? "Cancelled"
      : refunded(b)
        ? "Refunded"
        : !balance(b)
          ? "Paid"
          : b.due < today
            ? "Overdue"
            : paid(b)
              ? "Partially paid"
              : "Unpaid";
const icon = (n) => (n ? '<i data-lucide="' + n + '"></i>' : ""),
  btn = (t, a, i = "", c = "") =>
    '<button type="button" class="' +
    c +
    '" data-act="' +
    a +
    '" aria-label="' +
    esc(t || i) +
    '">' +
    icon(i) +
    esc(t) +
    "</button>",
  badge = (t) =>
    '<span class="badge ' + t.split(" ")[0] + '">' + esc(t) + "</span>";
const pages = {
  Overview: "layout-dashboard",
  Members: "users",
  "Plans & Offers": "layers",
  Payments: "wallet",
  Expiries: "calendar-clock",
  Notifications: "message-circle",
  Reports: "chart-no-axes-combined",
  Settings: "settings",
};
let page = "Overview",
  profile = "",
  tab = "Overview",
  query = "",
  filter = "",
  sort = -1,
  dir = 1,
  pg = 1,
  from = months(today, -6),
  to = today,
  rows = [],
  columns = [],
  tools = "",
  timer;
const logo =
  '<div class="logo"><img src="logo.png" alt="M6 The Power Studio"></div>';
function notify(s) {
  $("#toast").textContent = s;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#toast").textContent = ""), 2800);
}
function period(v) {
  let first = today.slice(0, 7) + "-01";
  to = v === "Previous month" ? shift(-1, first) : today;
  from = {
    Today: today,
    "Last 7 days": shift(-6),
    "This month": first,
    "Previous month": months(first, -1),
    "This year": today.slice(0, 4) + "-01",
    "Last 6 months": months(today, -6),
  }[v];
  render();
}
function reset() {
  query = filter = "";
  sort = -1;
  pg = 1;
}
function go(p) {
  app.classList.remove("open");
  page = p;
  profile = "";
  reset();
  render();
  scrollTo(0, 0);
}
const sum = (a, fn) => num(a.reduce((s, x) => s + fn(x), 0)),
  range = (d) => d >= from && d <= to;
const person = (m) =>
  '<button class="person" data-act="profile:' +
  m.id +
  '"><span>' +
  esc(
    m.name
      .split(" ")
      .slice(0, 2)
      .map((n) => n[0])
      .join(""),
  ) +
  "</span><b>" +
  esc(m.name) +
  "<small>" +
  m.id +
  "</small></b></button>";
const metric = (label, value, i, a, sub) =>
  '<button class="metric" data-act="' +
  a +
  '"><span>' +
  icon(i) +
  "</span>" +
  label +
  "<strong>" +
  value +
  "</strong><small>" +
  sub +
  "</small></button>";
const box = (title, x, action = "") =>
  '<section><div class="row"><h3>' +
  title +
  "</h3>" +
  action +
  "</div>" +
  x +
  "</section>";
const empty = '<p class="empty">No matching records</p>';
function bars(data) {
  let max = Math.max(1, ...data.map((d) => Math.abs(d[1])));
  return (
    data
      .map(
        ([t, n]) =>
          '<div class="bar"><div class="row">' +
          esc(t) +
          "<b>" +
          esc(n) +
          '</b></div><div><div style="width:' +
          (Math.abs(n) * 100) / max +
          '%"></div></div></div>',
      )
      .join("") || empty
  );
}
function analytics(report) {
  let ms = db.members,
    active = ms.filter((m) => m.status === "Active"),
    soon = active
      .filter((m) => m.lastEnd === m.end && left(m) <= 7)
      .sort((a, b) => left(a) - left(b)),
    events = db.bills
      .flatMap((b) => b.events.map((e) => ({ ...e, b })))
      .filter((e) => range(e.date)),
    income = sum(events, (e) => Math.max(0, e.amount)),
    refunds = sum(events, (e) => Math.max(0, -e.amount)),
    joined = ms.filter((m) => range(m.join)),
    lost = ms.filter((m) =>
      m.status === "Cancelled"
        ? range(m.cancel)
        : m.status === "Expired" && range(m.end),
    );
  let span = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1,
    pts = [];
  for (let i = 0; i < Math.min(span, 6); i++) {
    let d = shift(Math.floor((i * span) / Math.min(span, 6)), from),
      end = shift(Math.floor(((i + 1) * span) / Math.min(span, 6)) - 1, from),
      within = (v) => v >= d && v <= end;
    pts.push([
      d,
      end,
      sum(events, (e) => (within(e.date) ? e.amount : 0)),
      joined.filter((m) => within(m.join)).length,
      lost.filter((m) => within(m.cancel || m.end)).length,
    ]);
  }
  let high = Math.max(1, ...pts.map((p) => p[2])),
    low = Math.min(0, ...pts.map((p) => p[2])),
    coords = pts.map((p, i) => [
      20 + (i * 460) / Math.max(1, pts.length - 1),
      165 - ((p[2] - low) * 145) / (high - low),
    ]);
  let line =
    '<svg class="graph" viewBox="0 0 500 195" role="img" aria-label="Net collections over time"><defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="#ab325b" stop-opacity=".24"/><stop offset="1" stop-color="#ab325b" stop-opacity="0"/></linearGradient></defs>' +
    [20, 68, 116, 165]
      .map(
        (y) =>
          '<path stroke="#ece5e5" stroke-dasharray="5" d="M0 ' + y + 'H500"/>',
      )
      .join("") +
    '<polygon fill="url(#wash)" points="20,170 ' +
    coords.join(" ") +
    ' 480,170"/><polyline fill="none" stroke="#911a42" stroke-width="3" points="' +
    coords.join(" ") +
    '"/>' +
    coords
      .map(
        ([x, y], i) =>
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="5" fill="white" stroke="#911a42" stroke-width="3"/><text text-anchor="middle" x="' +
          x +
          '" y="' +
          (y - 11) +
          '">' +
          money(pts[i][2]) +
          '</text><text x="' +
          x +
          '" y="190" text-anchor="middle">' +
          date(pts[i][0]).slice(0, 6) +
          "</text>",
      )
      .join("") +
    "</svg>";
  let colors = ["#791333", "#cb8e58", "#cd5277", "#e0b884", "#7b728a"],
    angle = 0,
    legend = "",
    slices = [];
  db.plans.forEach((p, i) => {
    let count = active.filter((m) => m.plan == p.id).length,
      c = colors[i % 5];
    slices.push(
      c +
        " " +
        angle +
        "% " +
        (angle += (100 * count) / (active.length || 1)) +
        "%",
    );
    legend +=
      '<div class="legend"><i style="background:' +
      c +
      '"></i>' +
      esc(p.name) +
      "<b>" +
      count +
      "</b></div>";
  });
  let due = db.bills.filter((b) => balance(b) > 0);
  return (
    '<div class="cards">' +
    metric(
      "Active members",
      active.length,
      "users",
      "Members",
      ms.length + " total members",
    ) +
    metric(
      "Expiring soon",
      soon.length,
      "calendar-clock",
      "Expiries",
      "Next 7 days",
    ) +
    metric(
      "Collected",
      money(income),
      "wallet",
      "Payments",
      "Selected period",
    ) +
    metric(
      "Outstanding",
      money(sum(due, balance)),
      "clock",
      "pending",
      due.length + " open bills",
    ) +
    '</div><div class="row range"><h3>' +
    (report ? "Reporting period" : "Studio performance") +
    '</h3><div><select aria-label="Date preset" id="period">' +
    opts([
      ["", "Date range"],
      "Today",
      "Last 7 days",
      "This month",
      "Previous month",
      "This year",
      "Last 6 months",
    ]) +
    '</select> <input aria-label="From" type="date" id="from" value="' +
    from +
    '"> – <input aria-label="To" type="date" id="to" value="' +
    to +
    '"></div></div><div class="split">' +
    box(
      "Net collections",
      '<strong class="big">' +
        money(income - refunds) +
        "</strong><small>" +
        money(refunds) +
        " refunded</small>" +
        line,
    ) +
    box(
      "Active memberships",
      '<div class="ring" style="background:conic-gradient(' +
        (active.length ? slices.join(",") : "#eee 0% 100%") +
        ')"><b>' +
        active.length +
        "</b></div>" +
        legend,
    ) +
    "</div>" +
    (report
      ? '<div class="two">' +
        box(
          "Joined " + joined.length + " · Left " + lost.length,
          bars(
            pts.flatMap((p) => [
              [date(p[0]) + " · Joined", p[3]],
              ["Left", p[4]],
            ]),
          ),
        ) +
        box(
          "Collections by plan (₹)",
          bars(
            [...new Set(events.map((e) => e.b.plan))].map((n) => [
              n,
              sum(events, (e) => (e.b.plan === n ? Math.max(e.amount, 0) : 0)),
            ]),
          ),
        ) +
        box(
          "Payment status · all bills",
          bars(
            [
              "Paid",
              "Partially paid",
              "Overdue",
              "Unpaid",
              "Cancelled",
              "Refunded",
            ].map((s) => [s, db.bills.filter((b) => bs(b) === s).length]),
          ),
        ) +
        box(
          "Current membership status",
          bars(states.map((s) => [s, ms.filter((m) => m.status === s).length])),
        ) +
        "</div>" +
        box(
          "Cash flow",
          pts
            .map(
              (p) =>
                "<p>" +
                date(p[0]) +
                " – " +
                date(p[1]) +
                " · " +
                money(p[2]) +
                "</p>",
            )
            .join(""),
        )
      : '<div class="split">' +
        box(
          "Upcoming expiries",
          soon
            .map(
              (m) =>
                '<div class="item">' +
                person(m) +
                badge(left(m) + (left(m) === 1 ? " day" : " days")) +
                btn("Renew", "renew:" + m.id) +
                "</div>",
            )
            .join("") || empty,
          btn("View all", "Expiries"),
        ) +
        box(
          "Recent payments",
          events
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 4)
            .map(
              (e) =>
                '<div class="item">' +
                person(member(e.b.member)) +
                "<b>" +
                money(e.amount) +
                "</b></div>",
            )
            .join("") || empty,
          btn("View all", "Payments"),
        ) +
        "</div>")
  );
}

const opts = (list, v) =>
  list
    .map((x) => {
      let [id, label] = Array.isArray(x) ? x : [x, x];
      return (
        '<option value="' +
        esc(id) +
        '" ' +
        (id == v ? "selected" : "") +
        ">" +
        esc(label) +
        "</option>"
      );
    })
    .join("");
function table(cols, data, filters = []) {
  columns = cols;
  rows = data;
  return (
    '<section><div class="row tools"><input id="query" placeholder="Search records…" aria-label="Search" value="' +
    esc(query) +
    '"><select aria-label="Filter" id="filter">' +
    opts([["", "All records"], ...filters], filter) +
    '</select></div><div id="results">' +
    results() +
    "</div></section>"
  );
}
function results(all = false) {
  let list = rows.filter(
    (r) =>
      (!filter || r.tags.includes(filter)) &&
      r.key.toLowerCase().includes(query.toLowerCase()),
  );
  if (sort >= 0)
    list.sort(
      (a, b) =>
        String(a.values[sort]).localeCompare(String(b.values[sort]), "en", {
          numeric: true,
        }) * dir,
    );
  let count = list.length;
  if (!all) list = list.slice((pg - 1) * 10, pg * 10);
  return !count
    ? empty
    : '<div class="scroll"><table><thead><tr>' +
        columns
          .map(
            (c, i) =>
              "<th>" +
              (c
                ? btn(
                    c + (sort === i ? (dir === 1 ? " ↑" : " ↓") : ""),
                    "sort:" + i,
                  )
                : "") +
              "</th>",
          )
          .join("") +
        "</tr></thead><tbody>" +
        list
          .map(
            (r) =>
              "<tr>" +
              r.cells.map((c) => "<td>" + c + "</td>").join("") +
              "</tr>",
          )
          .join("") +
        "</tbody></table></div>" +
        (all
          ? ""
          : '<div class="row pager">' +
            count +
            " records · Page " +
            pg +
            " of " +
            Math.ceil(count / 10) +
            "<div>" +
            (pg > 1 ? btn("Previous", "prev") : "") +
            (count > pg * 10 ? btn("Next", "next") : "") +
            "</div></div>");
}
function directory(exp) {
  let ms = db.members
    .filter(
      (m) =>
        !exp ||
        (m.lastEnd === m.end && ["Active", "Expired"].includes(m.status)),
    )
    .sort((a, b) => (exp ? left(a) - left(b) : 0));
  return table(
    ["Member", "Plan", "Phone", "Expiry", exp ? "Days left" : "Status", ""],
    ms.map((m) => {
      let n = plan(m.plan).name,
        t = left(m);
      return {
        key: [m.id, m.name, m.phone, n, m.wa].join(" "),
        values: [m.name, n, m.phone, m.end, exp ? t : m.status],
        tags: [
          m.status,
          "plan" + m.plan,
          ...[0, 3, 7, 30].filter((d) => t >= 0 && t <= d).map(String),
        ],
        cells: [
          person(m),
          esc(n),
          esc(m.phone),
          date(m.end),
          badge(
            exp
              ? t < 0
                ? "Expired"
                : t + (t === 1 ? " day" : " days")
              : m.status,
          ),
          exp ? btn("Renew", "renew:" + m.id) : btn("Edit", "edit:" + m.id),
        ],
      };
    }),
    exp
      ? [
          ["0", "Today"],
          ["3", "Within 3 days"],
          ["7", "Within 7 days"],
          ["30", "Within 30 days"],
          "Expired",
        ]
      : [...states, ...db.plans.map((p) => ["plan" + p.id, p.name])],
  );
}
function payments(id) {
  return table(
    ["Member", "Receipt", "Total", "Paid", "Balance", "Due", "Status", ""],
    db.bills
      .filter((b) => !id || b.member === id)
      .sort((a, b) => b.due.localeCompare(a.due))
      .map((b) => {
        let m = member(b.member),
          s = bs(b);
        return {
          key: [m.id, m.name, m.phone, b.plan, "R" + b.id].join(" "),
          tags: [s, ...(balance(b) ? ["Outstanding"] : [])],
          values: [m.name, b.id, b.total, paid(b), balance(b), b.due, s],
          cells: [
            person(m),
            "R" + b.id + "<small>" + esc(b.plan) + "</small>",
            money(b.total),
            money(paid(b)),
            money(balance(b)),
            date(b.due),
            badge(s),
            btn("View", "receipt:" + b.id),
          ],
        };
      }),
    [
      "Outstanding",
      "Paid",
      "Unpaid",
      "Overdue",
      "Partially paid",
      "Cancelled",
      "Refunded",
    ],
  );
}
function logs(id) {
  return (
    "<p>WhatsApp · 7, 3 and 1 day before expiry. " +
    (!db.whatsappConfigured
      ? "Meta credentials not configured."
      : !db.gym.reminders
        ? "Reminders disabled."
        : "Scheduling enabled. Delivery requires the external worker.") +
    "</p>" +
    table(
      ["Member", "Reminder date", "Lead time", "Status", ""],
      db.logs
        .filter((l) => !id || l.member === id)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((l) => {
          let m = member(l.member);
          return {
            key: m.name + " " + m.id + " " + m.wa,
            values: [m.name, l.date, l.days, l.status],
            tags: [l.status],
            cells: [
              person(m),
              date(l.date),
              l.days + "d",
              badge(l.status),
              btn("Preview", "preview:" + l.id),
            ],
          };
        }),
      ["Scheduled", "Delivered", "Failed", "Skipped", "Sent"],
    )
  );
}
const details = (obj) =>
  "<dl>" +
  Object.entries(obj)
    .map(
      ([k, v]) => "<div><dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd></div>",
    )
    .join("") +
  "</dl>";
function showMember() {
  let m = member(profile);
  return (
    box(
      esc(m.name) + " " + badge(m.status),
      m.id +
        " · " +
        esc(plan(m.plan).name) +
        " · " +
        date(m.start) +
        " – " +
        date(m.end) +
        "<p>" +
        btn("Edit", "edit:" + profile) +
        (m.lastEnd > m.end
          ? "<strong>Renewed through " + date(m.lastEnd) + "</strong> "
          : btn("Renew", "renew:" + profile)) +
        btn("Record payment", "pay:" + profile) +
        (m.status !== "Cancelled"
          ? btn("Cancel membership", "cancel:" + profile)
          : "") +
        "</p>",
      btn("All members", "Members"),
    ) +
    '<div class="tabs">' +
    ["Overview", "Membership", "Payments", "Notifications"]
      .map((t) => btn(t, "tab:" + t, "", t === tab ? "primary" : ""))
      .join("") +
    "</div>" +
    (tab === "Payments"
      ? payments(profile)
      : tab === "Notifications"
        ? logs(profile)
        : tab === "Membership"
          ? box(
              "Membership history",
              [
                ...m.history,
                { name: plan(m.plan).name, start: m.start, end: m.end },
              ]
                .map(
                  (h) =>
                    "<p>" +
                    esc(h.name) +
                    " · " +
                    date(h.start) +
                    " – " +
                    date(h.end) +
                    "</p>",
                )
                .join(""),
            )
          : box(
              "Member information",
              details({
                Age: m.age,
                Phone: m.phone,
                WhatsApp: m.wa,
                Address: m.address,
                Joined: date(m.join),
                Consent: m.consent ? "Yes" : "No",
                "Days remaining": Math.max(0, left(m)),
                Outstanding: money(
                  sum(
                    db.bills.filter((b) => b.member === profile),
                    balance,
                  ),
                ),
              }),
            ))
  );
}
function plans() {
  return (
    '<div class="three">' +
    db.plans
      .map((p) =>
        box(
          esc(p.name),
          badge(p.status) +
            '<p class="big">' +
            money(p.price) +
            "</p>" +
            p.duration +
            " month(s) · " +
            (p.trainer ? "With" : "Without") +
            " trainer<p>" +
            esc(p.description) +
            " · " +
            esc(p.benefits) +
            "</p>" +
            btn("Edit", "plan:" + p.id) +
            btn("Delete", "delete:" + p.id),
        ),
      )
      .join("") +
    '</div><div class="row"><h2>Opening offers</h2>' +
    btn("Add offer", "offer", "plus") +
    '</div><div class="three">' +
    db.offers
      .map((o, i) =>
        box(
          esc(o.name),
          badge(o.status) +
            "<p>" +
            o.used +
            " / " +
            (o.limit || "∞") +
            " claimed</p>" +
            btn("Edit", "offer:" + o.id),
        ),
      )
      .join("") +
    "</div>"
  );
}
function render() {
  rows = [];
  const title = profile
    ? "Member profile"
    : page === "Overview"
      ? "Studio overview"
      : page;
  const content = profile
    ? showMember()
    : page === "Members"
      ? directory(false)
      : page === "Expiries"
        ? directory(true)
        : page === "Notifications"
          ? logs()
          : page === "Payments"
            ? payments()
            : page === "Plans & Offers"
              ? plans()
              : page === "Settings"
                ? settings()
                : analytics(page === "Reports");
  app.innerHTML =
    "<aside>" +
    logo +
    "<small>STUDIO ADMIN</small>" +
    Object.entries(pages)
      .map(([p, i]) => btn(p, p, i, p === page ? "chosen" : ""))
      .join("") +
    '<div class="bottom">' +
    btn("Log out", "logout", "log-out") +
    '</div></aside><div class="shade" data-act="menu"></div><main><header>' +
    btn("", "menu", "menu", "menu") +
    "<b>" +
    esc(db.gym.name) +
    "</b>" +
    btn("", "Notifications", "bell") +
    '<b class="owner">' +
    esc(db.gym.owner) +
    '</b></header><article><div class="row title"><div><h1>' +
    esc(title) +
    "</h1><small>" +
    date(today) +
    " · Admin workspace</small></div><div>" +
    (!["Settings", "Plans & Offers"].includes(page)
      ? btn("Export PDF", "print", "download")
      : "") +
    (["Overview", "Members"].includes(page) && !profile
      ? btn("Add member", "edit", "plus", "primary")
      : page === "Payments"
        ? btn("Record payment", "pay", "plus", "primary")
        : page === "Plans & Offers"
          ? btn("Add plan", "plan", "plus", "primary")
          : "") +
    "</div></div>" +
    content +
    "</article></main>";
  lucide.createIcons();
}
const field = (label, k, v = "", type = "text", more = "") =>
  "<label>" +
  (type === "checkbox"
    ? '<input type="checkbox" name="' +
      k +
      '" ' +
      (v ? "checked" : "") +
      ">" +
      label
    : label +
      (Array.isArray(type)
        ? '<select required name="' + k + '">' + opts(type, v) + "</select>"
        : '<input required name="' +
          k +
          '" type="' +
          type +
          '" value="' +
          esc(v) +
          '" ' +
          (type === "number" ? 'min="0" step="0.01" ' : "") +
          more +
          ">")) +
  "</label>";
const amount = (l, k, v = 0) => field(l, k, v, "number");
const submit = (t) =>
  '<p role="alert" class="error"></p><button class="primary">' +
  t +
  "</button>";
function settings() {
  let g = db.gym;
  return box(
    "Studio details",
    '<form id="settings" class="fields">' +
      Object.entries({
        name: "Studio name",
        owner: "Owner",
        phone: "Contact",
        email: "Email",
        address: "Address",
        instagram: "Instagram",
        morning: "Morning",
        evening: "Evening",
        template:
          "Preview only · {name}, {date}. Live text is managed in Meta.",
      })
        .map(([k, l]) => field(l, k, g[k], k === "email" ? "email" : "text"))
        .join("") +
      field(
        "Schedule WhatsApp reminders",
        "reminders",
        g.reminders,
        "checkbox",
      ) +
      submit("Save settings") +
      "</form>",
  );
}
let handler;
function openBox(title, html, save, label = "Save") {
  handler = save;
  modal.innerHTML =
    '<div class="row"><h2>' +
    esc(title) +
    "</h2>" +
    btn("", "close", "x") +
    "</div>" +
    (save ? '<form class="fields">' + html + submit(label) + "</form>" : html);
  modal.showModal();
  lucide.createIcons();
}
function confirmBox(t, fn) {
  openBox(t, "<p>Confirm this change to the records?</p>", fn, "Confirm");
}
const phone = (l, k, v) =>
  field(
    l,
    k,
    v,
    "tel",
    'pattern="[+]?[0-9]{10,15}" placeholder="10–15 digits"',
  );
function enrollment(id, renew) {
  let m = member(id) || {},
    fresh = !id || renew,
    start =
      renew && m.lastEnd >= today
        ? shift(1, m.lastEnd)
        : renew
          ? today
          : m.start || today;
  let choices = db.plans.filter(
      (p) => p.status === "Active" || (!fresh && m.plan === p.id),
    ),
    p = choices.find((p) => p.id === m.plan) || choices[0];
  if (!p) return notify("Activate a plan first");
  let newID = id || "";
  openBox(
    (renew ? "Renew " : id ? "Edit member " : "Add member ") + newID,
    (renew
      ? "<h3>" + esc(m.name) + "</h3>"
      : field("Full name", "name", m.name) +
        field("Age", "age", m.age, "number", 'max="120"') +
        phone("Phone", "phone", m.phone) +
        phone("WhatsApp", "wa", m.wa) +
        field("Same as phone", "same", false, "checkbox") +
        field("WhatsApp consent", "consent", m.consent, "checkbox") +
        field("Home address", "address", m.address) +
        field(
          "Joining date",
          "join",
          m.join || today,
          "date",
          'max="' + today + '"',
        )) +
      (fresh
        ? field(
            "Plan",
            "plan",
            p.id,
            choices.map((p) => [
              p.id,
              p.name + " · " + money(renew ? p.renew : p.price),
            ]),
          ) +
          field("Start", "start", start, "date") +
          field(
            "Expiry",
            "end",
            fresh ? shift(-1, months(start, p.duration)) : m.end,
            "date",
          ) +
          amount("Discount", "discount", p.discount) +
          amount("Amount paid", "paid") +
          field("Method", "method", "UPI", methods) +
          field("Payment due", "due", today, "date") +
          "<output></output><small>Any unpaid balance sets an active membership to Pending payment.</small>"
        : "<p>Use Renew to assign a new term. Changing the WhatsApp number clears consent.</p>"),
    [renew ? "renew" : "edit", id],
    renew ? "Renew membership" : "Save member",
  );
  let f = modal.querySelector("form"),
    a = f.elements;
  function fee() {
    let p = plan(a.plan.value);
    return num(
      (renew ? p.renew : p.price + p.fee) - Number(a.discount?.value || 0),
    );
  }
  function update(e) {
    if (a.same?.checked) a.wa.value = a.phone.value;
    if (!fresh) return;
    let p = plan(a.plan.value);
    if (e && [a.plan, a.start].includes(e.target) && a.start.value)
      a.end.value = shift(-1, months(a.start.value, p.duration));
    if (fresh) {
      if (e?.target === a.plan) a.discount.value = p.discount;
      f.querySelector("output").textContent =
        "Fees " +
        money(fee()) +
        " · Balance " +
        money(num(fee() - a.paid.value));
    }
  }
  f.oninput = update;
  update();
}

function payment(id, bid) {
  let list = db.bills.filter((b) => balance(b) > 0 && (!id || b.member === id));
  if (!list.length) return notify("No outstanding bills");
  let b = bill(bid) || list[0];
  openBox(
    "Record payment",
    field(
      "Outstanding bill",
      "bill",
      b.id,
      list.map((x) => [
        x.id,
        member(x.member).name + " · R" + x.id + " · " + money(balance(x)),
      ]),
    ) +
      amount("Amount", "amount", balance(b)) +
      field("Payment date", "date", today, "date", 'max="' + today + '"') +
      field("Method", "method", "UPI", methods) +
      '<label>Reference<input name="ref"></label><label>Notes<input name="notes"></label>',
    ["pay"],
  );
  modal.querySelector("select").onchange = (e) =>
    (modal.querySelector("[name=amount]").value = balance(
      bill(e.target.value),
    ));
}
function receipt(b) {
  openBox(
    "Receipt R" + b.id,
    details({
      Member: member(b.member).name,
      Plan: b.plan,
      Due: date(b.due),
      Total: money(b.total),
      Paid: money(paid(b)),
      Balance: money(balance(b)),
      Status: bs(b),
    }) +
      b.events
        .map(
          (e) =>
            "<p>" +
            date(e.date) +
            " · " +
            money(e.amount) +
            " · " +
            esc(e.method) +
            " " +
            esc(e.ref) +
            " " +
            esc(e.notes) +
            "</p>",
        )
        .join("") +
      btn("Export PDF", "print") +
      (balance(b) ? btn("Record payment", "settle:" + b.id) : "") +
      (paid(b)
        ? btn("Refund collected amount", "refund:" + b.id)
        : !b.cancel && !refunded(b)
          ? btn("Cancel bill", "void:" + b.id)
          : ""),
  );
}
function printPage() {
  let node = (modal.open ? modal : $("article")).cloneNode(true);
  if (node.querySelector("#results")) {
    node.querySelector("#results").innerHTML = results(true);
    node
      .querySelectorAll("th:last-child,td:last-child")
      .forEach((el) => el.remove());
  }
  node
    .querySelectorAll("button:not(.person,.metric,th button),.tools,.tabs")
    .forEach((x) => x.remove());
  $("#paper").innerHTML =
    logo +
    "<h2>" +
    esc(db.gym.name) +
    "</h2>" +
    esc(db.gym.address) +
    " · " +
    esc(db.gym.phone) +
    "<p>" +
    date(today) +
    "</p>" +
    node.innerHTML;
  if ($("#paper #from"))
    $("#paper .range").innerHTML = date(from) + " – " + date(to);
  let reopen = modal.open;
  modal.close();
  window.onafterprint = () => {
    $("#paper").innerHTML = "";
    if (reopen) modal.showModal();
    window.onafterprint = null;
  };
  window.print();
}

async function api(path, data, key) {
  const r = await fetch(
    "/api/v1/" + path,
    data
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrf,
            ...(key ? { "Idempotency-Key": key } : {}),
          },
          body: JSON.stringify(data),
        }
      : {},
  );
  const value = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && path !== "auth/login") login();
    throw Error(
      value.error ||
        (r.status === 429
          ? "Too many attempts. Try again in 15 minutes."
          : "Request failed. Refresh to check your changes."),
    );
  }
  return value;
}
function login() {
  sequence++;
  clearTimeout(locked);
  csrf = "";
  db = null;
  profile = "";
  page = "Overview";
  reset();
  modal.close();
  modal.innerHTML = "";
  $("#paper").innerHTML = "";
  app.className = "";
  app.innerHTML =
    '<div class="login">' +
    logo +
    '<section><h1>Admin sign in</h1><p>M6 The Power Studio</p><form id="login"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label>' +
    submit("Sign in") +
    "</form></section></div>";
}
async function refresh() {
  let current = sequence;
  const data = await api("dashboard");
  if (sequence !== current) return;
  db = data;
  today = db.today;
  clearTimeout(locked);
  locked = setTimeout(() => {
    login();
  }, 30 * 60000);
  modal.close();
  reset();
  render();
}
async function logout() {
  try {
    await api("auth/logout", {});
    login();
  } catch (e) {
    notify("Logout failed. Check your connection and retry.");
  }
}
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  let form = e.target,
    button = form.querySelector("button.primary"),
    err = form.querySelector(".error");
  if (button.disabled) return;
  button.disabled = true;
  err.textContent = "";
  try {
    const fields = Object.fromEntries(new FormData(form));
    if (form.id === "login") {
      csrf = (await api("auth/login", fields)).csrf;
      form.reset();
      await refresh();
      return;
    }
    const [action, id] = form.id === "settings" ? ["settings"] : handler;
    const values = Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k, v.trim()]),
    );
    const data = { revision: db.revision, id, values };
    if (form.dataset.previous !== JSON.stringify(data)) {
      form.dataset.previous = JSON.stringify(data);
      form.dataset.key = crypto.randomUUID();
    }
    const saved = await api(action, data, form.dataset.key);
    if (saved.entity === "member") {
      profile = "M6-" + String(saved.id).padStart(3, "0");
      page = "Members";
      tab = "Overview";
    }
    await refresh();
    notify("Saved");
  } catch (error) {
    err.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
document.oninput = (e) => {
  if (e.target.id === "query") {
    query = e.target.value;
    pg = 1;
    $("#results").innerHTML = results();
  }
};
document.onchange = (e) => {
  if (e.target.id === "period" && e.target.value) return period(e.target.value);
  if (e.target.id === "filter") {
    filter = e.target.value;
    pg = 1;
    $("#results").innerHTML = results();
  }
  if (["from", "to"].includes(e.target.id)) {
    if (
      !$("#from").value ||
      !$("#to").value ||
      $("#from").value > $("#to").value
    ) {
      notify("Select a valid date range");
      return;
    }
    from = $("#from").value;
    to = $("#to").value;
    render();
  }
};
document.onclick = (e) => {
  let target = e.target.closest("[data-act]");
  if (!db || !target) return;
  let [a, id] = target.dataset.act.split(":"),
    m = member(id),
    b = bill(id),
    l = db.logs.find((x) => x.id == id);
  if (Object.hasOwn(pages, a)) {
    return go(a);
  }
  switch (a) {
    case "menu":
      app.classList.toggle("open");
      return;
    case "logout":
      app.classList.remove("open");
      return logout();
    case "close":
      return modal.close();
    case "pending":
      go("Payments");
      filter = "Outstanding";
      break;
    case "print":
      return printPage();
    case "profile":
      page = "Members";
      profile = id;
      tab = "Overview";
      reset();
      scrollTo(0, 0);
      break;
    case "tab":
      tab = id;
      reset();
      break;
    case "prev":
      pg--;
      break;
    case "next":
      pg++;
      break;
    case "sort":
      dir = sort == id ? -dir : 1;
      sort = +id;
      break;
    case "edit":
      return enrollment(id, false);
    case "renew":
      return enrollment(id, true);
    case "cancel":
      return confirmBox("Cancel membership", [a, id]);
    case "plan": {
      let p = plan(id) || {};
      return openBox(
        id ? "Edit plan" : "Add plan",
        field("Name", "name", p.name) +
          field("Months", "duration", p.duration, [1, 3, 6, 12]) +
          amount("Price", "price", p.price) +
          amount("Renewal", "renew", p.renew) +
          amount("Joining fee", "fee", p.fee) +
          amount("Discount", "discount", p.discount) +
          field("Benefits", "benefits", p.benefits) +
          field("Description", "description", p.description) +
          field("Trainer included", "trainer", p.trainer, "checkbox") +
          field("Status", "status", p.status, ["Active", "Inactive"]),
        [a, id],
      );
    }
    case "delete":
      if (db.members.some((m) => m.plan == id))
        return notify("Assigned plan. Mark inactive instead.");
      return confirmBox("Delete plan", [a, id]);
    case "offer": {
      let o = db.offers.find((o) => o.id == id) || {};
      return openBox(
        "Opening offer",
        field("Name", "name", o.name) +
          amount("Claimed", "used", o.used) +
          amount("Limit (0 for unlimited)", "limit", o.limit) +
          field("Status", "status", o.status, ["Active", "Inactive"]),
        [a, id],
      );
    }
    case "pay":
      return payment(id);
    case "settle":
      return payment(null, id);
    case "receipt":
      return receipt(b);
    case "void":
      return openBox(
        "Cancel bill",
        "<p>This clears the balance. It does not cancel membership. Cancel the membership separately if access should end.</p>",
        [a, id],
        "Confirm",
      );
    case "refund":
      return openBox(
        "Refund " + money(paid(b)),
        "<p>This records a full refund and clears the balance. It does not transfer money or cancel membership. Cancel the membership separately if access should end.</p>" +
          field("Refund method", "method", b.events[0].method, methods),
        [a, id],
        "Confirm refund",
      );
    case "preview":
      return openBox(
        "Reminder preview",
        "<p>" + esc(l.message) + "</p>" + badge(l.status),
      );
  }
  render();
};
document.onkeydown = (e) => {
  if (e.key === "Escape") app.classList.remove("open");
};

window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
async function boot() {
  try {
    csrf = (await api("auth/me")).csrf;
    await refresh();
  } catch (e) {
    login();
    if (!e.message.includes("Sign in required")) notify(e.message);
  }
}
boot();

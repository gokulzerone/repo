# Restaurant Operations Command Center

One daily operating dashboard for the head of a restaurant business. It answers three questions and
nothing else matters until they are answered:

> **How is my restaurant doing today, what needs my attention, and what should I do next?**

Instead of a POS report, a stock spreadsheet, a supplier WhatsApp thread and three delivery-platform
dashboards, this is a single screen that detects the problems, explains what caused them, recommends
the fix, and lets you act on it without leaving the page.

```
Detect  →  Explain  →  Recommend  →  Act  →  Verify
```

---

## Just want to run it?

Download the folder, unzip it, and double-click:

- **Mac or Linux** — `Start Restaurant Command Center.command`
- **Windows** — `Start Restaurant Command Center.bat`

It builds the demo data on first run, picks a free port and opens your browser. If Node.js is
missing or too old, the launcher says so and opens the download page. `HOW-TO-RUN.txt` covers the
rest, including the one-time "unidentified developer" prompt on macOS.

## Quick start (terminal)

Requires **Node.js 22.5 or newer** (it uses the built-in `node:sqlite`). There are no dependencies to
install — no `npm install`, no build step.

```bash
npm run seed     # builds 10 weeks of realistic operating data for a 3-branch group
npm start        # http://localhost:3000
npm test         # 56 tests, no network or fixtures required
```

`npm run seed` writes `data/ops.db`. It is deterministic: the same seed always produces the same
numbers, so screenshots, tests and demos stay stable. Re-run it any time with `--force`, or pass
`--today 2026-08-21 --days 70 --now 21:00` to move the demo clock.

---

## What it does

### The daily dashboard

- **Today's snapshot** — sales, orders, average order value, food cost %, labour cost %, wastage,
  discounts and contribution, each compared against the same weekday rather than against yesterday,
  because a Monday is not a Saturday.
- **Restaurant health, 0–100** — a weighted read across sales, food cost, labour, wastage, inventory,
  customer experience, staff attendance and cash. Every component opens up to show what is dragging.
- **Needs attention** — the exception engine (below), sorted by severity then by money at stake.
- **Today's top five** — the same exceptions, phrased as the five things worth your time, each with
  a button that actually does the thing.

### The exception engine

This is the product. On every page load the system recomputes ~18 classes of exception from live data:

| Domain | Examples |
|---|---|
| Inventory | predicted stockouts, items below reorder level, stock expiring faster than the kitchen can use it, usage running ahead of recipe |
| Money | sales below a normal weekday, food cost over target, labour over target, wastage spike, cash variance |
| Purchasing | orders waiting for approval, overdue supplier invoices, ingredient prices climbing |
| People | shifts short-handed, who has not checked in |
| Customers | rating below standard, open complaints, complaint themes trending up |
| Operations | opening checklist incomplete, order prep time above normal |

Every alert carries four things: **what** (title), **why** (the numbers behind it), **how much**
(rupees at stake, used for ranking) and **what to do** (a link that performs the action). Nothing is
surfaced that you cannot act on.

### The loop, end to end

The dashboard says *"Milk runs out during today's service — 16 l on hand against 36 l a day of use,
nothing on order"*. You click **Create purchase order**; the form arrives pre-filled with the
quantity that tops stock back up to par, the cheapest current supplier and today's price. You submit
it, and the alert changes from critical to a note that cover now depends on an unapproved order.
Approve it and the alert clears. Receive it and stock moves, a batch is recorded with its expiry and
the supplier invoice is raised on that supplier's terms.

That path is covered end to end by tests (`test/domain.test.js` → *detect -> act -> verify*).

### The rest of the modules

**Sales** (hourly curve, pace projection, four comparison bases, 28-day trends) ·
**Channels** (dine-in, takeaway, marketplaces, own ordering — with commission and what you actually
*kept*) · **Inventory** (cover, run-out dates, expiry, variance, fast/slow movers, valuation) ·
**Purchasing** (orders, approvals, payables, price movements, supplier comparison and reliability) ·
**Menu** (recipe costing at live prices, popularity × profitability matrix, concrete recommendations)
· **Wastage** (spike detection, contributors, reasons, logging) · **Staff** (shift coverage,
attendance, overtime, labour cost) · **Expenses & cash** (categories, reconciliation, variance) ·
**Customers** (ratings, complaint themes week over week, resolution) · **Tasks** (opening and closing
checklists) · **Reports** (daily close with tomorrow's priorities, weekly, monthly P&L, branch
comparison, product KPIs) · **Ask** (the AI restaurant manager).

### The AI restaurant manager

Ask in plain English — *"Why has food cost increased?"*, *"What should I purchase tomorrow?"*,
*"Which supplier is becoming expensive?"* — and get an answer composed from the restaurant's own
numbers, with the working shown and links to act on it.

The composer is deliberately deterministic: it detects intent, runs the same queries the dashboard
runs, and writes the answer from the results. Every sentence is traceable to a row in the database,
it works offline, and it cannot invent a number. `GET /api/assistant/context` returns the full fact
pack it used — that is the hand-off point for a hosted model that can do freer phrasing while the
numbers stay grounded.

---

## Architecture

```
server.js                 entry point
src/
  db/
    schema.sql            the operational data model (26 tables)
    reference-data.js     ingredients, suppliers, menu + recipes, roster, checklists
    seed.js               deterministic 10-week data generator
    index.js              node:sqlite wrapper, scope helper, transactions
  domain/                 all the thinking, no HTML
    metrics.js            sales, costs, comparisons, health score
    inventory.js          cover, run-out prediction, expiry, variance
    purchasing.js         POs, payables, price intelligence, supplier comparison
    menu.js               recipe costing, menu engineering
    wastage.js  staff.js  tasks.js  customers.js
    alerts.js             the exception engine + priorities + north-star metric
    assistant.js          intent detection, answer composition, context pack
    reports.js            daily close, weekly, monthly, product KPIs
  http/
    server.js router.js   ~150 lines of plumbing
    layout.js html.js components.js
    routes.js             every route, HTML and JSON
    views/                one file per screen, server-rendered
public/app.css            one stylesheet, light and dark
test/                     56 tests over the domain and the HTTP layer
```

**Zero dependencies, on purpose.** The database is `node:sqlite`, the pages are server-rendered
strings, the charts are inline SVG. `git clone && npm start` works on a machine with no network. The
trade-off is that there is no client-side interactivity beyond forms and links — for a dashboard read
in a kitchen doorway on a bad phone connection, that is the right trade.

**No ORM, on purpose.** Restaurant reporting is aggregate-heavy; SQL says what it means far more
clearly than a query builder would. Every query is scoped through one small `scope()` helper so
"all branches" and "one branch" are the same code path.

**Nothing is pre-aggregated.** Alerts, health and every number on every screen are computed from the
operational tables on each request, so a reporting table can never drift away from reality. On 70k
orders the dashboard renders in well under a second.

### Data model

26 tables covering restaurants and targets · ingredients, stock levels and batches · suppliers,
prices, purchase orders, order lines and invoices · menu items and recipes · orders and order items ·
a theoretical consumption ledger (what the recipes say was used, against what the kitchen issued —
that gap is inventory variance) · wastage · expenses · cash reconciliation · staff, shift
requirements and attendance · customer feedback · checklists and ticks · alert state, resolution log
and the assistant question log.

### JSON API

Every screen is also available as JSON, so the data can feed a mobile app, a WhatsApp bot or a BI tool:

```
GET /api/health              GET /api/dashboard         GET /api/alerts
GET /api/inventory           GET /api/inventory/risks   GET /api/menu
GET /api/purchasing/payables GET /api/reports/daily     GET /api/reports/weekly
GET /api/reports/monthly     GET /api/kpis              GET /api/assistant?q=...
GET /api/assistant/context
```

All of them take `?restaurant=<id>` (0 or omitted for the whole group) and `?date=<YYYY-MM-DD>`.

---

## Multi-branch

Business → region → restaurant. Pick a branch in the header and every screen, link and alert follows
it. In the group view, financial exceptions are aggregated while inventory and staffing exceptions
stay branch-level and labelled by branch — a group-wide average would hide the one kitchen that is
about to run out of chicken.

---

## The north-star metric

The product measures itself on **problems identified and resolved per restaurant per day**, not on
logins or dashboard views. Marking an alert handled writes to a resolution log; `/reports?view=product`
tracks detected against resolved, alongside purchase orders raised straight from an alert, checklist
completion and what the restaurant head actually asks the assistant.

---

## The demo data

Three branches (Indiranagar, Koramangala, Jubilee Hills), 40 ingredients, 25 dishes with full
recipes, 6 suppliers with price history, ~70 staff, and 10 weeks of trading — around 70,000 orders
and 176,000 order lines, seeded in about two seconds.

The current day is deliberately imperfect, so there is something real to work on:

- milk and paneer will not survive the service, with nothing on order
- chicken is only covered if the ₹32,220 purchase order waiting for approval gets approved
- chicken has risen 12% in 30 days, dragging food cost to 31.3% against a 30% target
- wastage is 62% above normal, concentrated in chicken overproduction
- three evening kitchen staff never checked in, leaving that shift short by two
- ₹18,400 of supplier invoices are past due
- service-speed complaints are up week on week
- the till is ₹2,474 short

Ingredient prices drift over the seeded window and recipe costs are recomputed from them, so the food
cost trend has a real cause you can trace from the dashboard to a supplier price line.

---

## What is not built

Scoped out of this first version, and honest about it: authentication and the role-based permissions
in §25 of the brief (every screen is currently the owner's view), live POS/delivery-platform
integrations (the seeder stands in for them), push notifications and the end-of-day digest delivery
itself (the report is generated, not emailed), and editing masters — menu, recipes, staff and
suppliers are seeded rather than managed in the UI. The five MVP modules from the brief — daily
dashboard, inventory, purchasing, menu costing and daily tasks — are complete, with the AI assistant
sitting on top of them.

See `docs/prd-coverage.md` for a section-by-section map from the brief to the code.

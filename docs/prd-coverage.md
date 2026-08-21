# PRD coverage

A section-by-section map from the product brief to where it lives in the code. "Partial" and "Not
built" rows say what is missing rather than hiding it.

| § | Requirement | Status | Where |
|---|---|---|---|
| 5.1 | Exception-first: surface what needs attention, not 50 metrics | Built | `src/domain/alerts.js`, dashboard "Needs attention" |
| 5.2 | Daily-first: the first screen answers "what's happening today?" | Built | `/` · every query is scoped to a business date |
| 5.3 | Action over information: every metric leads to an action | Built | Each alert carries `action.href`; dashboard CTAs raise POs, open reconciliation, find cover |
| 7.1 | Today's snapshot | Built | `salesSummary()` → KPI row on `/` |
| 7.2 | Business health score | Built | `healthScore()` — 8 weighted components, each explained |
| 7.3 | Today's alerts | Built | `buildAlerts()` — critical / review / going well |
| 7.4 | Today's top 5 priorities | Built | `todaysPriorities()` — ranked by severity then rupees at stake |
| 8 | Sales & revenue, all comparison bases | Built | `/sales` — gross, net, tax, discounts, refunds, AOV, by hour/day/channel/payment; today vs yesterday, vs same day last week, vs 4-week weekday average, week vs week, month vs month |
| 9 | Order channels incl. commission | Built | `/channels` — orders, sales, AOV, commission and "kept" per channel |
| 10 | Inventory: have / need / running out | Built | `/inventory` — cover from real consumption, run-out dates, expiry, variance, movers, valuation |
| 10 | Predictive stockout with a Create PO CTA | Built | `stockoutRisks()` → `/inventory/:id/reorder` |
| 11 | Purchasing & suppliers | Built | `/purchasing` — orders, approvals, receipts, invoices, payables |
| 11 | Supplier intelligence (price rises, cheaper source, late deliveries) | Built | `priceMovements()`, `supplierComparison()`, `supplierReliability()` |
| 12 | Food cost % against target, by category and item, with trend | Built | `salesSummary().foodCostPct`, `/menu?view=costing`, 28-day trend on `/sales` |
| 13 | Recipe & menu costing, auto-updating with ingredient prices | Built | `recipeCost()` computes from live prices; `menuCosting()` also shows the 30-day cost movement |
| 14 | Wastage tracking, spike detection, top contributors | Built | `/wastage` — six reason codes, 28-day baseline, logging that also moves stock |
| 15 | Menu performance: popularity × profitability, with recommendations | Built | `menuPerformance()` (70%-of-average popularity rule), `menuRecommendations()` |
| 16 | Staff: attendance, shifts, late, absent, overtime, labour cost | Built | `/staff` — coverage per shift and department, shortfall alerts |
| 17 | Opening and closing checklists with completion % | Built | `/tasks` — tickable, with 28-day completion history |
| 18 | Expenses and cash reconciliation with variance flag | Built | `/expenses` — categories, month to date, expected vs counted cash |
| 19 | Customer experience and complaint trends | Built | `/customers` — ratings, themes week over week, open complaints, resolution |
| 20 | Alerts across financial, inventory, operational and customer | Built | `src/domain/alerts.js` covers all four families |
| 21 | AI restaurant manager answering from operational data | Built (deterministic) | `/assistant` — every listed example question is handled; see the note below |
| 22 | Daily operating rhythm and end-of-day summary | Built | Part-finished days are compared like-for-like and projected; `endOfDayReport()` + tomorrow's priorities |
| 23 | Daily / weekly / monthly reporting | Built | `/reports` — daily close, weekly review, monthly P&L |
| 24 | Multi-branch: business → region → restaurant, with comparison | Built | Branch scope in the header; `/reports?view=branches`; branch-level alerts stay labelled in the group view |
| 25 | User roles and permissions | Not built | No authentication yet — every screen is the owner's view. The data model supports it (checklists already carry an owning role) |
| 26 | MVP scope: dashboard, inventory, purchasing, menu costing, daily tasks | Built | All five, with the assistant on top |
| 27 | MVP user journey (detect → act → the issue disappears) | Built | Covered end to end by the *detect -> act -> verify* test |
| 28 | Business, operational, customer and product KPIs | Built | `/reports?view=product` |
| 29 | North-star: problems identified and resolved per restaurant per day | Built | `resolution_log` table, `resolutionStats()` |
| 30 | Vision: proactive operating system | Partial | The system detects, explains and recommends; it does not yet execute routine decisions on its own |

## Notes on the two partial rows

**The AI assistant (§21).** The answer composer is rule-based rather than a hosted model call. It
detects intent, runs the same queries the dashboard runs, and writes the answer from the results. The
reason is that every sentence then traces to a database row — the assistant cannot invent a number,
and it works with no API key and no network. `GET /api/assistant/context` returns the complete fact
pack behind any answer, which is the seam where a hosted model slots in for phrasing without giving
up that guarantee.

**Autonomous execution (§30).** The product currently stops one step short of acting by itself: it
proposes the purchase order, pre-fills it and puts it one click away, but a person approves it. The
plumbing for going further already exists — purchase orders record whether they came from an alert,
and resolutions are logged — so the step from "recommend" to "execute, with an audit trail" is a
policy decision rather than an architectural one.

## Data the seeder stands in for

There is no POS, accounting or delivery-platform integration. `src/db/seed.js` generates what those
systems would send: orders with channel, payment method and prep time; attendance; wastage; expenses;
cash counts; supplier price lists; and customer feedback. Everything downstream — every metric, alert
and report — runs on that data exactly as it would on the real feeds.

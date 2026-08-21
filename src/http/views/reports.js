// Daily close, weekly review, monthly picture, branch comparison and the
// product's own KPIs.

import { html } from '../html.js';
import { link } from '../layout.js';
import { card, kpi, priorityList, sparkline, table, deltaTag } from '../components.js';
import { rupees, pct, round, titleCase } from '../../lib/format.js';
import { prettyDate, weekday } from '../../lib/dates.js';

function formatValue(line) {
  if (line.format === 'money') return rupees(line.value);
  if (line.format === 'percent') return pct(line.value);
  return String(line.value);
}

export function reportsView(ctx, data) {
  const { view } = data;
  const tabs = html`
    <div class="chiplist">
      <a class="chip" href="${link(ctx, '/reports', { view: null })}">Daily close</a>
      <a class="chip" href="${link(ctx, '/reports', { view: 'weekly' })}">Weekly</a>
      <a class="chip" href="${link(ctx, '/reports', { view: 'monthly' })}">Monthly</a>
      <a class="chip" href="${link(ctx, '/reports', { view: 'branches' })}">Branches</a>
      <a class="chip" href="${link(ctx, '/reports', { view: 'product' })}">Product KPIs</a>
    </div>
  `;
  const body = view === 'weekly' ? weekly(ctx, data.weekly)
    : view === 'monthly' ? monthly(ctx, data.monthly)
    : view === 'branches' ? branches(ctx, data)
    : view === 'product' ? product(ctx, data.kpis)
    : daily(ctx, data.daily);
  return html`${tabs}${body}`;
}

function daily(ctx, report) {
  return html`
    ${card({
      title: report.title,
      body: html`
        ${table({
          columns: [
            { label: 'Metric', render: (r) => r.label },
            { label: 'Value', numeric: true, render: (r) => formatValue(r) },
            { label: 'Change', numeric: true, render: (r) => (r.changePct !== undefined ? deltaTag(r.changePct, r.good) : '—') },
            { label: 'Target', numeric: true, render: (r) => (r.target !== undefined ? pct(r.target) : '—') },
          ],
          rows: report.lines,
        })}
        <p class="small muted">Sent as the end-of-day summary when the restaurant closes.</p>
      `,
    })}

    <div class="grid grid--2">
      ${card({ title: 'Tomorrow\'s priorities', body: priorityList(report.tomorrow, { emptyMessage: 'Nothing carried over - a clean close.' }) })}
      ${card({
        title: 'Biggest wastage today',
        body: table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
          ],
          rows: report.wastage.top,
          empty: 'Nothing recorded.',
        }),
      })}
    </div>
  `;
}

function weekly(ctx, report) {
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Net sales', value: rupees(report.current.net), delta: report.changes.net, meta: 'vs previous week' })}
      ${kpi({ label: 'Orders', value: report.current.orders, delta: report.changes.orders })}
      ${kpi({ label: 'Food cost', value: pct(report.current.foodCostPct), meta: `${report.changes.foodCostPct > 0 ? '+' : ''}${report.changes.foodCostPct}pp vs last week`, deltaGood: 'down' })}
      ${kpi({ label: 'Labour cost', value: pct(report.labourPct), meta: rupees(report.labour), deltaGood: 'down' })}
      ${kpi({ label: 'Wastage', value: rupees(report.wastage), meta: `${report.wastagePct}% of sales`, deltaGood: 'down' })}
    </div>

    <div class="grid grid--2">
      ${card({ title: 'Net sales by day', body: sparkline(report.current.days.map((d) => ({ label: d.date, value: d.net }))) })}
      ${card({
        title: 'Channels this week',
        body: table({
          columns: [
            { label: 'Channel', render: (r) => titleCase(r.channel) },
            { label: 'Orders', numeric: true, render: (r) => r.orders },
            { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
            { label: 'Commission', numeric: true, render: (r) => rupees(r.commission) },
            { label: 'Kept', numeric: true, render: (r) => rupees(r.net - r.commission) },
          ],
          rows: report.channels,
        }),
      })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Top dishes by contribution',
        body: table({
          columns: [
            { label: 'Dish', render: (r) => r.name },
            { label: 'Sold', numeric: true, render: (r) => r.qty },
            { label: 'Contribution', numeric: true, render: (r) => rupees(r.contribution) },
            { label: 'Class', render: (r) => r.classLabel },
          ],
          rows: report.menu.items.slice(0, 8),
        }),
      })}
      ${card({
        title: 'Wastage by reason',
        body: table({
          columns: [
            { label: 'Reason', render: (r) => titleCase(r.reason) },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
          ],
          rows: report.wastageReasons,
        }),
      })}
    </div>
  `;
}

function monthly(ctx, report) {
  const c = report.current;
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Net sales', value: rupees(c.net), delta: report.changes.net, meta: 'vs last month' })}
      ${kpi({ label: 'Gross profit', value: rupees(c.grossProfit), delta: report.changes.grossProfit, meta: pct(c.grossMarginPct) })}
      ${kpi({ label: 'Operating profit', value: rupees(c.operatingProfit), delta: report.changes.operatingProfit, meta: pct(c.operatingMarginPct) })}
      ${kpi({ label: 'Orders', value: c.orders })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: `Profit and loss · ${prettyDate(report.from)} to ${prettyDate(report.to)}`,
        body: table({
          columns: [
            { label: 'Line', render: (r) => r[0] },
            { label: 'This month', numeric: true, render: (r) => rupees(r[1]) },
            { label: 'Last month', numeric: true, render: (r) => rupees(r[2]) },
          ],
          rows: [
            ['Net sales', c.net, report.previous.net],
            ['Cost of food sold', -c.cogs, -report.previous.cogs],
            ['Gross profit', c.grossProfit, report.previous.grossProfit],
            ['Labour', -c.labour, -report.previous.labour],
            ['Wastage', -c.wastage, -report.previous.wastage],
            ['Delivery commission', -c.commission, -report.previous.commission],
            ['Operating expenses', -c.expenses, -report.previous.expenses],
            ['Operating profit', c.operatingProfit, report.previous.operatingProfit],
          ],
        }),
      })}
      ${card({
        title: 'Operating expenses',
        body: table({
          columns: [
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'Amount', numeric: true, render: (r) => rupees(r.amount) },
          ],
          rows: report.expenseBreakdown,
        }),
      })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Purchase spend by category · 30 days',
        body: table({
          columns: [
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'Amount', numeric: true, render: (r) => rupees(r.amount) },
          ],
          rows: report.purchases,
        }),
      })}
      ${card({
        title: 'Supplier payables',
        body: html`
          <div class="grid grid--3">
            ${kpi({ label: 'Outstanding', value: rupees(report.payables.outstanding) })}
            ${kpi({ label: 'Overdue', value: rupees(report.payables.overdueTotal) })}
            ${kpi({ label: 'Invoices', value: report.payables.invoices.length })}
          </div>
        `,
      })}
    </div>
  `;
}

function branches(ctx, data) {
  return html`
    ${card({
      title: `Branch comparison · last ${data.branchWindow} days`,
      body: table({
        columns: [
          { label: 'Branch', render: (r) => r.name },
          { label: 'Region', render: (r) => r.region },
          { label: 'Orders', numeric: true, render: (r) => r.orders },
          { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
          { label: 'Avg order', numeric: true, render: (r) => rupees(r.aov) },
          { label: 'Food cost', numeric: true, render: (r) => pct(r.food_cost_pct ?? 0) },
          { label: 'Wastage', numeric: true, render: (r) => rupees(data.branchExtras[r.restaurant_id]?.wastage ?? 0) },
          { label: 'Labour', numeric: true, render: (r) => pct(data.branchExtras[r.restaurant_id]?.labourPct ?? 0) },
          { label: 'Rating', numeric: true, render: (r) => `${data.branchExtras[r.restaurant_id]?.rating ?? '—'}★` },
          { label: 'Health', numeric: true, render: (r) => data.branchExtras[r.restaurant_id]?.health ?? '—' },
        ],
        rows: data.branches,
      }),
    })}
    <p class="small muted">Business → region → restaurant. Pick a single branch in the header to drill into its day.</p>
  `;
}

function product(ctx, kpis) {
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Problems detected today', value: kpis.northStar.detected })}
      ${kpi({ label: 'Problems resolved today', value: kpis.northStar.resolved })}
      ${kpi({ label: 'Purchase orders raised', value: kpis.purchaseOrders.created, meta: `${kpis.purchaseOrders.fromAlerts} straight from an alert` })}
      ${kpi({ label: 'Task completion', value: pct(kpis.taskCompletionPct, { decimals: 0 }), meta: 'last 14 days' })}
      ${kpi({ label: 'Questions asked', value: kpis.assistant.total, meta: 'of the AI manager' })}
    </div>

    ${card({
      title: 'North star · problems identified and resolved per restaurant per day',
      body: html`
        <p class="small muted">${kpis.northStar.label}. Counting resolutions rather than logins is the only way to tell
          whether the product is actually helping the restaurant run better.</p>
        ${kpis.northStar.history.length
          ? sparkline(kpis.northStar.history.map((h) => ({ label: h.date, value: h.resolved })), { format: (v) => `${v} resolved` })
          : html`<p class="muted small">No resolutions recorded yet. Mark an alert handled on the dashboard and it appears here.</p>`}
      `,
    })}

    ${card({
      title: 'What the restaurant head asks the assistant',
      body: table({
        columns: [
          { label: 'Topic', render: (r) => titleCase(r.intent) },
          { label: 'Questions', numeric: true, render: (r) => r.n },
        ],
        rows: kpis.assistant.byIntent,
        empty: 'No questions asked yet.',
      }),
    })}
  `;
}

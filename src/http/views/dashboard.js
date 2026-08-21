// The daily dashboard: the one screen that answers "how is the restaurant
// doing today, what needs my attention, and what should I do next".

import { html, raw } from '../html.js';
import { link } from '../layout.js';
import { alertCard, card, healthDial, hourChart, kpi, priorityList, sparkline, table } from '../components.js';
import { rupees, rupeesShort, pct, round, titleCase } from '../../lib/format.js';
import { prettyDate, weekday, addDays } from '../../lib/dates.js';

export function dashboardView(ctx, data) {
  const { summary, comparison, health, alerts, priorities, hours, trend, projection, channels, checklists, targets, risks } = data;
  const weekdayAvg = comparison.weekdayAvg;

  const snapshot = html`
    <div class="grid grid--kpi">
      ${kpi({
        label: 'Net sales',
        value: rupees(summary.net),
        delta: weekdayAvg?.netChange ?? comparison.yesterday.netChange,
        meta: weekdayAvg ? `vs avg ${weekday(ctx.date)}` : 'vs yesterday',
      })}
      ${kpi({ label: 'Orders', value: summary.orders, delta: weekdayAvg?.ordersChange ?? comparison.yesterday.ordersChange, meta: `${summary.cancelled} cancelled` })}
      ${kpi({ label: 'Average order', value: rupees(summary.aov), delta: comparison.yesterday.aov ? round(((summary.aov - comparison.yesterday.aov) / comparison.yesterday.aov) * 100, 1) : null, meta: 'vs yesterday' })}
      ${kpi({ label: 'Food cost', value: pct(summary.foodCostPct), deltaGood: 'down', target: pct(targets.food_cost_pct), meta: rupees(summary.cogs) })}
      ${kpi({ label: 'Labour cost', value: pct(summary.labourPct), deltaGood: 'down', target: pct(targets.labour_cost_pct), meta: rupees(summary.labour) })}
      ${kpi({ label: 'Wastage', value: rupees(summary.wastage), delta: data.wastage.changePct, deltaGood: 'down', meta: `${summary.wastagePct}% of sales` })}
      ${kpi({ label: 'Discounts', value: rupees(summary.discount), meta: `${round((summary.discount / (summary.gross || 1)) * 100, 1)}% of gross` })}
      ${kpi({ label: 'Contribution', value: rupees(summary.contribution), meta: 'after food, labour, waste, commission' })}
    </div>
  `;

  const attention = html`
    <div class="stack">
      ${alerts.critical.map((a) => alertCard(a, { ctx }))}
      ${alerts.warning.slice(0, 5).map((a) => alertCard(a, { ctx }))}
      ${alerts.good.map((a) => alertCard(a, { ctx, showActions: false }))}
      ${!alerts.all.length ? html`<p class="muted small">Nothing is outside its normal range today.</p>` : ''}
      ${alerts.warning.length > 5 ? html`<a class="btn" href="${link(ctx, '/alerts')}">See all ${alerts.all.length} alerts</a>` : ''}
    </div>
  `;

  return html`
    ${snapshot}

    <div class="grid grid--wide">
      ${card({
        title: `Needs attention · ${alerts.counts.critical} critical, ${alerts.counts.warning} to review`,
        link: link(ctx, '/alerts'),
        linkLabel: 'All alerts',
        body: attention,
      })}
      <div class="grid">
        ${card({ title: 'Restaurant health', body: healthDial(health) })}
        ${card({
          title: 'Today\'s top 5',
          link: link(ctx, '/alerts'),
          body: priorityList(priorities),
        })}
      </div>
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Sales by hour',
        link: link(ctx, '/sales'),
        body: html`
          ${hourChart(hours)}
          ${projection.projectedNet ? html`
            <p class="small muted">${ctx.isToday
              ? `About ${pct(projection.share * 100, { decimals: 0 })} of a normal trading day is done. On this pace the day closes near ${rupeesShort(projection.projectedNet)}.`
              : ''}</p>
          ` : ''}
        `,
      })}
      ${card({
        title: 'Net sales, last 28 days',
        link: link(ctx, '/reports'),
        body: sparkline(trend.map((t) => ({ label: t.date, value: t.net }))),
      })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Channels today',
        link: link(ctx, '/channels'),
        body: table({
          columns: [
            { label: 'Channel', render: (r) => titleCase(r.channel) },
            { label: 'Orders', numeric: true, render: (r) => r.orders },
            { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
            { label: 'Avg order', numeric: true, render: (r) => rupees(r.aov) },
            { label: 'Commission', numeric: true, render: (r) => (r.commission ? rupees(r.commission) : '—') },
            { label: 'Kept', numeric: true, render: (r) => rupees(r.net - r.commission) },
          ],
          rows: channels,
          empty: 'No orders yet today.',
        }),
      })}
      ${card({
        title: 'Running out next',
        link: link(ctx, '/inventory'),
        body: table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'On hand', numeric: true, render: (r) => `${r.qty} ${r.unit}` },
            { label: 'Per day', numeric: true, render: (r) => `${r.dailyUsage} ${r.unit}` },
            { label: 'Cover', numeric: true, render: (r) => (r.coverWithOrder < 1 ? html`<span class="status status--critical">${r.coverWithOrder}d</span>` : `${r.coverWithOrder}d`) },
            { label: '', render: (r) => html`<a class="btn" href="${link(ctx, `/inventory/${r.id}/reorder`)}">Order</a>` },
          ],
          rows: risks.slice(0, 6),
          empty: 'Every ingredient has more than three days of cover.',
        }),
      })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Opening and closing checklists',
        link: link(ctx, '/tasks'),
        body: html`
          <div class="stack">
            ${checklists.map((list) => html`
              <div class="stack">
                <div class="row small">
                  <strong>${list.name}</strong>
                  <span class="right muted">${list.pct}% · ${list.completed}/${list.total}</span>
                </div>
                <span class="progress"><span class="progress__fill" style="width: ${list.pct}%"></span></span>
                ${list.outstanding.length ? html`<p class="small muted">Outstanding: ${list.outstanding.slice(0, 3).map((i) => i.label).join(', ')}</p>` : ''}
              </div>
            `)}
          </div>
        `,
      })}
      ${card({
        title: 'Ask the restaurant manager',
        link: link(ctx, '/assistant'),
        linkLabel: 'Open',
        body: html`
          <form class="ask" method="get" action="/assistant">
            <input type="hidden" name="restaurant" value="${ctx.restaurantId}">
            <input type="hidden" name="date" value="${ctx.date}">
            <input type="text" name="q" placeholder="Why has food cost increased?" aria-label="Ask a question">
            <button class="btn btn--primary" type="submit">Ask</button>
          </form>
          <div class="chiplist">
            ${data.suggested.slice(0, 4).map((q) => html`<a class="chip" href="${link(ctx, '/assistant', { q })}">${q}</a>`)}
          </div>
        `,
      })}
    </div>
  `;
}

export function alertsView(ctx, data) {
  const { alerts } = data;
  const group = (list, title, empty) => card({
    title,
    body: html`<div class="stack">${list.length ? list.map((a) => alertCard(a, { ctx })) : html`<p class="muted small">${empty}</p>`}</div>`,
  });
  return html`
    <div class="grid">
      ${group(alerts.critical, `Critical · ${alerts.critical.length}`, 'Nothing critical right now.')}
      ${group(alerts.warning, `Worth reviewing · ${alerts.warning.length}`, 'Nothing to review.')}
      ${group(alerts.good, 'Going well', 'No standout wins today.')}
    </div>
    <p class="small muted">Alerts are recomputed from live data on every page load. Marking one handled records it against
      today's north-star metric: problems identified and resolved per restaurant per day.</p>
  `;
}

// Sales and channel views: what came in, through which door, and what was
// left after the platforms took their cut.

import { html } from '../html.js';
import { link } from '../layout.js';
import { card, hourChart, kpi, sparkline, table, deltaTag } from '../components.js';
import { rupees, pct, round, titleCase } from '../../lib/format.js';
import { prettyDate, weekday } from '../../lib/dates.js';

export function salesView(ctx, data) {
  const { summary, comparison, hours, days, payments, channels, projection } = data;
  const rows = [
    ['Today', comparison.today],
    ['Yesterday', comparison.yesterday],
    [`Same ${weekday(ctx.date)} last week`, comparison.lastWeek],
    [comparison.weekdayAvg ? `Average ${weekday(ctx.date)} (${comparison.weekdayAvg.weeks} weeks)` : 'Average', comparison.weekdayAvg ?? {}],
  ];

  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Gross sales', value: rupees(summary.gross), meta: 'before discounts' })}
      ${kpi({ label: 'Discounts', value: rupees(summary.discount), meta: `${round((summary.discount / (summary.gross || 1)) * 100, 1)}% of gross`, deltaGood: 'down' })}
      ${kpi({ label: 'Net sales', value: rupees(summary.net), delta: comparison.yesterday.netChange, meta: 'vs yesterday' })}
      ${kpi({ label: 'Taxes collected', value: rupees(summary.tax), meta: 'paid onward' })}
      ${kpi({ label: 'Refunds', value: rupees(summary.refunds), meta: `${summary.refunded} orders`, deltaGood: 'down' })}
      ${kpi({ label: 'Orders', value: summary.orders, delta: comparison.yesterday.ordersChange, meta: `${summary.cancelled} cancelled` })}
      ${kpi({ label: 'Average order', value: rupees(summary.aov) })}
      ${kpi({ label: 'Commission', value: rupees(summary.commission), meta: 'delivery platforms', deltaGood: 'down' })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Sales by hour',
        body: html`
          ${hourChart(hours)}
          ${ctx.isToday && projection.projectedNet ? html`<p class="small muted">On this pace the day closes near ${rupees(projection.projectedNet)} from about ${projection.projectedOrders} orders.</p>` : ''}
        `,
      })}
      ${card({
        title: 'Comparisons',
        body: table({
          columns: [
            { label: 'Period', render: (r) => r[0] },
            { label: 'Net sales', numeric: true, render: (r) => (r[1].net !== undefined ? rupees(r[1].net) : '—') },
            { label: 'Orders', numeric: true, render: (r) => r[1].orders ?? '—' },
            { label: 'Avg order', numeric: true, render: (r) => (r[1].aov ? rupees(r[1].aov) : '—') },
            { label: 'Food cost', numeric: true, render: (r) => (r[1].foodCostPct ? pct(r[1].foodCostPct) : '—') },
            { label: 'vs today', numeric: true, render: (r) => (r[1].netChange !== undefined ? deltaTag(-r[1].netChange) : '—') },
          ],
          rows,
        }),
      })}
    </div>

    <div class="grid grid--2">
      ${card({ title: 'Net sales, last 28 days', body: sparkline(days.map((d) => ({ label: d.date, value: d.net }))) })}
      ${card({ title: 'Food cost %, last 28 days', body: sparkline(days.map((d) => ({ label: d.date, value: d.food_cost_pct ?? 0 })), { target: data.targets.food_cost_pct, format: (v) => pct(v) }) })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Payment methods today',
        body: table({
          columns: [
            { label: 'Method', render: (r) => titleCase(r.payment_method) },
            { label: 'Orders', numeric: true, render: (r) => r.orders },
            { label: 'Collected', numeric: true, render: (r) => rupees(r.collected) },
          ],
          rows: payments,
        }),
      })}
      ${card({
        title: 'Channels today',
        link: link(ctx, '/channels'),
        body: table({
          columns: [
            { label: 'Channel', render: (r) => titleCase(r.channel) },
            { label: 'Orders', numeric: true, render: (r) => r.orders },
            { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
            { label: 'Kept', numeric: true, render: (r) => rupees(r.net - r.commission) },
          ],
          rows: channels,
        }),
      })}
    </div>

    <div class="grid">
      ${card({
        title: 'Daily detail, last 28 days',
        body: table({
          columns: [
            { label: 'Date', render: (r) => `${weekday(r.date).slice(0, 3)} ${prettyDate(r.date)}` },
            { label: 'Orders', numeric: true, render: (r) => r.orders },
            { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
            { label: 'Discounts', numeric: true, render: (r) => rupees(r.discount) },
            { label: 'Cost of food', numeric: true, render: (r) => rupees(r.cogs) },
            { label: 'Food cost', numeric: true, render: (r) => pct(r.food_cost_pct ?? 0) },
          ],
          rows: [...days].reverse(),
        }),
      })}
    </div>
  `;
}

export function channelsView(ctx, data) {
  const { channels, window, byBranch } = data;
  const totalNet = channels.reduce((sum, c) => sum + c.net, 0);
  const totalCommission = channels.reduce((sum, c) => sum + c.commission, 0);

  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Net sales', value: rupees(totalNet), meta: `${window} days` })}
      ${kpi({ label: 'Commission paid', value: rupees(totalCommission), meta: `${round((totalCommission / (totalNet || 1)) * 100, 1)}% of net sales`, deltaGood: 'down' })}
      ${kpi({ label: 'Kept', value: rupees(totalNet - totalCommission), meta: 'after platform fees' })}
      ${kpi({ label: 'Orders', value: channels.reduce((sum, c) => sum + c.orders, 0) })}
    </div>

    ${card({
      title: `Channel performance · last ${window} days`,
      body: html`
        ${table({
          columns: [
            { label: 'Channel', render: (r) => titleCase(r.channel) },
            { label: 'Orders', numeric: true, render: (r) => r.orders },
            { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
            { label: 'Avg order', numeric: true, render: (r) => rupees(r.aov) },
            { label: 'Discounts', numeric: true, render: (r) => rupees(r.discount) },
            { label: 'Commission', numeric: true, render: (r) => (r.commission ? rupees(r.commission) : '—') },
            { label: 'Kept', numeric: true, render: (r) => rupees(r.net - r.commission) },
            { label: 'Kept %', numeric: true, render: (r) => pct(((r.net - r.commission) / (r.net || 1)) * 100) },
            { label: 'Prep time', numeric: true, render: (r) => `${r.avg_prep_minutes} min` },
          ],
          rows: channels,
        })}
        <p class="small muted">A lakh of delivery revenue is not a lakh in the bank. "Kept" is what is left after the
          platform's commission, before food and labour.</p>
      `,
    })}

    ${byBranch.length > 1 ? card({
      title: 'By branch',
      body: table({
        columns: [
          { label: 'Branch', render: (r) => r.name },
          { label: 'Orders', numeric: true, render: (r) => r.orders },
          { label: 'Net sales', numeric: true, render: (r) => rupees(r.net) },
          { label: 'Avg order', numeric: true, render: (r) => rupees(r.aov) },
          { label: 'Food cost', numeric: true, render: (r) => pct(r.food_cost_pct ?? 0) },
        ],
        rows: byBranch,
      }),
    }) : ''}
  `;
}

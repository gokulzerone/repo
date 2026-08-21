// Wastage, staffing, checklists, expenses and customer experience.

import { html, raw } from '../html.js';
import { link } from '../layout.js';
import { card, kpi, sparkline, table, deltaTag } from '../components.js';
import { rupees, pct, round, titleCase, qty as fmtQty } from '../../lib/format.js';
import { prettyDate } from '../../lib/dates.js';

export function wastageView(ctx, data) {
  const { summary, top, reasons, trend, log, ingredients } = data;
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Wasted today', value: rupees(summary.value), delta: summary.changePct, deltaGood: 'down', meta: `${summary.entries} entries` })}
      ${kpi({ label: 'Normal day', value: rupees(summary.average), meta: '28-day average' })}
      ${kpi({ label: 'Share of sales', value: pct(summary.pctOfSales, { decimals: 2 }), deltaGood: 'down' })}
      ${kpi({ label: '30-day total', value: rupees(trend.reduce((s, t) => s + t.value, 0)) })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Biggest contributors today',
        body: table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'Quantity', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
            { label: 'Reasons', render: (r) => titleCase(r.reasons ?? '') },
          ],
          rows: top,
          empty: 'Nothing recorded today.',
        }),
      })}
      ${card({ title: 'Wastage trend · 30 days', body: sparkline(trend.map((t) => ({ label: t.date, value: t.value }))) })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'By reason · 30 days',
        body: table({
          columns: [
            { label: 'Reason', render: (r) => titleCase(r.reason) },
            { label: 'Entries', numeric: true, render: (r) => r.entries },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
          ],
          rows: reasons,
        }),
      })}
      ${card({
        title: 'Record wastage',
        body: html`
          <form class="form" method="post" action="/wastage">
            <input type="hidden" name="back" value="${ctx.fullPath}">
            <input type="hidden" name="date" value="${ctx.date}">
            <div class="form__row">
              <label class="field"><span>Branch</span>
                <select name="restaurant">
                  ${ctx.restaurants.map((r) => html`<option value="${r.id}" ${raw(r.id === (ctx.restaurantId || 1) ? 'selected' : '')}>${r.name}</option>`)}
                </select>
              </label>
              <label class="field"><span>Item</span>
                <select name="ingredient">
                  ${ingredients.map((i) => html`<option value="${i.id}">${i.name} (${i.unit})</option>`)}
                </select>
              </label>
              <label class="field"><span>Quantity</span><input type="number" name="qty" step="0.1" min="0.1" required></label>
              <label class="field"><span>Reason</span>
                <select name="reason">
                  ${['spoilage', 'overproduction', 'expired', 'prep_waste', 'returned', 'damaged'].map((r) => html`<option value="${r}">${titleCase(r)}</option>`)}
                </select>
              </label>
            </div>
            <button class="btn btn--primary" type="submit">Record wastage</button>
          </form>
        `,
      })}
    </div>

    ${card({
      title: `Wastage log · ${prettyDate(ctx.date)}`,
      body: table({
        columns: [
          { label: 'Item', render: (r) => r.name },
          { label: 'Branch', render: (r) => r.restaurant_name },
          { label: 'Quantity', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
          { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
          { label: 'Reason', render: (r) => titleCase(r.reason) },
          { label: 'Logged by', render: (r) => r.logged_by },
        ],
        rows: log,
        empty: 'Nothing recorded for this day.',
      }),
    })}
  `;
}

export function staffView(ctx, data) {
  const { coverage, attendance, labour, overtime, roster } = data;
  const shifts = ['morning', 'evening'];
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Wage cost today', value: rupees(labour.cost), delta: labour.average ? round(((labour.cost - labour.average) / labour.average) * 100, 1) : null, deltaGood: 'down', meta: 'vs 28-day average' })}
      ${kpi({ label: 'Attendance', value: pct(labour.attendanceRate, { decimals: 0 }), meta: `${labour.absent} absent, ${labour.late} late` })}
      ${kpi({ label: 'Overtime', value: `${labour.overtimeHours} hrs`, deltaGood: 'down' })}
      ${kpi({ label: 'Rostered', value: labour.rostered, meta: 'shifts today' })}
    </div>

    <div class="grid grid--2">
      ${shifts.map((shift) => card({
        title: `${titleCase(shift)} shift`,
        body: table({
          columns: [
            { label: 'Department', render: (r) => titleCase(r.department) },
            { label: 'On shift', numeric: true, render: (r) => `${r.present}/${r.required}` },
            { label: 'Status', render: (r) => (r.shortfall
              ? html`<span class="badge badge--${r.shortfall >= 2 ? 'critical' : 'warning'}">Short by ${r.shortfall}</span>`
              : html`<span class="badge badge--good">Covered</span>`) },
          ],
          rows: coverage.filter((c) => c.shift === shift),
        }),
      }))}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Not checked in',
        body: table({
          columns: [
            { label: 'Name', render: (r) => r.name },
            { label: 'Role', render: (r) => r.role },
            { label: 'Shift', render: (r) => titleCase(r.shift) },
            { label: 'Status', render: (r) => titleCase(r.status) },
          ],
          rows: attendance.filter((a) => a.status === 'absent' || a.status === 'leave'),
          empty: 'Everyone rostered has checked in.',
        }),
      })}
      ${card({
        title: 'Overtime leaders · 14 days',
        body: table({
          columns: [
            { label: 'Name', render: (r) => r.name },
            { label: 'Role', render: (r) => r.role },
            { label: 'Overtime', numeric: true, render: (r) => `${r.overtime_hours} hrs` },
            { label: 'Cost', numeric: true, render: (r) => rupees(r.cost) },
          ],
          rows: overtime,
          empty: 'No overtime recorded.',
        }),
      })}
    </div>

    ${card({
      title: `Attendance · ${prettyDate(ctx.date)}`,
      body: table({
        columns: [
          { label: 'Name', render: (r) => r.name },
          { label: 'Role', render: (r) => r.role },
          { label: 'Department', render: (r) => titleCase(r.department) },
          { label: 'Shift', render: (r) => titleCase(r.shift) },
          { label: 'Status', render: (r) => titleCase(r.status) },
          { label: 'In', render: (r) => (r.check_in ? r.check_in.slice(11, 16) : '—') },
          { label: 'Out', render: (r) => (r.check_out ? r.check_out.slice(11, 16) : '—') },
          { label: 'Hours', numeric: true, render: (r) => r.hours },
          { label: 'Cost', numeric: true, render: (r) => rupees(r.cost) },
        ],
        rows: attendance,
      }),
    })}

    ${card({
      title: `Roster · ${roster.length} people`,
      body: table({
        columns: [
          { label: 'Name', render: (r) => r.name },
          { label: 'Role', render: (r) => r.role },
          { label: 'Department', render: (r) => titleCase(r.department) },
          { label: 'Branch', render: (r) => r.restaurant_name },
          { label: 'Daily wage', numeric: true, render: (r) => rupees(r.daily_wage) },
          { label: 'Phone', render: (r) => r.phone },
        ],
        rows: roster,
      }),
    })}
  `;
}

export function tasksView(ctx, data) {
  const { lists, history } = data;
  return html`
    <div class="grid grid--2">
      ${lists.map((list) => card({
        title: `${list.name} · ${list.pct}%`,
        body: html`
          <span class="progress"><span class="progress__fill" style="width: ${list.pct}%"></span></span>
          <p class="small muted">Owner: ${list.role} · ${list.completed} of ${list.total} done${list.branchCount > 1 ? ` across ${list.items[0]?.branchCount ?? 1} branches` : ''}</p>
          <div class="checklist">
            ${list.items.map((item) => html`
              <div class="checklist__item ${item.done ? 'checklist__item--done' : ''}">
                <form method="post" action="/tasks/toggle">
                  <input type="hidden" name="item" value="${item.id}">
                  <input type="hidden" name="done" value="${item.done ? '0' : '1'}">
                  <input type="hidden" name="restaurant" value="${ctx.restaurantId || 1}">
                  <input type="hidden" name="date" value="${ctx.date}">
                  <input type="hidden" name="back" value="${ctx.fullPath}">
                  <button class="btn btn--quiet" type="submit" aria-label="${item.done ? 'Mark not done' : 'Mark done'}">${item.done ? '☑' : '☐'}</button>
                  <span>${item.label}</span>
                </form>
                ${item.branchCount > 1 ? html`<span class="right small muted">${item.doneCount}/${item.branchCount}</span>` : ''}
              </div>
            `)}
          </div>
        `,
      }))}
    </div>
    ${card({ title: 'Checklist completion · 28 days', body: sparkline(history.map((h) => ({ label: h.date, value: h.pct })), { format: (v) => pct(v, { decimals: 0 }) }) })}
  `;
}

export function expensesView(ctx, data) {
  const { expenses, byCategory, cash, cashHistory, monthTotal, payables } = data;
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Expenses today', value: rupees(expenses.reduce((s, e) => s + e.amount, 0)), meta: `${expenses.length} entries` })}
      ${kpi({ label: 'Month to date', value: rupees(monthTotal), deltaGood: 'down' })}
      ${kpi({ label: 'Cash variance', value: rupees(cash?.variance ?? 0), meta: cash ? `expected ${rupees(cash.expected)}` : 'not reconciled yet', deltaGood: 'flat' })}
      ${kpi({ label: 'Supplier payables', value: rupees(payables.outstanding), meta: `${rupees(payables.overdueTotal)} overdue` })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Cash reconciliation',
        body: cash
          ? html`
            <div class="grid grid--3">
              ${kpi({ label: 'Expected', value: rupees(cash.expected) })}
              ${kpi({ label: 'Counted', value: rupees(cash.actual) })}
              ${kpi({ label: 'Variance', value: rupees(cash.variance), meta: cash.variance === 0 ? 'balanced' : 'needs explanation' })}
            </div>
            ${cash.variance !== 0 ? html`<p class="small">A variance of ${rupees(Math.abs(cash.variance))} means the till and the
              system disagree. Check refunds, unrecorded petty cash and the opening float before writing it off.</p>` : ''}
          `
          : html`<p class="muted small">The day has not been closed yet - reconciliation happens at closing.</p>`,
      })}
      ${card({
        title: 'Cash variance · 28 days',
        body: table({
          columns: [
            { label: 'Date', render: (r) => prettyDate(r.business_date) },
            { label: 'Expected', numeric: true, render: (r) => rupees(r.expected) },
            { label: 'Counted', numeric: true, render: (r) => rupees(r.actual) },
            { label: 'Variance', numeric: true, render: (r) => (r.variance ? html`<span class="delta delta--down">${rupees(r.variance)}</span>` : '—') },
          ],
          rows: cashHistory.slice(0, 10),
        }),
      })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Expenses by category · month to date',
        body: table({
          columns: [
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'Amount', numeric: true, render: (r) => rupees(r.amount) },
          ],
          rows: byCategory,
        }),
      })}
      ${card({
        title: `Expenses · ${prettyDate(ctx.date)}`,
        body: table({
          columns: [
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'Note', render: (r) => r.note ?? '—' },
            { label: 'Mode', render: (r) => titleCase(r.mode) },
            { label: 'Amount', numeric: true, render: (r) => rupees(r.amount) },
          ],
          rows: expenses,
          empty: 'No expenses recorded for this day.',
        }),
      })}
    </div>
  `;
}

export function customersView(ctx, data) {
  const { summary, trends, feedback, open, ratings, filter } = data;
  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Rating today', value: `${summary.rating}★`, meta: `${summary.responses} responses`, delta: summary.ratingTrailing ? round(((summary.rating - summary.ratingTrailing) / summary.ratingTrailing) * 100, 1) : null })}
      ${kpi({ label: '4-week average', value: `${summary.ratingTrailing}★` })}
      ${kpi({ label: 'Complaints', value: summary.complaints, meta: `${summary.openComplaints} still open`, deltaGood: 'down' })}
      ${kpi({ label: 'Refunds', value: rupees(summary.refunds), deltaGood: 'down' })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Complaint themes · this week vs last',
        body: html`
          ${table({
            columns: [
              { label: 'Theme', render: (r) => titleCase(r.topic) },
              { label: 'This week', numeric: true, render: (r) => r.count },
              { label: 'Last week', numeric: true, render: (r) => r.previous },
              { label: 'Change', numeric: true, render: (r) => deltaTag(r.changePct, 'down') },
              { label: 'Share', numeric: true, render: (r) => pct(r.shareOfComplaints, { decimals: 0 }) },
            ],
            rows: trends,
            empty: 'No complaints in the last fortnight.',
          })}
        `,
      })}
      ${card({ title: 'Rating trend · 28 days', body: sparkline(ratings.map((r) => ({ label: r.date, value: r.rating })), { format: (v) => `${round(v, 2)}★` }) })}
    </div>

    ${card({
      title: `Open complaints · ${open.length}`,
      body: table({
        columns: [
          { label: 'When', render: (r) => prettyDate(r.business_date) },
          { label: 'Rating', numeric: true, render: (r) => `${r.rating}★` },
          { label: 'Theme', render: (r) => titleCase(r.topic) },
          { label: 'Comment', wrap: true, render: (r) => r.comment },
          { label: 'Source', render: (r) => titleCase(r.source) },
          { label: '', render: (r) => html`
            <form method="post" action="/customers/${r.id}/resolve">
              <input type="hidden" name="back" value="${ctx.fullPath}">
              <button class="btn" type="submit">Mark resolved</button>
            </form>
          ` },
        ],
        rows: open,
        empty: 'No open complaints.',
      }),
    })}

    ${card({
      title: 'Recent feedback',
      body: html`
        <div class="chiplist">
          <a class="chip" href="${link(ctx, '/customers', { filter: null })}">Everything</a>
          <a class="chip" href="${link(ctx, '/customers', { filter: 'complaints' })}">Complaints only</a>
        </div>
        ${table({
          columns: [
            { label: 'When', render: (r) => prettyDate(r.business_date) },
            { label: 'Branch', render: (r) => r.restaurant_name },
            { label: 'Rating', numeric: true, render: (r) => `${r.rating}★` },
            { label: 'Theme', render: (r) => titleCase(r.topic) },
            { label: 'Comment', wrap: true, render: (r) => r.comment },
            { label: 'Source', render: (r) => titleCase(r.source) },
          ],
          rows: feedback,
          empty: filter === 'complaints' ? 'No complaints in the window.' : 'No feedback yet.',
        })}
      `,
    })}
  `;
}

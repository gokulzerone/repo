// Purchasing: orders, payables, and the supplier intelligence that turns
// purchase history into negotiating position.

import { html, raw } from '../html.js';
import { link } from '../layout.js';
import { card, kpi, table } from '../components.js';
import { rupees, pct, titleCase, qty as fmtQty } from '../../lib/format.js';
import { prettyDate } from '../../lib/dates.js';

const STATUS_TONE = { pending_approval: 'warning', approved: 'info', received: 'good', draft: 'info', cancelled: 'critical' };

export function purchasingView(ctx, data) {
  const { orders, pending, bills, suppliers, movements, comparison, reliability, spend, view } = data;

  const tabs = html`
    <div class="chiplist">
      <a class="chip" href="${link(ctx, '/purchasing', { view: null })}">Purchase orders</a>
      <a class="chip" href="${link(ctx, '/purchasing', { view: 'payables' })}">Payables</a>
      <a class="chip" href="${link(ctx, '/purchasing', { view: 'intelligence' })}">Supplier intelligence</a>
    </div>
  `;

  const ordersCard = card({
    title: 'Purchase orders',
    body: table({
      columns: [
        { label: 'PO', render: (r) => html`<a href="${link(ctx, `/purchasing/${r.id}`)}">#${r.id}</a>` },
        { label: 'Supplier', render: (r) => r.supplier_name },
        { label: 'Branch', render: (r) => r.restaurant_name },
        { label: 'Raised', render: (r) => prettyDate(r.created_at) },
        { label: 'Expected', render: (r) => prettyDate(r.expected_on) },
        { label: 'Lines', numeric: true, render: (r) => r.line_count },
        { label: 'Value', numeric: true, render: (r) => rupees(r.total) },
        { label: 'Status', render: (r) => html`<span class="badge badge--${raw(STATUS_TONE[r.status] ?? 'info')}">${titleCase(r.status)}</span>` },
      ],
      rows: orders,
      empty: 'No purchase orders yet.',
    }),
  });

  const payablesCard = card({
    title: `Outstanding supplier invoices · ${rupees(bills.outstanding)}`,
    body: html`
      ${table({
        columns: [
          { label: 'Supplier', render: (r) => r.supplier_name },
          { label: 'Invoice date', render: (r) => prettyDate(r.invoice_date) },
          { label: 'Due', render: (r) => prettyDate(r.due_date) },
          { label: 'Amount', numeric: true, render: (r) => rupees(r.amount) },
          { label: 'Status', render: (r) => (r.due_date < ctx.date
            ? html`<span class="badge badge--critical">Overdue</span>`
            : html`<span class="badge">Within terms</span>`) },
        ],
        rows: [...bills.overdue, ...bills.dueThisWeek],
        empty: 'Nothing due in the next week.',
      })}
      <p class="small muted">Paying late is the quickest way to lose a good price. ${bills.overdue.length} invoices are
        past due, worth ${rupees(bills.overdueTotal)}.</p>
    `,
  });

  const intelligenceCard = html`
    <div class="grid grid--2">
      ${card({
        title: 'Price movements · 30 days',
        body: table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'Supplier', render: (r) => r.supplier_name },
            { label: 'Was', numeric: true, render: (r) => rupees(r.old_price) },
            { label: 'Now', numeric: true, render: (r) => rupees(r.new_price) },
            { label: 'Change', numeric: true, render: (r) => html`<span class="${r.change_pct > 0 ? 'delta delta--down' : 'delta delta--up'}">${pct(r.change_pct, { sign: true })}</span>` },
          ],
          rows: movements.slice(0, 12),
          empty: 'No supplier has moved a price materially this month.',
        }),
      })}
      ${card({
        title: 'Same item, different supplier',
        body: table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'Cheapest', render: (r) => `${r.cheapest_supplier} · ${rupees(r.best_price)}` },
            { label: 'Dearest', render: (r) => `${r.dearest_supplier} · ${rupees(r.worst_price)}` },
            { label: 'Gap', numeric: true, render: (r) => `${rupees(r.gap)}/${r.unit} (${r.gap_pct}%)` },
          ],
          rows: comparison,
          empty: 'Every item has a single source right now.',
        }),
      })}
    </div>
    <div class="grid grid--2">
      ${card({
        title: 'Delivery reliability · 30 days',
        body: table({
          columns: [
            { label: 'Supplier', render: (r) => r.supplier_name },
            { label: 'Deliveries', numeric: true, render: (r) => r.deliveries },
            { label: 'Late', numeric: true, render: (r) => (r.late ? html`<span class="delta delta--down">${r.late}</span>` : '0') },
            { label: 'Spend', numeric: true, render: (r) => rupees(r.spend) },
          ],
          rows: reliability,
          empty: 'No deliveries recorded in the window.',
        }),
      })}
      ${card({
        title: 'Purchase spend by category · 30 days',
        body: table({
          columns: [
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'Spend', numeric: true, render: (r) => rupees(r.amount) },
          ],
          rows: spend,
        }),
      })}
    </div>
  `;

  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Awaiting approval', value: pending.length, meta: rupees(pending.reduce((s, p) => s + p.total, 0)) })}
      ${kpi({ label: 'Outstanding', value: rupees(bills.outstanding), meta: `${bills.invoices.length} invoices` })}
      ${kpi({ label: 'Overdue', value: rupees(bills.overdueTotal), meta: `${bills.overdue.length} invoices`, deltaGood: 'down' })}
      ${kpi({ label: 'Suppliers', value: suppliers.length, meta: '30-day spend ranked' })}
    </div>

    ${pending.length ? card({
      title: 'Waiting for your approval',
      body: html`
        <div class="stack">
          ${pending.map((po) => html`
            <div class="priority">
              <span class="priority__rank">!</span>
              <span class="priority__title">${po.supplier_name} · ${rupees(po.total)}</span>
              <a class="btn btn--primary priority__cta" href="${link(ctx, `/purchasing/${po.id}`)}">Review</a>
              <span class="priority__why">${po.line_count} lines · expected ${prettyDate(po.expected_on)}${po.note ? ` · ${po.note}` : ''}</span>
            </div>
          `)}
        </div>
      `,
    }) : ''}

    ${tabs}
    ${view === 'payables' ? payablesCard : view === 'intelligence' ? intelligenceCard : ordersCard}

    ${view === 'intelligence' ? '' : card({
      title: 'Suppliers',
      body: table({
        columns: [
          { label: 'Supplier', render: (r) => r.name },
          { label: 'Category', render: (r) => titleCase(r.category) },
          { label: 'Contact', render: (r) => r.contact },
          { label: 'Terms', numeric: true, render: (r) => `${r.payment_terms_days}d` },
          { label: 'Lead time', numeric: true, render: (r) => `${r.lead_time_days}d` },
          { label: '30-day spend', numeric: true, render: (r) => rupees(r.spend_30d) },
          { label: 'Outstanding', numeric: true, render: (r) => rupees(r.outstanding) },
          { label: 'Overdue', numeric: true, render: (r) => (r.overdue ? html`<span class="delta delta--down">${rupees(r.overdue)}</span>` : '—') },
        ],
        rows: suppliers,
      }),
    })}
  `;
}

export function purchaseOrderView(ctx, data) {
  const { po } = data;
  const canApprove = po.status === 'pending_approval' || po.status === 'draft';
  const canReceive = po.status === 'approved';
  return html`
    <div class="grid grid--wide">
      ${card({
        title: `Purchase order #${po.id}`,
        body: html`
          <div class="grid grid--3">
            ${kpi({ label: 'Supplier', value: po.supplier_name, meta: po.contact })}
            ${kpi({ label: 'Value', value: rupees(po.total), meta: `${po.items.length} lines` })}
            ${kpi({ label: 'Status', value: titleCase(po.status), meta: `expected ${prettyDate(po.expected_on)}` })}
          </div>
          ${table({
            columns: [
              { label: 'Item', render: (r) => r.name },
              { label: 'Quantity', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
              { label: 'Unit price', numeric: true, render: (r) => rupees(r.unit_price) },
              { label: 'Amount', numeric: true, render: (r) => rupees(r.amount) },
            ],
            rows: po.items,
            footer: (c) => (c.label === 'Amount' ? rupees(po.total) : (c.label === 'Item' ? 'Total' : '')),
          })}
          ${po.note ? html`<p class="small muted">${po.note}</p>` : ''}
          <div class="row">
            ${canApprove ? html`
              <form method="post" action="/purchasing/${po.id}/approve">
                <input type="hidden" name="back" value="${link(ctx, `/purchasing/${po.id}`)}">
                <button class="btn btn--primary" type="submit">Approve this order</button>
              </form>
            ` : ''}
            ${canReceive ? html`
              <form method="post" action="/purchasing/${po.id}/receive">
                <input type="hidden" name="date" value="${ctx.date}">
                <input type="hidden" name="back" value="${link(ctx, `/purchasing/${po.id}`)}">
                <button class="btn btn--primary" type="submit">Mark received and add to stock</button>
              </form>
            ` : ''}
            <a class="btn btn--quiet" href="${link(ctx, '/purchasing')}">Back to purchasing</a>
          </div>
        `,
      })}
      ${card({
        title: 'Trail',
        body: html`
          <ul class="stack small muted">
            <li>Raised ${prettyDate(po.created_at)} by ${po.created_by}${po.source === 'alert' ? ' from a dashboard alert' : ''}</li>
            <li>Expected ${prettyDate(po.expected_on)} · ${po.payment_terms_days} day payment terms</li>
            ${po.received_on ? html`<li>Received ${prettyDate(po.received_on)}</li>` : ''}
            <li>Branch: ${po.restaurant_name}</li>
          </ul>
        `,
      })}
    </div>
  `;
}

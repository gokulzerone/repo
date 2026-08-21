// Inventory: what we have, what we will need, and what we are about to run
// out of - with the purchase order one click away.

import { html, raw } from '../html.js';
import { link } from '../layout.js';
import { card, kpi, statusPill, table } from '../components.js';
import { rupees, pct, round, titleCase, qty as fmtQty } from '../../lib/format.js';
import { prettyDate } from '../../lib/dates.js';

export function inventoryView(ctx, data) {
  const { overview, variance, movement, filter } = data;
  const items = filter === 'expiring' ? [] : overview.items.filter((i) => {
    if (filter === 'low') return i.qty < i.minStock;
    if (filter === 'risk') return overview.risks.some((r) => r.id === i.id);
    return true;
  });

  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Stock value', value: rupees(overview.totalValue), meta: `${overview.counts.total} tracked items` })}
      ${kpi({ label: 'Below reorder level', value: overview.counts.low + overview.counts.critical, meta: 'need ordering' })}
      ${kpi({ label: 'Out within a day', value: overview.counts.critical, meta: 'even counting stock on order' })}
      ${kpi({ label: 'Expiring soon', value: overview.expiring.length, meta: rupees(overview.expiring.reduce((s, b) => s + b.value, 0)) })}
    </div>

    ${card({
      title: 'Running out next',
      body: table({
        columns: [
          { label: 'Item', render: (r) => html`<a href="${link(ctx, `/inventory/${r.id}/reorder`)}">${r.name}</a>` },
          { label: 'On hand', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
          { label: 'Daily use', numeric: true, render: (r) => fmtQty(r.dailyUsage, r.unit) },
          { label: 'Cover', numeric: true, render: (r) => `${r.daysCover ?? '—'}d` },
          { label: 'On order', numeric: true, render: (r) => (r.onOrder ? fmtQty(r.onOrder, r.unit) : '—') },
          { label: 'Runs out', render: (r) => (r.daysCover !== null && r.daysCover < 1 ? 'today' : prettyDate(r.runsOutOn)) },
          { label: 'Suggested order', numeric: true, render: (r) => fmtQty(r.suggestedOrder, r.unit) },
          { label: '', render: (r) => html`<a class="btn btn--primary" href="${link(ctx, `/inventory/${r.id}/reorder`)}">Create PO</a>` },
        ],
        rows: overview.risks,
        empty: 'Every ingredient has more than three days of cover at current consumption.',
      }),
    })}

    <div class="grid grid--2">
      ${card({
        title: 'Expiring within three days',
        body: table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'Quantity', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
            { label: 'Expires', render: (r) => `${prettyDate(r.expires_on)} (${r.daysLeft}d)` },
          ],
          rows: data.overview.expiring.slice(0, 10),
          empty: 'Nothing is close to its expiry date.',
        }),
      })}
      ${card({
        title: 'Stock value by category',
        body: table({
          columns: [
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'Items', numeric: true, render: (r) => r.items },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
          ],
          rows: overview.byCategory,
        }),
      })}
    </div>

    <div class="grid grid--2">
      ${card({
        title: 'Inventory variance · 14 days',
        body: html`
          ${table({
            columns: [
              { label: 'Item', render: (r) => r.name },
              { label: 'Recipe says', numeric: true, render: (r) => fmtQty(r.theoretical, r.unit) },
              { label: 'Kitchen used', numeric: true, render: (r) => fmtQty(r.counted, r.unit) },
              { label: 'Gap', numeric: true, render: (r) => pct(r.variance_pct, { sign: true }) },
              { label: 'Value', numeric: true, render: (r) => rupees(r.variance_value) },
            ],
            rows: variance.slice(0, 8),
            empty: 'Usage is tracking recipes closely.',
          })}
          <p class="small muted">Consistent overuse is portioning drift, an out-of-date recipe, or stock leaving without being recorded.</p>
        `,
      })}
      ${card({
        title: 'Fastest and slowest moving · 28 days',
        body: html`
          ${table({
            columns: [
              { label: 'Fast moving', render: (r) => r.name },
              { label: 'Used', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
              { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
            ],
            rows: movement.fast,
          })}
          ${table({
            columns: [
              { label: 'Slow moving', render: (r) => r.name },
              { label: 'Used', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
              { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
            ],
            rows: movement.slow,
          })}
        `,
      })}
    </div>

    ${card({
      title: `All stock${filter ? ` · ${titleCase(filter)}` : ''}`,
      body: html`
        <div class="chiplist">
          <a class="chip" href="${link(ctx, '/inventory', { filter: null })}">Everything</a>
          <a class="chip" href="${link(ctx, '/inventory', { filter: 'low' })}">Below reorder level</a>
          <a class="chip" href="${link(ctx, '/inventory', { filter: 'risk' })}">At risk</a>
        </div>
        ${table({
          columns: [
            { label: 'Item', render: (r) => r.name },
            { label: 'Category', render: (r) => titleCase(r.category) },
            { label: 'On hand', numeric: true, render: (r) => fmtQty(r.qty, r.unit) },
            { label: 'Reorder at', numeric: true, render: (r) => fmtQty(r.minStock, r.unit) },
            { label: 'Par', numeric: true, render: (r) => fmtQty(r.maxStock, r.unit) },
            { label: 'Daily use', numeric: true, render: (r) => fmtQty(r.dailyUsage, r.unit) },
            { label: 'Cover', numeric: true, render: (r) => (r.daysCover === null ? '—' : `${r.daysCover}d`) },
            { label: 'Value', numeric: true, render: (r) => rupees(r.value) },
            { label: 'Status', render: (r) => statusPill(r.status) },
          ],
          rows: items,
        })}
      `,
    })}
  `;
}

export function reorderView(ctx, data) {
  const { item, supplier, alternatives, branchId, history } = data;
  return html`
    <div class="grid grid--wide">
      ${card({
        title: `Create purchase order · ${item.name}`,
        body: html`
          <p class="muted">${item.qty} ${item.unit} on hand against ${item.dailyUsage} ${item.unit} of daily use -
            ${item.daysCover === null ? 'no recent consumption' : `${item.daysCover} days of cover`}${item.onOrder ? `, ${item.onOrder} ${item.unit} already on order` : ''}.
            Ordering back up to the ${item.maxStock} ${item.unit} par level.</p>
          <form class="form" method="post" action="/inventory/${item.id}/reorder">
            <input type="hidden" name="back" value="${ctx.fullPath}">
            <input type="hidden" name="date" value="${ctx.date}">
            <div class="form__row">
              <label class="field">
                <span>Branch</span>
                <select name="restaurant">
                  ${ctx.restaurants.map((r) => html`<option value="${r.id}" ${raw(r.id === branchId ? 'selected' : '')}>${r.name}</option>`)}
                </select>
              </label>
              <label class="field">
                <span>Quantity (${item.unit})</span>
                <input type="number" name="qty" step="0.1" min="0.1" value="${item.suggestedOrder || round(item.dailyUsage * 3, 1)}" required>
              </label>
              <label class="field">
                <span>Supplier</span>
                <select name="supplier">
                  ${alternatives.map((s) => html`
                    <option value="${s.supplier_id}" ${raw(s.supplier_id === supplier?.supplier_id ? 'selected' : '')}>
                      ${s.name} · ${rupees(s.price)}/${item.unit}
                    </option>
                  `)}
                </select>
              </label>
              <label class="field">
                <span>Unit price</span>
                <input type="number" name="unitPrice" step="0.01" min="0" value="${supplier?.price ?? item.unitCost}">
              </label>
            </div>
            <label class="field">
              <span>Note for the supplier</span>
              <input type="text" name="note" placeholder="Deliver before the lunch prep">
            </label>
            <div class="row">
              <button class="btn btn--primary" type="submit">Create purchase order</button>
              <a class="btn btn--quiet" href="${link(ctx, '/inventory')}">Cancel</a>
            </div>
          </form>
        `,
      })}
      ${card({
        title: 'Recent purchases',
        body: table({
          columns: [
            { label: 'Date', render: (r) => prettyDate(r.created_at) },
            { label: 'Supplier', render: (r) => r.supplier_name },
            { label: 'Qty', numeric: true, render: (r) => fmtQty(r.qty, item.unit) },
            { label: 'Price', numeric: true, render: (r) => rupees(r.unit_price) },
          ],
          rows: history,
          empty: 'No purchase history for this item yet.',
        }),
      })}
    </div>
  `;
}

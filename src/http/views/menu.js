// Menu performance and recipe costing.

import { html } from '../html.js';
import { link } from '../layout.js';
import { card, kpi, table } from '../components.js';
import { rupees, pct, round, titleCase } from '../../lib/format.js';

const QUADRANTS = [
  { key: 'star', title: '⭐ Stars', hint: 'High sales, high margin - protect these' },
  { key: 'plowhorse', title: '⚠️ Review pricing', hint: 'High sales, thin margin' },
  { key: 'puzzle', title: '💡 Promote', hint: 'Good margin, low sales' },
  { key: 'dog', title: '❌ Consider removing', hint: 'Low sales, low margin' },
];

export function menuView(ctx, data) {
  const { performance, costing, recommendations, categories, view, window } = data;
  const items = performance.items;

  const quadrant = (key) => {
    const q = QUADRANTS.find((entry) => entry.key === key);
    const members = items.filter((i) => i.class === key);
    return html`
      <div class="matrix__cell">
        <h3>${q.title}</h3>
        <p class="small muted">${q.hint}</p>
        <div class="chiplist">
          ${members.slice(0, 10).map((i) => html`<a class="chip" href="${link(ctx, `/menu/${i.id}`)}">${i.name}</a>`)}
          ${!members.length ? html`<span class="small muted">None</span>` : ''}
        </div>
      </div>
    `;
  };

  const matrix = html`
    <div class="matrix">
      <span></span>
      <span class="matrix__head">High profit</span>
      <span class="matrix__head">Low profit</span>
      <span class="matrix__axis matrix__axis--y">High sales</span>
      ${quadrant('star')}
      ${quadrant('plowhorse')}
      <span class="matrix__axis matrix__axis--y">Low sales</span>
      ${quadrant('puzzle')}
      ${quadrant('dog')}
    </div>
  `;

  const costingTable = table({
    columns: [
      { label: 'Dish', render: (r) => html`<a href="${link(ctx, `/menu/${r.id}`)}">${r.name}</a>` },
      { label: 'Category', render: (r) => r.category },
      { label: 'Price', numeric: true, render: (r) => rupees(r.price) },
      { label: 'Portion cost', numeric: true, render: (r) => rupees(r.cost) },
      { label: 'Contribution', numeric: true, render: (r) => rupees(r.contribution) },
      { label: 'Food cost', numeric: true, render: (r) => pct(r.foodCostPct) },
      { label: 'Cost 30d ago', numeric: true, render: (r) => (r.costThen ? rupees(r.costThen) : '—') },
      { label: 'Cost change', numeric: true, render: (r) => (r.costChangePct === null ? '—'
        : html`<span class="${r.costChangePct > 0 ? 'delta delta--down' : 'delta delta--up'}">${pct(r.costChangePct, { sign: true })}</span>`) },
    ],
    rows: costing,
  });

  const performanceTable = table({
    columns: [
      { label: 'Dish', render: (r) => html`<a href="${link(ctx, `/menu/${r.id}`)}">${r.name}</a>` },
      { label: 'Sold', numeric: true, render: (r) => r.qty },
      { label: 'Share', numeric: true, render: (r) => pct(r.share) },
      { label: 'Revenue', numeric: true, render: (r) => rupees(r.revenue) },
      { label: 'Contribution', numeric: true, render: (r) => rupees(r.contribution) },
      { label: 'Per portion', numeric: true, render: (r) => rupees(r.unitContribution) },
      { label: 'Margin', numeric: true, render: (r) => pct(r.marginPct) },
      { label: 'Classification', render: (r) => html`<span class="badge badge--${r.class === 'star' ? 'good' : r.class === 'dog' ? 'critical' : 'warning'}">${r.classLabel}</span>` },
    ],
    rows: items,
  });

  return html`
    <div class="grid grid--kpi">
      ${kpi({ label: 'Portions sold', value: performance.summary?.totalQty ?? 0, meta: `last ${window} days` })}
      ${kpi({ label: 'Menu revenue', value: rupees(performance.summary?.totalRevenue ?? 0) })}
      ${kpi({ label: 'Avg contribution', value: rupees(performance.summary?.avgUnitContribution ?? 0), meta: 'per portion' })}
      ${kpi({ label: 'Removal candidates', value: performance.summary?.counts.dog ?? 0, meta: 'low sales, low margin' })}
    </div>

    <div class="grid grid--wide">
      ${card({ title: `Popularity × profitability · last ${window} days`, body: matrix })}
      ${card({
        title: 'What to do about it',
        body: html`
          <div class="stack">
            ${recommendations.map((r) => html`
              <div class="stack">
                <strong class="small">${r.headline}</strong>
                <span class="small muted">${r.why}</span>
                <span class="small">→ ${r.action}</span>
              </div>
            `)}
            ${!recommendations.length ? html`<p class="muted small">The menu is balanced - nothing needs a decision this week.</p>` : ''}
          </div>
        `,
      })}
    </div>

    <div class="chiplist">
      <a class="chip" href="${link(ctx, '/menu', { view: null })}">Performance</a>
      <a class="chip" href="${link(ctx, '/menu', { view: 'costing' })}">Recipe costing</a>
    </div>

    ${card({
      title: view === 'costing' ? 'Recipe costing at today\'s ingredient prices' : `Menu performance · last ${window} days`,
      body: view === 'costing'
        ? html`${costingTable}<p class="small muted">Portion costs are recalculated from live ingredient prices, so a supplier
            increase shows up here the same day it lands.</p>`
        : performanceTable,
    })}

    ${card({
      title: 'By category',
      body: table({
        columns: [
          { label: 'Category', render: (r) => r.category },
          { label: 'Sold', numeric: true, render: (r) => r.qty },
          { label: 'Revenue', numeric: true, render: (r) => rupees(r.revenue) },
          { label: 'Contribution', numeric: true, render: (r) => rupees(r.contribution) },
          { label: 'Food cost', numeric: true, render: (r) => pct(r.food_cost_pct ?? 0) },
        ],
        rows: categories,
      }),
    })}
  `;
}

export function recipeView(ctx, data) {
  const { recipe, performance } = data;
  return html`
    <div class="grid grid--wide">
      ${card({
        title: `${recipe.name} · recipe and margin`,
        body: html`
          <div class="grid grid--3">
            ${kpi({ label: 'Selling price', value: rupees(recipe.price) })}
            ${kpi({ label: 'Ingredient cost', value: rupees(recipe.cost) })}
            ${kpi({ label: 'Gross contribution', value: rupees(recipe.contribution), meta: `food cost ${pct(recipe.foodCostPct)}` })}
          </div>
          ${table({
            columns: [
              { label: 'Ingredient', render: (r) => r.name },
              { label: 'Quantity', numeric: true, render: (r) => `${round(r.qty, 3)} ${r.unit}` },
              { label: 'Unit cost', numeric: true, render: (r) => rupees(r.unit_cost) },
              { label: 'Cost', numeric: true, render: (r) => rupees(r.cost) },
              { label: 'Share', numeric: true, render: (r) => pct((r.cost / (recipe.cost || 1)) * 100) },
            ],
            rows: recipe.lines,
            footer: (c) => (c.label === 'Cost' ? rupees(recipe.cost) : (c.label === 'Ingredient' ? 'Portion cost' : '')),
          })}
        `,
      })}
      ${card({
        title: 'How it sells',
        body: performance
          ? html`
            <div class="stack">
              <p class="small"><strong>${performance.qty}</strong> portions in the last 28 days, ${pct(performance.share)} of everything sold.</p>
              <p class="small">Revenue ${rupees(performance.revenue)}, contribution ${rupees(performance.contribution)} (${pct(performance.marginPct)} margin).</p>
              <p class="small"><span class="badge badge--${performance.class === 'star' ? 'good' : performance.class === 'dog' ? 'critical' : 'warning'}">${performance.classLabel}</span> ${performance.classHint}.</p>
              <ul class="stack small muted">${performance.actions.map((a) => html`<li>${a}</li>`)}</ul>
            </div>
          `
          : html`<p class="muted small">No sales recorded for this dish in the window.</p>`,
      })}
    </div>
  `;
}

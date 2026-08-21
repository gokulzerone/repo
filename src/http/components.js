// Shared view components: KPI tiles, alert cards, tables and the small
// inline charts. All plain HTML - no client-side framework, no build step.

import { html, raw, cls } from './html.js';
import { rupees, rupeesShort, pct, round, titleCase } from '../lib/format.js';
import { prettyDate } from '../lib/dates.js';

export function kpi({ label, value, meta, delta, deltaGood = 'up', target }) {
  return html`
    <div class="kpi">
      <span class="kpi__label">${label}</span>
      <span class="kpi__value">${value}</span>
      <span class="kpi__meta">
        ${delta !== undefined && delta !== null ? deltaTag(delta, deltaGood) : ''}
        ${meta ? html`<span>${meta}</span>` : ''}
        ${target !== undefined && target !== null ? html`<span class="muted">target ${target}</span>` : ''}
      </span>
    </div>
  `;
}

export function deltaTag(value, good = 'up') {
  const n = Number(value) || 0;
  const direction = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
  const tone = good === 'flat' || direction === 'flat'
    ? 'flat'
    : ((good === 'up' && direction === 'up') || (good === 'down' && direction === 'down') ? 'up' : 'down');
  const arrow = direction === 'up' ? '↑' : direction === 'down' ? '↓' : '→';
  return html`<span class="${cls('delta', `delta--${tone}`)}">${arrow} ${pct(Math.abs(n), { decimals: 1 })}</span>`;
}

export function card({ title, link: href, linkLabel = 'Open', body, id }) {
  return html`
    <section class="card" ${id ? raw(`id="${id}"`) : ''}>
      <div class="card__head">
        <h2 class="card__title">${title}</h2>
        ${href ? html`<a class="card__link" href="${href}">${linkLabel} →</a>` : ''}
      </div>
      ${body}
    </section>
  `;
}

const SEVERITY_LABEL = { critical: 'Needs action', warning: 'Review', good: 'Going well' };

export function alertCard(alert, { ctx, showActions = true } = {}) {
  return html`
    <article class="${cls('alert', `alert--${alert.severity}`)}">
      <div class="alert__head">
        <span class="alert__title">${alert.title}</span>
        <span class="alert__impact">
          <span class="${cls('badge', `badge--${alert.severity}`)}">${SEVERITY_LABEL[alert.severity] ?? alert.severity}</span>
          ${alert.impact ? html` ${rupeesShort(alert.impact)} at stake` : ''}
        </span>
      </div>
      <p class="alert__why">${alert.why}</p>
      ${alert.evidence?.length ? html`
        <div class="alert__evidence">
          ${alert.evidence.map((e) => html`<span>${e.label}: <strong>${e.value}</strong></span>`)}
        </div>
      ` : ''}
      ${showActions && alert.action ? html`
        <div class="alert__actions">
          <a class="btn btn--primary" href="${alert.action.href}">${alert.action.label}</a>
          ${ctx ? html`
            <form method="post" action="/alerts/resolve">
              <input type="hidden" name="key" value="${alert.key}">
              <input type="hidden" name="restaurant" value="${alert.restaurantId ?? ctx.restaurantId ?? 1}">
              <input type="hidden" name="date" value="${ctx.date}">
              <input type="hidden" name="back" value="${ctx.fullPath}">
              <button class="btn btn--quiet" type="submit">Mark handled</button>
            </form>
          ` : ''}
        </div>
      ` : ''}
    </article>
  `;
}

export function table({ columns, rows, empty = 'Nothing to show.', footer }) {
  if (!rows.length) return html`<p class="muted small">${empty}</p>`;
  return html`
    <div class="table-wrap">
      <table>
        <thead>
          <tr>${columns.map((c) => html`<th class="${c.numeric ? 'num' : ''}">${c.label}</th>`)}</tr>
        </thead>
        <tbody>
          ${rows.map((row) => html`
            <tr>
              ${columns.map((c) => html`<td class="${cls(c.numeric ? 'num' : '', c.wrap ? 'wrap' : '')}">${c.render(row)}</td>`)}
            </tr>
          `)}
        </tbody>
        ${footer ? html`<tfoot><tr>${columns.map((c) => html`<td class="${c.numeric ? 'num' : ''}">${footer(c)}</td>`)}</tr></tfoot>` : ''}
      </table>
    </div>
  `;
}

export function barList(items, { format = (v) => rupees(v) } = {}) {
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return html`
    <div class="bars">
      ${items.map((item) => html`
        <div class="bar">
          <span>${item.label}</span>
          <span class="bar__track"><span class="bar__fill" style="width: ${round((Math.abs(item.value) / max) * 100, 1)}%"></span></span>
          <span class="bar__value">${format(item.value)}</span>
        </div>
      `)}
    </div>
  `;
}

/** Inline SVG sparkline - no chart library, no runtime cost. */
export function sparkline(points, { height = 56, target = null, format = rupeesShort } = {}) {
  if (points.length < 2) return html`<p class="muted small">Not enough history yet.</p>`;
  const values = points.map((p) => p.value);
  const min = Math.min(...values, target ?? Infinity);
  const max = Math.max(...values, target ?? -Infinity);
  const span = max - min || 1;
  const width = 100;
  const x = (i) => (i / (points.length - 1)) * width;
  const y = (v) => height - 4 - ((v - min) / span) * (height - 12);
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${round(x(i), 2)},${round(y(p.value), 2)}`).join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  const last = points[points.length - 1];
  return html`
    <div>
      <svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img"
           aria-label="Trend from ${prettyDate(points[0].label)} to ${prettyDate(last.label)}">
        <path class="spark__area" d="${area}"></path>
        ${target !== null ? html`<line class="spark__target" x1="0" y1="${round(y(target), 2)}" x2="${width}" y2="${round(y(target), 2)}"></line>` : ''}
        <path class="spark__line" d="${line}" vector-effect="non-scaling-stroke"></path>
      </svg>
      <div class="row small muted">
        <span>${prettyDate(points[0].label)}</span>
        <span class="right">${prettyDate(last.label)} · ${format(last.value)}</span>
      </div>
    </div>
  `;
}

export function hourChart(rows) {
  if (!rows.length) return html`<p class="muted small">No orders yet today.</p>`;
  const max = Math.max(...rows.map((r) => r.net), 1);
  return html`
    <div>
      <div class="hours">
        ${rows.map((r) => html`<span class="hours__bar" style="height: ${round((r.net / max) * 100, 1)}%"
          title="${r.hour}:00 · ${rupees(r.net)} · ${r.orders} orders"></span>`)}
      </div>
      <div class="hours__labels">
        ${rows.map((r) => html`<span>${r.hour % 3 === 0 ? String(r.hour) : ''}</span>`)}
      </div>
    </div>
  `;
}

export function healthDial(health) {
  const circumference = 2 * Math.PI * 46;
  const filled = (health.score / 100) * circumference;
  const colour = health.band === 'good' ? 'var(--good)' : health.band === 'watch' ? 'var(--warning)' : 'var(--critical)';
  return html`
    <div class="health">
      <div class="health__dial">
        <svg viewBox="0 0 108 108" width="108" height="108" role="img" aria-label="Restaurant health ${health.score} out of 100">
          <circle cx="54" cy="54" r="46" fill="none" stroke="var(--surface-2)" stroke-width="10"></circle>
          <circle cx="54" cy="54" r="46" fill="none" stroke="${raw(colour)}" stroke-width="10" stroke-linecap="round"
                  stroke-dasharray="${round(filled, 1)} ${round(circumference, 1)}" transform="rotate(-90 54 54)"></circle>
        </svg>
        <span class="health__score">${health.score}</span>
      </div>
      <div class="health__list">
        ${health.components.map((c) => html`
          <div class="health__row">
            <span>${c.label}</span>
            <span class="muted small">${c.detail}</span>
            <span class="health__bar">
              <span class="${cls('health__fill', [c.score < 60, 'health__fill--poor'], [c.score >= 60 && c.score < 80, 'health__fill--watch'])}"
                    style="width: ${round(c.score, 0)}%"></span>
            </span>
          </div>
        `)}
      </div>
    </div>
  `;
}

export function priorityList(priorities, { emptyMessage = 'Nothing needs your attention right now.' } = {}) {
  if (!priorities.length) return html`<p class="muted small">${emptyMessage}</p>`;
  return html`
    <div class="priorities">
      ${priorities.map((p) => html`
        <div class="priority">
          <span class="priority__rank">${p.rank ?? '•'}</span>
          <span class="priority__title">${p.headline}</span>
          ${p.href ? html`<a class="btn priority__cta" href="${p.href}">${p.actionLabel ?? 'Open'}</a>` : html`<span></span>`}
          <span class="priority__why">${p.why}</span>
        </div>
      `)}
    </div>
  `;
}

export function statusPill(status) {
  return html`<span class="${cls('status', `status--${status}`)}">${titleCase(status)}</span>`;
}

export function moneyCell(value) {
  return html`${rupees(value)}`;
}

// Page shell: navigation, branch and date scope, and the shared header.

import { html, raw, cls } from './html.js';
import { prettyDate, weekday } from '../lib/dates.js';

const NAV = [
  ['/', 'Today'],
  ['/sales', 'Sales'],
  ['/channels', 'Channels'],
  ['/inventory', 'Inventory'],
  ['/purchasing', 'Purchasing'],
  ['/menu', 'Menu'],
  ['/wastage', 'Wastage'],
  ['/staff', 'Staff'],
  ['/expenses', 'Expenses & cash'],
  ['/customers', 'Customers'],
  ['/tasks', 'Tasks'],
  ['/reports', 'Reports'],
  ['/assistant', 'Ask'],
];

/** Keeps the branch and date scope attached to every link on the page. */
export function link(ctx, path, extra = {}) {
  const url = new URL(path, 'http://local');
  if (ctx.restaurantId) url.searchParams.set('restaurant', String(ctx.restaurantId));
  if (ctx.dateOverride) url.searchParams.set('date', ctx.date);
  for (const [key, value] of Object.entries(extra)) {
    if (value === null || value === undefined) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  return `${url.pathname}${url.search}`;
}

function greeting(hour) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function layout(ctx, { title, heading, subheading, body, actions = null }) {
  const branchOptions = ctx.restaurants.map((r) => html`
    <option value="${r.id}" ${raw(Number(ctx.restaurantId) === r.id ? 'selected' : '')}>${r.name}</option>
  `);

  return html`
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${title} · Restaurant Command Center</title>
      <link rel="stylesheet" href="/app.css">
      <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><text y='26' font-size='26'>🍽️</text></svg>">
    </head>
    <body>
      <a class="skip" href="#main">Skip to content</a>
      <header class="topbar">
        <div class="topbar__brand">
          <span class="topbar__mark">◍</span>
          <div>
            <strong>Command Center</strong>
            <span class="topbar__sub">${ctx.scopeName}</span>
          </div>
        </div>
        <form class="topbar__scope" method="get" action="${raw(ctx.path)}">
          <label class="field">
            <span>Branch</span>
            <select name="restaurant" onchange="this.form.submit()">
              <option value="0" ${raw(!Number(ctx.restaurantId) ? 'selected' : '')}>All branches</option>
              ${branchOptions}
            </select>
          </label>
          <label class="field">
            <span>Business date</span>
            <input type="date" name="date" value="${ctx.date}" max="${ctx.latestDate}" onchange="this.form.submit()">
          </label>
          ${raw(ctx.extraScopeInputs ?? '')}
          <noscript><button type="submit">Apply</button></noscript>
        </form>
      </header>

      <nav class="nav" aria-label="Sections">
        ${NAV.map(([href, label]) => html`
          <a class="${cls('nav__item', [ctx.path === href, 'nav__item--active'])}" href="${link(ctx, href)}">${label}</a>
        `)}
      </nav>

      <main id="main" class="page">
        <div class="page__head">
          <div>
            <p class="page__eyebrow">${greeting(ctx.hour)} · ${weekday(ctx.date)} ${prettyDate(ctx.date, true)}${ctx.isToday ? html` · as of ${raw(String(ctx.hour).padStart(2, '0'))}:00` : ''}</p>
            <h1>${heading}</h1>
            ${subheading ? html`<p class="page__sub">${subheading}</p>` : ''}
          </div>
          ${actions ? html`<div class="page__actions">${actions}</div>` : ''}
        </div>
        ${ctx.flash ? html`<p class="flash">${ctx.flash}</p>` : ''}
        ${body}
      </main>

      <footer class="footer">
        <span>Restaurant Operations Command Center</span>
        <span>Detect → Explain → Recommend → Act → Verify</span>
      </footer>
    </body>
    </html>
  `;
}

// The AI restaurant manager: ask in plain English, get an answer built from
// the restaurant's own numbers.

import { html } from '../html.js';
import { link } from '../layout.js';
import { card } from '../components.js';

export function assistantView(ctx, data) {
  const { answer, suggested, usage } = data;
  return html`
    ${card({
      title: 'Ask about the business',
      body: html`
        <form class="ask" method="get" action="/assistant">
          <input type="hidden" name="restaurant" value="${ctx.restaurantId}">
          <input type="hidden" name="date" value="${ctx.date}">
          <input type="text" name="q" value="${answer?.question ?? ''}" placeholder="How are we doing today?" aria-label="Ask a question" autofocus>
          <button class="btn btn--primary" type="submit">Ask</button>
        </form>
        <div class="chiplist">
          ${suggested.map((q) => html`<a class="chip" href="${link(ctx, '/assistant', { q })}">${q}</a>`)}
        </div>
      `,
    })}

    ${answer ? card({
      title: `Answer · ${answer.intent}`,
      body: html`
        <div class="answer">
          <p class="answer__headline">${answer.headline}</p>
          ${answer.paragraphs.map((p) => html`<p>${p}</p>`)}
          ${answer.bullets?.length ? html`<ul>${answer.bullets.map((b) => html`<li>${b}</li>`)}</ul>` : ''}
          ${answer.links?.length ? html`
            <div class="row">
              ${answer.links.filter((l) => l.href).map((l) => html`<a class="btn" href="${l.href}">${l.label}</a>`)}
            </div>
          ` : ''}
          ${answer.followUps?.length ? html`
            <div class="chiplist">
              ${answer.followUps.map((q) => html`<a class="chip" href="${link(ctx, '/assistant', { q })}">${q}</a>`)}
            </div>
          ` : ''}
        </div>
      `,
    }) : ''}

    ${card({
      title: 'How this works',
      body: html`
        <p class="small muted">Every sentence above is composed from the same queries the dashboard runs - sales, stock,
          recipes, wastage, staffing, suppliers and customer feedback for the selected branch and business date. Nothing
          is estimated or generated from outside the restaurant's own data. The same facts are available as JSON at
          <span class="mono">/api/assistant/context</span>, which is the hand-off point for a hosted model that can do
          the phrasing while the numbers stay traceable.</p>
        ${usage?.byIntent?.length ? html`<p class="small muted">Most asked about so far:
          ${usage.byIntent.slice(0, 4).map((i) => i.intent).join(', ')}.</p>` : ''}
      `,
    })}
  `;
}

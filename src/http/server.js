// HTTP layer. Server-rendered pages plus a JSON API over the same domain
// functions, so anything the screens show can also be pulled by another system.

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRouter } from './router.js';
import { layout } from './layout.js';
import { registerRoutes } from './routes.js';
import { listRestaurants, currentBusinessDate, asOfHour } from '../domain/metrics.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, '..', '..', 'public');

const MIME = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) { req.destroy(); reject(new Error('Request body too large')); }
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(data))));
    req.on('error', reject);
  });
}

function buildContext(db, url, pathname) {
  const restaurants = listRestaurants(db);
  const latestDate = currentBusinessDate(db);
  const requested = url.searchParams.get('date');
  const date = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= latestDate ? requested : latestDate;
  const restaurantId = Number(url.searchParams.get('restaurant')) || 0;
  const branch = restaurants.find((r) => r.id === restaurantId);
  const isToday = date === latestDate;
  return {
    db,
    date,
    latestDate,
    dateOverride: date !== latestDate,
    isToday,
    hour: isToday ? asOfHour(db, date, restaurantId) : 23,
    restaurantId,
    restaurants,
    branch,
    scopeName: branch ? `${branch.name} · ${branch.region}` : 'All branches',
    path: pathname,
    fullPath: `${pathname}${url.search}`,
    query: Object.fromEntries(url.searchParams),
    flash: url.searchParams.get('msg'),
  };
}

export function createApp(db) {
  const router = createRouter();
  registerRoutes(router, { layout });

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
      const pathname = normalize(decodeURIComponent(url.pathname));

      if (req.method === 'GET' && pathname !== '/' && !pathname.startsWith('/api')) {
        const filePath = join(publicDir, pathname);
        if (filePath.startsWith(publicDir) && existsSync(filePath) && extname(filePath)) {
          res.writeHead(200, { 'content-type': MIME[extname(filePath)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=300' });
          res.end(readFileSync(filePath));
          return;
        }
      }

      const match = router.match(req.method, pathname);
      if (!match) {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(String(notFound(buildContext(db, url, pathname))));
        return;
      }

      const ctx = buildContext(db, url, pathname);
      const body = req.method === 'POST' ? await parseBody(req) : {};
      const result = await match.handler({ ctx, db, params: match.params, body, url, req });

      if (result?.redirect) {
        res.writeHead(303, { location: result.redirect });
        res.end();
        return;
      }
      if (result?.json !== undefined) {
        res.writeHead(result.status ?? 200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result.json, null, 2));
        return;
      }
      res.writeHead(result?.status ?? 200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(String(result.html));
    } catch (error) {
      const message = error?.message ?? 'Something went wrong';
      const isClientError = /must|needs|Unknown|already|not found|Pick a branch/i.test(message);
      res.writeHead(isClientError ? 400 : 500, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css">
        <main class="page"><h1>${isClientError ? 'That did not work' : 'Server error'}</h1>
        <p class="muted">${escapeText(message)}</p>
        <p><a class="btn" href="/">Back to the dashboard</a></p></main>`);
      if (!isClientError) console.error(error);
    }
  });
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function notFound(ctx) {
  return layout(ctx, {
    title: 'Not found',
    heading: 'That page does not exist',
    subheading: 'Check the navigation above, or head back to today\'s dashboard.',
    body: '',
  });
}

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/http/server.js';
import { freshDatabase, TODAY } from './helpers.js';
import { buildAlerts } from '../src/domain/alerts.js';
import { stockStatus } from '../src/domain/inventory.js';
import { pendingApprovals } from '../src/domain/purchasing.js';

const db = freshDatabase();
const server = createApp(db);
let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const get = (path) => fetch(`${base}${path}`, { redirect: 'manual' });
const post = (path, fields) => fetch(`${base}${path}`, {
  method: 'POST',
  redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});

const PAGES = ['/', '/alerts', '/sales', '/channels', '/inventory', '/purchasing', '/menu', '/wastage',
  '/staff', '/tasks', '/expenses', '/customers', '/reports', '/assistant'];

test('every page renders', async () => {
  for (const path of PAGES) {
    const response = await get(`${path}?restaurant=1`);
    assert.equal(response.status, 200, `${path} should render`);
    const body = await response.text();
    assert.ok(body.startsWith('\n    <!doctype html>') || body.includes('<!doctype html>'), `${path} should be a page`);
    assert.ok(body.includes('Command Center'));
    assert.ok(!body.includes('undefined'), `${path} should not leak undefined into the page`);
    assert.ok(!body.includes('NaN'), `${path} should not leak NaN into the page`);
  }
});

test('the group view renders as well as a single branch', async () => {
  for (const path of PAGES) {
    const response = await get(path);
    assert.equal(response.status, 200, `${path} should render for all branches`);
  }
});

test('report and detail sub-views render', async () => {
  const paths = ['/reports?view=weekly', '/reports?view=monthly', '/reports?view=branches', '/reports?view=product',
    '/purchasing?view=payables', '/purchasing?view=intelligence', '/menu?view=costing', '/menu/1',
    '/inventory?filter=low', '/customers?filter=complaints', '/inventory/1/reorder?restaurant=1'];
  for (const path of paths) {
    const response = await get(path);
    assert.equal(response.status, 200, `${path} should render`);
  }
});

test('unknown pages return 404 and unknown records do not crash', async () => {
  assert.equal((await get('/nope')).status, 404);
  assert.equal((await get('/menu/9999')).status, 404);
  assert.equal((await get('/purchasing/9999')).status, 404);
});

test('the JSON API mirrors the screens', async () => {
  const health = await (await get('/api/health')).json();
  assert.equal(health.status, 'ok');
  assert.equal(health.businessDate, TODAY);

  const dashboard = await (await get('/api/dashboard?restaurant=1')).json();
  assert.equal(dashboard.date, TODAY);
  assert.ok(dashboard.summary.net > 0);
  assert.ok(dashboard.alerts.counts.critical >= 0);
  assert.ok(Array.isArray(dashboard.priorities));

  const answer = await (await get('/api/assistant?q=why+has+food+cost+increased&restaurant=1')).json();
  assert.equal(answer.intent, 'foodcost');
  assert.ok(answer.paragraphs.length > 0);

  const pack = await (await get('/api/assistant/context?restaurant=1')).json();
  assert.equal(pack.businessDate, TODAY);
  assert.ok(pack.alerts.length > 0);
});

test('the reorder form raises a purchase order and redirects to it', async () => {
  const milk = stockStatus(db, { date: TODAY, restaurantId: 1 }).find((i) => i.name === 'Milk');
  const response = await post(`/inventory/${milk.id}/reorder`, {
    restaurant: '1', qty: '100', date: TODAY, note: 'test order',
  });
  assert.equal(response.status, 303);
  const location = response.headers.get('location');
  assert.match(location, /^\/purchasing\/\d+\?/);

  const poPage = await get(location);
  assert.equal(poPage.status, 200);
  const body = await poPage.text();
  assert.ok(body.includes('Approve this order'));
  assert.ok(stockStatus(db, { date: TODAY, restaurantId: 1 }).find((i) => i.id === milk.id).onOrder >= 100);
});

test('approving a purchase order changes its state', async () => {
  const pending = pendingApprovals(db, { restaurantId: 1 })[0];
  const response = await post(`/purchasing/${pending.id}/approve`, { back: `/purchasing/${pending.id}` });
  assert.equal(response.status, 303);
  const body = await (await get(`/purchasing/${pending.id}`)).text();
  assert.ok(body.includes('Mark received and add to stock'));
});

test('resolving an alert takes it off the dashboard', async () => {
  const target = buildAlerts(db, { date: TODAY, restaurantId: 1 }).all.find((a) => a.severity === 'critical');
  const response = await post('/alerts/resolve', { key: target.key, restaurant: '1', date: TODAY, back: '/' });
  assert.equal(response.status, 303);
  assert.match(response.headers.get('location'), /^\/\?msg=/);
  const remaining = buildAlerts(db, { date: TODAY, restaurantId: 1 }).all;
  assert.ok(!remaining.some((a) => a.key === target.key));
});

test('checklist items can be ticked from the page', async () => {
  const body = await (await get('/tasks?restaurant=1')).text();
  const match = body.match(/name="item" value="(\d+)"[\s\S]*?name="done" value="(\d)"/);
  assert.ok(match, 'the checklist should render toggle forms');
  const response = await post('/tasks/toggle', {
    item: match[1], done: match[2], restaurant: '1', date: TODAY, back: '/tasks',
  });
  assert.equal(response.status, 303);
});

test('bad input is reported as a client error, not a crash', async () => {
  const response = await post('/inventory/1/reorder', { restaurant: '1', qty: '0', date: TODAY });
  assert.equal(response.status, 400);
  const body = await response.text();
  assert.ok(body.includes('greater than zero'));
});

test('static assets are served', async () => {
  const response = await get('/app.css');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/css/);
});

test('scope selections survive navigation', async () => {
  const body = await (await get('/inventory?restaurant=2')).text();
  assert.ok(body.includes('href="/sales?restaurant=2"'), 'links should carry the branch scope');
  assert.ok(body.includes('Koramangala'));
});

test('a past business date can be reviewed', async () => {
  const response = await get('/?restaurant=1&date=2026-08-14');
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(body.includes('14 Aug 2026'));
  assert.ok(body.includes('How the day went'));
});

test('query values cannot inject markup', async () => {
  const response = await get('/assistant?q=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E');
  const body = await response.text();
  assert.ok(!body.includes('<img src=x'), 'user input must be escaped');
  assert.ok(body.includes('&lt;img'));
});

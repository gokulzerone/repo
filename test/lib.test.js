import test from 'node:test';
import assert from 'node:assert/strict';

import { rupees, rupeesShort, pct, change, round, qty, titleCase } from '../src/lib/format.js';
import { addDays, daysBetween, weekday, iso, prettyDate, weekStart, monthStart, dateRange, toDate } from '../src/lib/dates.js';
import { escapeHtml, html, raw, cls } from '../src/http/html.js';

test('rupees uses Indian digit grouping', () => {
  assert.equal(rupees(284500), '₹2,84,500');
  assert.equal(rupees(999), '₹999');
  assert.equal(rupees(1000), '₹1,000');
  assert.equal(rupees(12345678), '₹1,23,45,678');
  assert.equal(rupees(-2350), '-₹2,350');
  assert.equal(rupees(1234.5, { decimals: 2 }), '₹1,234.50');
});

test('rupeesShort reads the way restaurant heads talk', () => {
  assert.equal(rupeesShort(284500), '₹2.85L');
  assert.equal(rupeesShort(12000000), '₹1.20Cr');
  assert.equal(rupeesShort(4200), '₹4.2K');
  assert.equal(rupeesShort(420), '₹420');
});

test('percentage helpers', () => {
  assert.equal(pct(31.25), '31.3%');
  assert.equal(pct(8, { sign: true }), '+8.0%');
  assert.equal(round(change(100, 108), 1), 8);
  assert.equal(change(0, 5), 100, 'no divide-by-zero on a fresh series');
  assert.equal(change(0, 0), 0);
});

test('quantity and title formatting', () => {
  assert.equal(qty(18, 'kg'), '18 kg');
  assert.equal(qty(2.5, 'l'), '2.5 l');
  assert.equal(titleCase('prep_waste'), 'Prep Waste');
});

test('business date arithmetic', () => {
  assert.equal(addDays('2026-08-21', 1), '2026-08-22');
  assert.equal(addDays('2026-08-01', -1), '2026-07-31');
  assert.equal(daysBetween('2026-08-01', '2026-08-21'), 20);
  assert.equal(weekday('2026-08-21'), 'Friday');
  assert.equal(weekStart('2026-08-21'), '2026-08-17');
  assert.equal(monthStart('2026-08-21'), '2026-08-01');
  assert.equal(prettyDate('2026-08-21', true), '21 Aug 2026');
  assert.equal(dateRange('2026-08-19', '2026-08-21').length, 3);
});

test('dates accept full timestamps as well as business dates', () => {
  assert.equal(iso(toDate('2026-08-21T08:40:00')), '2026-08-21');
  assert.equal(prettyDate('2026-08-21T08:40:00'), '21 Aug');
});

test('html escapes interpolated values but not composed fragments', () => {
  assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
  const nasty = '"><img onerror=alert(1)>';
  assert.ok(!String(html`<p>${nasty}</p>`).includes('<img'));
  assert.equal(String(html`<p>${raw('<b>ok</b>')}</p>`), '<p><b>ok</b></p>');
  assert.equal(String(html`${['a', 'b']}`), 'ab');
  assert.equal(String(html`${null}${undefined}${false}`), '');
});

test('cls builds conditional class lists', () => {
  assert.equal(cls('a', [true, 'b'], [false, 'c']), 'a b');
});

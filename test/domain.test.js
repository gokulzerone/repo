import test from 'node:test';
import assert from 'node:assert/strict';

import { testDatabase, freshDatabase, TODAY, scope } from './helpers.js';
import { get, all } from '../src/db/index.js';
import { salesSummary, healthScore, comparisons, salesByChannel, currentBusinessDate, getTargets } from '../src/domain/metrics.js';
import { stockStatus, stockoutRisks, inventoryOverview, dailyUsage } from '../src/domain/inventory.js';
import { createPurchaseOrder, approvePurchaseOrder, receivePurchaseOrder, payables, priceMovements, pendingApprovals } from '../src/domain/purchasing.js';
import { recipeCost, menuPerformance, menuCosting } from '../src/domain/menu.js';
import { wastageSummary, recordWastage } from '../src/domain/wastage.js';
import { shiftCoverage } from '../src/domain/staff.js';
import { checklistStatus, toggleChecklistItem } from '../src/domain/tasks.js';
import { buildAlerts, todaysPriorities, resolveAlert, resolutionStats } from '../src/domain/alerts.js';
import { answerQuestion, detectIntent, buildContextPack } from '../src/domain/assistant.js';
import { endOfDayReport, weeklyReport, monthlyReport, productKpis } from '../src/domain/reports.js';

test('the seed produces a trading day for every branch', () => {
  const db = testDatabase();
  assert.equal(currentBusinessDate(db), TODAY);
  const branches = all(db, 'SELECT id FROM restaurants');
  assert.equal(branches.length, 3);
  for (const branch of branches) {
    const summary = salesSummary(db, { date: TODAY, restaurantId: branch.id });
    assert.ok(summary.orders > 50, `branch ${branch.id} should have traded`);
    assert.ok(summary.net > 0);
  }
});

test('net sales reconcile with gross, discounts and refunds', () => {
  const db = testDatabase();
  const s = salesSummary(db, scope);
  const raw = get(db, `
    SELECT SUM(gross) AS gross, SUM(discount) AS discount, SUM(refund) AS refund
    FROM orders WHERE business_date = ? AND restaurant_id = 1 AND status != 'cancelled'
  `, TODAY);
  assert.ok(Math.abs(s.net - (raw.gross - raw.discount - raw.refund)) < 1);
  assert.ok(Math.abs(s.aov - s.net / s.orders) < 0.5);
  assert.ok(Math.abs(s.foodCostPct - (s.cogs / s.net) * 100) < 0.1);
});

test('cancelled orders are excluded from sales but still counted', () => {
  const db = testDatabase();
  const s = salesSummary(db, scope);
  const cancelled = get(db, `
    SELECT COUNT(*) AS n FROM orders WHERE business_date = ? AND restaurant_id = 1 AND status = 'cancelled'
  `, TODAY).n;
  assert.equal(s.cancelled, cancelled);
});

test('comparisons line up like-for-like against the same weekday', () => {
  const db = testDatabase();
  const c = comparisons(db, { ...scope, untilHour: 23 });
  assert.equal(c.weekdayAvg.weekday, 'Friday');
  assert.ok(c.weekdayAvg.weeks >= 1);
  assert.equal(typeof c.lastWeek.netChange, 'number');
});

test('health score stays inside 0-100 and explains itself', () => {
  const db = testDatabase();
  const health = healthScore(db, scope);
  assert.ok(health.score >= 0 && health.score <= 100);
  assert.equal(health.components.length, 8);
  for (const component of health.components) {
    assert.ok(component.score >= 0 && component.score <= 100);
    assert.ok(component.detail.length > 0, `${component.key} should explain itself`);
  }
  // Components are ordered worst-first so the dashboard leads with the problem.
  const scores = health.components.map((c) => c.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => a - b));
});

test('stock cover is derived from real consumption, not guesswork', () => {
  const db = testDatabase();
  const usage = dailyUsage(db, { date: TODAY, restaurantId: 1 });
  const chicken = stockStatus(db, scope).find((i) => i.name === 'Chicken');
  assert.ok(chicken.dailyUsage > 0);
  assert.ok(Math.abs(chicken.dailyUsage - usage.get(chicken.id).daily_qty) < 0.02);
  assert.ok(Math.abs(chicken.daysCover - chicken.qty / chicken.dailyUsage) < 0.11);
});

test('items with no cover are flagged before they run out', () => {
  const db = testDatabase();
  const risks = stockoutRisks(db, { ...scope, withinDays: 2 });
  assert.ok(risks.length > 0);
  assert.ok(risks.some((r) => r.name === 'Milk'), 'the seeded milk shortage should surface');
  for (let i = 1; i < risks.length; i += 1) {
    assert.ok(risks[i - 1].coverWithOrder <= risks[i].coverWithOrder, 'tightest cover first');
  }
});

test('suggested order tops up to par net of what is already on the way', () => {
  const db = testDatabase();
  const item = stockStatus(db, scope).find((i) => i.onOrder > 0);
  if (!item) return;
  assert.ok(Math.abs(item.suggestedOrder - Math.max(0, item.maxStock - item.qty - item.onOrder)) < 0.11);
  assert.ok(item.coverWithOrder >= item.daysCover);
});

test('recipe cost is the sum of its ingredients at current prices', () => {
  const db = testDatabase();
  const biryani = recipeCost(db, get(db, "SELECT id FROM menu_items WHERE name = 'Chicken Biryani'").id);
  const sum = biryani.lines.reduce((total, line) => total + line.qty * line.unit_cost, 0);
  assert.ok(Math.abs(biryani.cost - sum) < 0.5);
  assert.equal(biryani.contribution, Math.round((biryani.price - biryani.cost) * 100) / 100);
  assert.ok(biryani.foodCostPct > 20 && biryani.foodCostPct < 50);
});

test('recipe costs move when ingredient prices move', () => {
  const db = testDatabase();
  const costing = menuCosting(db, { date: TODAY, days: 30 });
  const chickenDish = costing.find((c) => c.name === 'Chicken Biryani');
  assert.ok(chickenDish.costThen !== null);
  assert.ok(chickenDish.costChangePct > 0, 'chicken has been getting dearer, so the biryani costs more');
});

test('menu engineering classifies on popularity and profitability', () => {
  const db = testDatabase();
  const { items, summary } = menuPerformance(db, { from: '2026-07-25', to: TODAY, restaurantId: 1 });
  assert.ok(items.length > 15);
  const total = Object.values(summary.counts).reduce((a, b) => a + b, 0);
  assert.equal(total, items.length);
  for (const item of items) {
    const expected = item.popular
      ? (item.profitable ? 'star' : 'plowhorse')
      : (item.profitable ? 'puzzle' : 'dog');
    assert.equal(item.class, expected);
    assert.ok(item.actions.length > 0, 'every classification carries an action');
  }
  assert.ok(items.find((i) => i.name === 'Chicken Biryani').class === 'star');
});

test('wastage is measured against the restaurant\'s own normal', () => {
  const db = testDatabase();
  const waste = wastageSummary(db, scope);
  assert.ok(waste.average > 0);
  assert.ok(waste.value > waste.average, 'the seeded day has a wastage spike');
  assert.ok(waste.changePct > 25);
});

test('recording wastage reduces stock and values it at cost', () => {
  const db = freshDatabase();
  const before = stockStatus(db, scope).find((i) => i.name === 'Potato');
  const result = recordWastage(db, {
    restaurantId: 1, date: TODAY, ingredientId: before.id, qty: 2, reason: 'spoilage',
  });
  const after = stockStatus(db, scope).find((i) => i.name === 'Potato');
  assert.equal(result.value, Math.round(2 * before.unitCost * 100) / 100);
  assert.ok(Math.abs((before.qty - 2) - after.qty) < 0.01);
});

test('shift coverage counts who actually turned up', () => {
  const db = testDatabase();
  const coverage = shiftCoverage(db, scope);
  const eveningKitchen = coverage.find((c) => c.shift === 'evening' && c.department === 'kitchen');
  assert.equal(eveningKitchen.shortfall, Math.max(0, eveningKitchen.required - eveningKitchen.present));
  assert.ok(eveningKitchen.shortfall >= 1, 'the seeded no-shows leave the evening kitchen short');
});

test('checklist completion is a real percentage of the branch\'s items', () => {
  const db = freshDatabase();
  const [closing, opening] = checklistStatus(db, scope).sort((a, b) => a.phase.localeCompare(b.phase));
  assert.equal(opening.phase, 'opening');
  assert.equal(opening.pct, Math.round((opening.completed / opening.total) * 100));
  const target = opening.outstanding[0];
  if (target) {
    toggleChecklistItem(db, { restaurantId: 1, date: TODAY, itemId: target.id, done: true });
    const after = checklistStatus(db, scope).find((l) => l.phase === 'opening');
    assert.equal(after.completed, opening.completed + 1);
  }
  assert.ok(closing.phase === 'closing');
});

test('overdue payables are exact, not approximate', () => {
  const db = testDatabase();
  const bills = payables(db, scope);
  assert.equal(bills.overdueTotal, bills.overdue.reduce((sum, i) => sum + i.amount, 0));
  assert.ok(bills.overdue.every((i) => i.due_date < TODAY));
  assert.ok(bills.outstanding >= bills.overdueTotal);
});

test('price intelligence spots the ingredient that moved', () => {
  const db = testDatabase();
  const movers = priceMovements(db, { date: TODAY, days: 30, minPct: 5, perIngredient: true });
  const chicken = movers.find((m) => m.name === 'Chicken');
  assert.ok(chicken, 'chicken has moved more than 5% and should be reported');
  assert.ok(chicken.change_pct > 8);
  assert.equal(movers.filter((m) => m.name === 'Chicken').length, 1, 'one line per ingredient');
});

// ---------------------------------------------------------------- the loop

test('detect -> act -> verify: raising a purchase order clears the stockout', () => {
  const db = freshDatabase();
  const milk = stockStatus(db, scope).find((i) => i.name === 'Milk');
  const key = `stock:1:${milk.id}`;
  const before = buildAlerts(db, scope).all.find((a) => a.key === key);
  assert.ok(before, 'milk should be flagged before we act');
  assert.equal(before.severity, 'critical');
  assert.equal(before.action.label, 'Create purchase order');

  const po = createPurchaseOrder(db, {
    restaurantId: 1,
    lines: [{ ingredientId: milk.id, qty: milk.suggestedOrder }],
    date: TODAY,
    source: 'alert',
  });
  assert.equal(po.status, 'pending_approval');
  assert.equal(po.items.length, 1);

  const after = buildAlerts(db, scope).all.find((a) => a.key === key);
  assert.ok(!after || after.severity !== 'critical', 'the alert should soften once stock is on order');
  const onOrder = stockStatus(db, scope).find((i) => i.id === milk.id).onOrder;
  assert.ok(onOrder >= milk.suggestedOrder - 0.01);
});

test('approving and receiving a purchase order moves stock and raises the invoice', () => {
  const db = freshDatabase();
  const pending = pendingApprovals(db, { restaurantId: 1 })[0];
  assert.ok(pending, 'the seed leaves one order waiting for approval');

  const approved = approvePurchaseOrder(db, pending.id);
  assert.equal(approved.status, 'approved');

  const chickenBefore = stockStatus(db, scope).find((i) => i.name === 'Chicken');
  const invoicesBefore = payables(db, scope).invoices.length;
  const received = receivePurchaseOrder(db, pending.id, { date: TODAY });
  assert.equal(received.status, 'received');

  const chickenAfter = stockStatus(db, scope).find((i) => i.name === 'Chicken');
  const ordered = received.items.find((i) => i.name === 'Chicken').qty;
  assert.ok(Math.abs(chickenAfter.qty - (chickenBefore.qty + ordered)) < 0.01);
  assert.equal(payables(db, scope).invoices.length, invoicesBefore + 1);
  assert.throws(() => receivePurchaseOrder(db, pending.id, { date: TODAY }), /already been received/);
});

test('a purchase order needs a branch, a line and a positive quantity', () => {
  const db = freshDatabase();
  assert.throws(() => createPurchaseOrder(db, { restaurantId: 0, lines: [{ ingredientId: 1, qty: 1 }], date: TODAY }), /branch/);
  assert.throws(() => createPurchaseOrder(db, { restaurantId: 1, lines: [], date: TODAY }), /at least one line/);
  assert.throws(() => createPurchaseOrder(db, { restaurantId: 1, lines: [{ ingredientId: 1, qty: 0 }], date: TODAY }), /greater than zero/);
});

test('alerts are ranked by severity then by money at stake', () => {
  const db = testDatabase();
  const { all: alerts, counts } = buildAlerts(db, scope);
  assert.ok(counts.critical > 0);
  const rank = { critical: 0, warning: 1, good: 2 };
  for (let i = 1; i < alerts.length; i += 1) {
    const previous = alerts[i - 1];
    const current = alerts[i];
    assert.ok(rank[previous.severity] <= rank[current.severity]);
    if (previous.severity === current.severity) assert.ok(previous.impact >= current.impact);
  }
  for (const alert of alerts) {
    assert.ok(alert.title && alert.why, 'every alert explains itself');
    assert.ok(alert.action?.href, 'every alert offers an action');
  }
});

test('resolving an alert removes it and counts towards the north-star metric', () => {
  const db = freshDatabase();
  const target = buildAlerts(db, scope).all[0];
  const before = resolutionStats(db, scope);
  resolveAlert(db, { date: TODAY, restaurantId: 1, alertKey: target.key, action: 'handled in a test' });
  const after = buildAlerts(db, scope).all;
  assert.ok(!after.some((a) => a.key === target.key));
  const stats = resolutionStats(db, scope);
  assert.equal(stats.todayResolved, before.todayResolved + 1);
});

test('top five priorities never include good news', () => {
  const db = testDatabase();
  const priorities = todaysPriorities(db, scope);
  assert.ok(priorities.length > 0 && priorities.length <= 5);
  assert.deepEqual(priorities.map((p) => p.rank), priorities.map((_, i) => i + 1));
  for (const priority of priorities) {
    assert.notEqual(priority.severity, 'good');
    assert.ok(priority.href);
  }
});

// ------------------------------------------------------------- assistant

test('questions route to the right intent', () => {
  assert.equal(detectIntent('How are we doing today?'), 'today');
  assert.equal(detectIntent('What should I focus on today?'), 'focus');
  assert.equal(detectIntent('Why is profit down this week?'), 'profit');
  assert.equal(detectIntent('Why has food cost increased?'), 'foodcost');
  assert.equal(detectIntent('What should I purchase tomorrow?'), 'purchase');
  assert.equal(detectIntent('Which dishes should I remove?'), 'menu');
  assert.equal(detectIntent('Which supplier is becoming expensive?'), 'supplier');
  assert.equal(detectIntent('How much food did we waste this month?'), 'wastage');
  assert.equal(detectIntent('Which branch is performing best?'), 'branch');
});

test('answers are built from real numbers', () => {
  const db = freshDatabase();
  const answer = answerQuestion(db, { question: 'How are we doing today?', restaurantId: 1, date: TODAY });
  const summary = salesSummary(db, { date: TODAY, restaurantId: 1 });
  assert.ok(answer.paragraphs.join(' ').includes(String(summary.orders)));
  assert.ok(answer.headline.length > 0);
  assert.equal(get(db, 'SELECT COUNT(*) AS n FROM assistant_log').n, 1);

  const stock = answerQuestion(db, { question: 'how much chicken do we have', restaurantId: 1, date: TODAY, log: false });
  assert.equal(stock.intent, 'inventory');
  assert.ok(stock.headline.startsWith('Chicken:'));
});

test('the context pack carries every fact the composer used', () => {
  const db = testDatabase();
  const packContext = buildContextPack(db, scope);
  for (const key of ['sales', 'health', 'alerts', 'priorities', 'stockRisks', 'wastage', 'labour', 'customers', 'priceMovements']) {
    assert.ok(packContext[key] !== undefined, `context pack should include ${key}`);
  }
  assert.equal(packContext.businessDate, TODAY);
  assert.equal(JSON.parse(JSON.stringify(packContext)).sales.net, packContext.sales.net, 'pack must be JSON-serialisable');
});

// --------------------------------------------------------------- reports

test('the end of day report adds up', () => {
  const db = testDatabase();
  const report = endOfDayReport(db, scope);
  const summary = salesSummary(db, scope);
  assert.equal(report.lines.find((l) => l.label === 'Net sales').value, summary.net);
  assert.equal(report.lines.find((l) => l.label === 'Food cost').value, summary.foodCostPct);
  assert.ok(report.tomorrow.length > 0);
  assert.ok(report.health.score >= 0);
});

test('weekly and monthly reports compare like with like', () => {
  const db = testDatabase();
  const week = weeklyReport(db, scope);
  assert.equal(week.current.days.length, 7);
  assert.equal(week.previous.days.length, 7);
  assert.equal(typeof week.changes.net, 'number');

  const month = monthlyReport(db, scope);
  assert.ok(Math.abs(month.current.grossProfit - (month.current.net - month.current.cogs)) < 1);
  assert.ok(month.current.operatingProfit < month.current.grossProfit);
});

test('product KPIs count problems, not logins', () => {
  const db = freshDatabase();
  const kpis = productKpis(db, scope);
  assert.equal(kpis.northStar.detected, buildAlerts(db, scope).all.filter((a) => a.severity !== 'good').length);
  assert.equal(kpis.northStar.resolved, 0);
  assert.ok(kpis.taskCompletionPct >= 0 && kpis.taskCompletionPct <= 100);
});

test('the group view aggregates every branch', () => {
  const db = testDatabase();
  const group = salesSummary(db, { date: TODAY, restaurantId: 0 });
  const branches = all(db, 'SELECT id FROM restaurants')
    .map((r) => salesSummary(db, { date: TODAY, restaurantId: r.id }));
  const total = branches.reduce((sum, b) => sum + b.net, 0);
  assert.ok(Math.abs(group.net - total) < 1);
  assert.equal(group.orders, branches.reduce((sum, b) => sum + b.orders, 0));
});

test('branch-level problems stay visible in the group view', () => {
  const db = testDatabase();
  const groupAlerts = buildAlerts(db, { date: TODAY, restaurantId: 0 }).all;
  assert.ok(groupAlerts.some((a) => a.title.startsWith('Indiranagar:')), 'branch alerts are labelled by branch');
});

test('channel economics show what is actually kept', () => {
  const db = testDatabase();
  const channels = salesByChannel(db, { from: TODAY, to: TODAY, restaurantId: 1 });
  const delivery = channels.find((c) => c.channel === 'delivery_app');
  assert.ok(delivery.commission > 0);
  assert.ok(delivery.net - delivery.commission < delivery.net);
  const dineIn = channels.find((c) => c.channel === 'dine_in');
  assert.equal(dineIn.commission, 0);
});

test('targets exist for every branch and for the group', () => {
  const db = testDatabase();
  assert.ok(getTargets(db, 1).food_cost_pct > 0);
  assert.ok(getTargets(db, 0).daily_sales > getTargets(db, 1).daily_sales);
});

test('inventory overview counts and totals agree with the item list', () => {
  const db = testDatabase();
  const overview = inventoryOverview(db, scope);
  assert.equal(overview.counts.total, overview.items.length);
  assert.equal(overview.counts.low, overview.items.filter((i) => i.status === 'low').length);
  const value = overview.items.reduce((sum, i) => sum + i.value, 0);
  assert.ok(Math.abs(overview.totalValue - value) < 1);
});

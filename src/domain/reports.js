// Reporting: the daily close, the weekly review and the monthly picture.
// The end-of-day report is the one that matters - it is what the restaurant
// head reads before locking up, and what tomorrow's priorities come from.

import { all, get, scope } from '../db/index.js';
import { addDays, monthStart, prettyDate, weekStart } from '../lib/dates.js';
import { change, round } from '../lib/format.js';
import {
  salesSummary, salesByDay, salesByChannel, salesByBranch, sameWeekdayAverage,
  healthScore, getTargets, salesByPayment,
} from './metrics.js';
import { wastageSummary, wastageByReason, topWastage } from './wastage.js';
import { labourSummary } from './staff.js';
import { feedbackSummary } from './customers.js';
import { checklistStatus } from './tasks.js';
import { buildAlerts, todaysPriorities, resolutionStats } from './alerts.js';
import { stockoutRisks } from './inventory.js';
import { payables, purchaseSpend } from './purchasing.js';
import { menuPerformance, categoryPerformance } from './menu.js';
import { assistantUsage } from './assistant.js';

/** The end-of-day summary from the daily operating rhythm. */
export function endOfDayReport(db, { date, restaurantId = 0 } = {}) {
  const today = salesSummary(db, { date, restaurantId });
  const benchmark = sameWeekdayAverage(db, { date, restaurantId });
  const yesterday = salesSummary(db, { date: addDays(date, -1), restaurantId });
  const waste = wastageSummary(db, { date, restaurantId });
  const labour = labourSummary(db, { date, restaurantId });
  const customers = feedbackSummary(db, { date, restaurantId });
  const lists = checklistStatus(db, { date, restaurantId });
  const s = scope(restaurantId);
  const cash = get(db, `
    SELECT COALESCE(SUM(expected), 0) AS expected, COALESCE(SUM(actual), 0) AS actual, COALESCE(SUM(variance), 0) AS variance
    FROM cash_recon WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  const targets = getTargets(db, restaurantId);

  const taskCompletion = (() => {
    const completed = lists.reduce((sum, l) => sum + l.completed, 0);
    const total = lists.reduce((sum, l) => sum + l.total, 0);
    return total ? round((completed / total) * 100, 0) : 0;
  })();

  return {
    date,
    title: `Restaurant daily report - ${prettyDate(date, true)}`,
    lines: [
      { label: 'Net sales', value: today.net, format: 'money', changePct: benchmark ? round(change(benchmark.net, today.net), 1) : round(change(yesterday.net, today.net), 1), good: 'up' },
      { label: 'Orders', value: today.orders, format: 'number', changePct: benchmark ? round(change(benchmark.orders, today.orders), 1) : round(change(yesterday.orders, today.orders), 1), good: 'up' },
      { label: 'Average order value', value: today.aov, format: 'money', changePct: round(change(yesterday.aov, today.aov), 1), good: 'up' },
      { label: 'Food cost', value: today.foodCostPct, format: 'percent', target: round(targets.food_cost_pct, 1), good: 'down' },
      { label: 'Labour cost', value: today.labourPct, format: 'percent', target: round(targets.labour_cost_pct, 1), good: 'down' },
      { label: 'Wastage', value: waste.value, format: 'money', changePct: waste.changePct, good: 'down' },
      { label: 'Discounts', value: today.discount, format: 'money', good: 'down' },
      { label: 'Delivery commission', value: today.commission, format: 'money', good: 'down' },
      { label: 'Customer complaints', value: customers.complaints, format: 'number', good: 'down' },
      { label: 'Cash variance', value: cash.variance, format: 'money', good: 'flat' },
      { label: 'Tasks completed', value: taskCompletion, format: 'percent', good: 'up' },
    ],
    summary: today,
    health: healthScore(db, { date, restaurantId }),
    cash,
    labour,
    customers,
    wastage: { ...waste, top: topWastage(db, { date, restaurantId, limit: 3 }) },
    checklists: lists,
    tomorrow: tomorrowsPriorities(db, { date, restaurantId }),
    resolution: resolutionStats(db, { date, restaurantId }),
  };
}

/** Tomorrow's priorities: today's open exceptions plus what needs buying. */
export function tomorrowsPriorities(db, { date, restaurantId = 0, limit = 5 } = {}) {
  const carried = todaysPriorities(db, { date, restaurantId, limit: 8 });
  const buys = stockoutRisks(db, { date, restaurantId, withinDays: 2 })
    .filter((r) => r.suggestedOrder > 0);
  const items = [];

  if (buys.length) {
    items.push({
      headline: `Purchase ${buys.slice(0, 3).map((b) => b.name.toLowerCase()).join(', ')}`,
      why: `${buys.length} items have less than two days of cover at current consumption.`,
      href: '/inventory',
    });
  }
  for (const priority of carried) {
    if (priority.domain === 'inventory' && buys.length) continue;
    items.push({ headline: priority.headline, why: priority.why, href: priority.href });
  }
  return items.slice(0, limit);
}

export function weeklyReport(db, { date, restaurantId = 0 } = {}) {
  const to = date;
  const from = addDays(date, -6);
  const prevFrom = addDays(from, -7);
  const prevTo = addDays(to, -7);

  const totals = (a, b) => {
    const rows = salesByDay(db, { from: a, to: b, restaurantId });
    const net = rows.reduce((sum, r) => sum + r.net, 0);
    const cogs = rows.reduce((sum, r) => sum + r.cogs, 0);
    const orders = rows.reduce((sum, r) => sum + r.orders, 0);
    return { net: round(net), cogs: round(cogs), orders, foodCostPct: net ? round((cogs / net) * 100, 1) : 0, days: rows };
  };

  const current = totals(from, to);
  const previous = totals(prevFrom, prevTo);
  const labourNow = get(db, `SELECT COALESCE(SUM(cost), 0) AS cost FROM attendance WHERE business_date BETWEEN ? AND ?${scope(restaurantId).clause}`, from, to, ...scope(restaurantId).params).cost;
  const wasteNow = get(db, `SELECT COALESCE(SUM(value), 0) AS value FROM wastage WHERE business_date BETWEEN ? AND ?${scope(restaurantId).clause}`, from, to, ...scope(restaurantId).params).value;

  return {
    from, to,
    weekStart: weekStart(date),
    current,
    previous,
    changes: {
      net: round(change(previous.net, current.net), 1),
      orders: round(change(previous.orders, current.orders), 1),
      foodCostPct: round(current.foodCostPct - previous.foodCostPct, 1),
    },
    labour: round(labourNow),
    labourPct: current.net ? round((labourNow / current.net) * 100, 1) : 0,
    wastage: round(wasteNow),
    wastagePct: current.net ? round((wasteNow / current.net) * 100, 2) : 0,
    channels: salesByChannel(db, { from, to, restaurantId }),
    payments: salesByPayment(db, { from, to, restaurantId }),
    menu: menuPerformance(db, { from, to, restaurantId }),
    categories: categoryPerformance(db, { from, to, restaurantId }),
    wastageReasons: wastageByReason(db, { from, to, restaurantId }),
    branches: salesByBranch(db, { from, to }),
  };
}

export function monthlyReport(db, { date, restaurantId = 0 } = {}) {
  const from = monthStart(date);
  const to = date;
  const prevMonthEnd = addDays(from, -1);
  const prevFrom = monthStart(prevMonthEnd);

  const s = scope(restaurantId);
  const totals = (a, b) => {
    const row = get(db, `
      SELECT COALESCE(SUM(net), 0) AS net, COALESCE(SUM(cogs), 0) AS cogs, COALESCE(SUM(commission), 0) AS commission,
             COALESCE(SUM(discount), 0) AS discount, COUNT(*) AS orders
      FROM orders WHERE business_date BETWEEN ? AND ? AND status != 'cancelled'${s.clause}
    `, a, b, ...s.params);
    const labour = get(db, `SELECT COALESCE(SUM(cost), 0) AS cost FROM attendance WHERE business_date BETWEEN ? AND ?${s.clause}`, a, b, ...s.params).cost;
    const wastage = get(db, `SELECT COALESCE(SUM(value), 0) AS value FROM wastage WHERE business_date BETWEEN ? AND ?${s.clause}`, a, b, ...s.params).value;
    const expenses = get(db, `SELECT COALESCE(SUM(amount), 0) AS value FROM expenses WHERE business_date BETWEEN ? AND ?${s.clause}`, a, b, ...s.params).value;
    const grossProfit = row.net - row.cogs;
    const operatingProfit = grossProfit - labour - wastage - expenses - row.commission;
    return {
      net: round(row.net), cogs: round(row.cogs), commission: round(row.commission), discount: round(row.discount),
      orders: row.orders, labour: round(labour), wastage: round(wastage), expenses: round(expenses),
      grossProfit: round(grossProfit),
      grossMarginPct: row.net ? round((grossProfit / row.net) * 100, 1) : 0,
      operatingProfit: round(operatingProfit),
      operatingMarginPct: row.net ? round((operatingProfit / row.net) * 100, 1) : 0,
    };
  };

  const current = totals(from, to);
  const previous = totals(prevFrom, prevMonthEnd);
  return {
    from, to, prevFrom, prevTo: prevMonthEnd,
    current,
    previous,
    changes: {
      net: round(change(previous.net, current.net), 1),
      grossProfit: round(change(previous.grossProfit, current.grossProfit), 1),
      operatingProfit: round(change(previous.operatingProfit, current.operatingProfit), 1),
    },
    expenseBreakdown: all(db, `
      SELECT category, ROUND(SUM(amount), 2) AS amount FROM expenses
      WHERE business_date BETWEEN ? AND ?${s.clause} GROUP BY category ORDER BY amount DESC
    `, from, to, ...s.params),
    purchases: purchaseSpend(db, { date: to, restaurantId, days: 30 }),
    payables: payables(db, { date: to, restaurantId }),
    branches: salesByBranch(db, { from, to }),
  };
}

/**
 * How the product itself is doing. The north-star metric is deliberately not
 * "restaurants using the software" but problems found and fixed per day.
 */
export function productKpis(db, { date, restaurantId = 0, days = 14 } = {}) {
  const s = scope(restaurantId);
  const resolution = resolutionStats(db, { date, restaurantId, days });
  const alerts = buildAlerts(db, { date, restaurantId });
  const posCreated = get(db, `
    SELECT COUNT(*) AS n FROM purchase_orders WHERE created_at >= ?${s.clause}
  `, addDays(date, -days), ...s.params).n;
  const poFromAlerts = get(db, `
    SELECT COUNT(*) AS n FROM purchase_orders WHERE created_at >= ? AND source = 'alert'${s.clause}
  `, addDays(date, -days), ...s.params).n;
  const tasks = get(db, `
    SELECT COALESCE(ROUND(100.0 * SUM(done) / COUNT(*), 0), 0) AS pct FROM checklist_ticks
    WHERE business_date > ?${s.clause}
  `, addDays(date, -days), ...s.params).pct;

  return {
    northStar: {
      label: 'Problems identified and resolved per restaurant per day',
      detected: resolution.todayDetected,
      resolved: resolution.todayResolved,
      history: resolution.history,
    },
    alerts: alerts.counts,
    purchaseOrders: { created: posCreated, fromAlerts: poFromAlerts },
    taskCompletionPct: tasks,
    assistant: assistantUsage(db, { date, days }),
  };
}

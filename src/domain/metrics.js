// Sales, cost and health metrics. Everything the dashboard states as a fact
// is computed here from the operational tables - nothing is pre-aggregated
// into "reporting" tables that can drift away from reality.

import { all, get, scope } from '../db/index.js';
import { addDays, iso, sameDayLastWeek, weekday } from '../lib/dates.js';
import { change, clamp, round, rupees } from '../lib/format.js';

const HOUR = "CAST(substr(placed_at, 12, 2) AS INTEGER)";

/** The latest trading day the system has data for. */
export function currentBusinessDate(db) {
  const row = get(db, 'SELECT MAX(business_date) AS d FROM orders');
  return row?.d ?? iso(new Date());
}

/** How far into the trading day we are, from the last order taken. */
export function asOfHour(db, date, restaurantId) {
  const s = scope(restaurantId);
  const row = get(db, `SELECT MAX(${HOUR}) AS h FROM orders WHERE business_date = ?${s.clause}`, date, ...s.params);
  return row?.h ?? 23;
}

export function listRestaurants(db) {
  return all(db, 'SELECT * FROM restaurants ORDER BY id');
}

export function getTargets(db, restaurantId) {
  const id = Number(restaurantId) || 0;
  if (id) return get(db, 'SELECT * FROM targets WHERE restaurant_id = ?', id);
  const row = get(db, `SELECT AVG(food_cost_pct) AS food_cost_pct, AVG(labour_cost_pct) AS labour_cost_pct,
      AVG(wastage_pct) AS wastage_pct, SUM(daily_sales) AS daily_sales, AVG(min_rating) AS min_rating FROM targets`);
  return { restaurant_id: 0, ...row };
}

/**
 * Headline trading numbers for one business date.
 * `untilHour` lets us compare like-for-like against a past day at the same
 * point in the service, which is the only honest way to read a part-finished day.
 */
export function salesSummary(db, { date, restaurantId = 0, untilHour = 23 } = {}) {
  const s = scope(restaurantId);
  const hourFilter = untilHour >= 23 ? '' : ` AND ${HOUR} <= ${Number(untilHour)}`;
  const row = get(db, `
    SELECT
      COUNT(*) FILTER (WHERE status != 'cancelled')                AS orders,
      COUNT(*) FILTER (WHERE status = 'cancelled')                 AS cancelled,
      COUNT(*) FILTER (WHERE status = 'refunded')                  AS refunded,
      COALESCE(SUM(gross)     FILTER (WHERE status != 'cancelled'), 0) AS gross,
      COALESCE(SUM(discount)  FILTER (WHERE status != 'cancelled'), 0) AS discount,
      COALESCE(SUM(tax)       FILTER (WHERE status != 'cancelled'), 0) AS tax,
      COALESCE(SUM(commission)FILTER (WHERE status != 'cancelled'), 0) AS commission,
      COALESCE(SUM(refund),   0)                                   AS refunds,
      COALESCE(SUM(net),      0)                                   AS net,
      COALESCE(SUM(cogs)      FILTER (WHERE status != 'cancelled'), 0) AS cogs,
      COALESCE(AVG(prep_minutes) FILTER (WHERE status != 'cancelled'), 0) AS avg_prep_minutes
    FROM orders
    WHERE business_date = ?${s.clause}${hourFilter}
  `, date, ...s.params);

  const labour = labourCost(db, { date, restaurantId });
  const wastage = get(db, `SELECT COALESCE(SUM(value), 0) AS value FROM wastage WHERE business_date = ?${s.clause}`, date, ...s.params).value;
  const expenses = get(db, `SELECT COALESCE(SUM(amount), 0) AS value FROM expenses WHERE business_date = ?${s.clause}`, date, ...s.params).value;

  const net = row.net;
  return {
    date,
    orders: row.orders,
    cancelled: row.cancelled,
    refunded: row.refunded,
    gross: round(row.gross),
    discount: round(row.discount),
    tax: round(row.tax),
    commission: round(row.commission),
    refunds: round(row.refunds),
    net: round(net),
    cogs: round(row.cogs),
    aov: row.orders ? round(net / row.orders) : 0,
    foodCostPct: net ? round((row.cogs / net) * 100, 1) : 0,
    labour: round(labour.cost),
    labourPct: net ? round((labour.cost / net) * 100, 1) : 0,
    wastage: round(wastage),
    wastagePct: net ? round((wastage / net) * 100, 2) : 0,
    expenses: round(expenses),
    avgPrepMinutes: round(row.avg_prep_minutes, 1),
    // Contribution after the costs a restaurant head can move within the day.
    contribution: round(net - row.cogs - labour.cost - wastage - row.commission),
  };
}

export function labourCost(db, { date, restaurantId = 0 }) {
  const s = scope(restaurantId);
  const row = get(db, `
    SELECT COALESCE(SUM(cost), 0) AS cost,
           COALESCE(SUM(hours), 0) AS hours,
           COALESCE(SUM(overtime_hours), 0) AS overtime,
           COUNT(*) FILTER (WHERE status IN ('present', 'late')) AS present,
           COUNT(*) AS rostered
    FROM attendance WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  return { cost: row.cost, hours: row.hours, overtime: row.overtime, present: row.present, rostered: row.rostered };
}

/** Average of the same weekday over the previous `weeks` weeks. */
export function sameWeekdayAverage(db, { date, restaurantId = 0, weeks = 4, untilHour = 23 }) {
  const dates = [];
  for (let i = 1; i <= weeks; i += 1) dates.push(addDays(date, -7 * i));
  const summaries = dates.map((d) => salesSummary(db, { date: d, restaurantId, untilHour }));
  const usable = summaries.filter((s) => s.orders > 0);
  if (!usable.length) return null;
  const avg = (key) => usable.reduce((sum, s) => sum + s[key], 0) / usable.length;
  return {
    weekday: weekday(date),
    weeks: usable.length,
    net: round(avg('net')),
    orders: Math.round(avg('orders')),
    aov: round(avg('aov')),
    foodCostPct: round(avg('foodCostPct'), 1),
    wastage: round(avg('wastage')),
  };
}

/** Rolling average over the `days` days before `date`. */
export function trailingAverage(db, { date, restaurantId = 0, days = 28, column = 'net' }) {
  const s = scope(restaurantId);
  const from = addDays(date, -days);
  const row = get(db, `
    SELECT AVG(v) AS avg_value FROM (
      SELECT business_date, SUM(${column}) AS v FROM orders
      WHERE business_date >= ? AND business_date < ? AND status != 'cancelled'${s.clause}
      GROUP BY business_date
    )
  `, from, date, ...s.params);
  return round(row?.avg_value ?? 0);
}

/**
 * The comparison block on the dashboard. A part-finished day is compared at
 * the same hour of the reference day, and also projected to a full day using
 * the restaurant's own trading curve.
 */
export function comparisons(db, { date, restaurantId = 0, untilHour = 23 }) {
  const today = salesSummary(db, { date, restaurantId, untilHour });
  const yesterday = salesSummary(db, { date: addDays(date, -1), restaurantId, untilHour });
  const lastWeek = salesSummary(db, { date: sameDayLastWeek(date), restaurantId, untilHour });
  const weekdayAvg = sameWeekdayAverage(db, { date, restaurantId, untilHour });

  return {
    today,
    yesterday: { ...yesterday, netChange: round(change(yesterday.net, today.net), 1), ordersChange: round(change(yesterday.orders, today.orders), 1) },
    lastWeek: { ...lastWeek, netChange: round(change(lastWeek.net, today.net), 1), ordersChange: round(change(lastWeek.orders, today.orders), 1) },
    weekdayAvg: weekdayAvg && {
      ...weekdayAvg,
      netChange: round(change(weekdayAvg.net, today.net), 1),
      ordersChange: round(change(weekdayAvg.orders, today.orders), 1),
    },
  };
}

export function salesByHour(db, { date, restaurantId = 0 }) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT ${HOUR} AS hour, COUNT(*) AS orders, ROUND(SUM(net), 2) AS net
    FROM orders WHERE business_date = ? AND status != 'cancelled'${s.clause}
    GROUP BY hour ORDER BY hour
  `, date, ...s.params);
}

export function salesByChannel(db, { from, to, restaurantId = 0 }) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT channel,
           COUNT(*) AS orders,
           ROUND(SUM(net), 2) AS net,
           ROUND(SUM(commission), 2) AS commission,
           ROUND(SUM(discount), 2) AS discount,
           ROUND(SUM(cogs), 2) AS cogs,
           ROUND(SUM(net) / COUNT(*), 2) AS aov,
           ROUND(AVG(prep_minutes), 1) AS avg_prep_minutes
    FROM orders
    WHERE business_date BETWEEN ? AND ? AND status != 'cancelled'${s.clause}
    GROUP BY channel ORDER BY net DESC
  `, from, to, ...s.params);
}

export function salesByPayment(db, { from, to, restaurantId = 0 }) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT payment_method, COUNT(*) AS orders, ROUND(SUM(net + tax), 2) AS collected
    FROM orders WHERE business_date BETWEEN ? AND ? AND status != 'cancelled'${s.clause}
    GROUP BY payment_method ORDER BY collected DESC
  `, from, to, ...s.params);
}

export function salesByDay(db, { from, to, restaurantId = 0 }) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT business_date AS date,
           COUNT(*) AS orders,
           ROUND(SUM(net), 2) AS net,
           ROUND(SUM(cogs), 2) AS cogs,
           ROUND(SUM(discount), 2) AS discount,
           ROUND(100.0 * SUM(cogs) / NULLIF(SUM(net), 0), 1) AS food_cost_pct
    FROM orders WHERE business_date BETWEEN ? AND ? AND status != 'cancelled'${s.clause}
    GROUP BY business_date ORDER BY business_date
  `, from, to, ...s.params);
}

export function salesByBranch(db, { from, to }) {
  return all(db, `
    SELECT r.id AS restaurant_id, r.name, r.region,
           COUNT(o.id) AS orders,
           ROUND(SUM(o.net), 2) AS net,
           ROUND(SUM(o.net) / COUNT(o.id), 2) AS aov,
           ROUND(100.0 * SUM(o.cogs) / NULLIF(SUM(o.net), 0), 1) AS food_cost_pct
    FROM restaurants r
    JOIN orders o ON o.restaurant_id = r.id AND o.business_date BETWEEN ? AND ? AND o.status != 'cancelled'
    GROUP BY r.id ORDER BY net DESC
  `, from, to);
}

/** Projects a part-finished day to a full day using the trading curve so far. */
export function projectDay(db, { date, restaurantId = 0, untilHour }) {
  const s = scope(restaurantId);
  const curve = all(db, `
    SELECT ${HOUR} AS hour, SUM(net) AS net
    FROM orders
    WHERE business_date BETWEEN ? AND ? AND status != 'cancelled'${s.clause}
    GROUP BY hour
  `, addDays(date, -28), addDays(date, -1), ...s.params);
  const total = curve.reduce((sum, r) => sum + r.net, 0);
  const upTo = curve.filter((r) => r.hour <= untilHour).reduce((sum, r) => sum + r.net, 0);
  const share = total ? upTo / total : 1;
  const today = salesSummary(db, { date, restaurantId });
  return {
    share: round(share, 3),
    projectedNet: share > 0.05 ? round(today.net / share) : null,
    projectedOrders: share > 0.05 ? Math.round(today.orders / share) : null,
  };
}

const HEALTH_WEIGHTS = {
  sales: 20, foodCost: 20, labour: 12, wastage: 10, inventory: 14, customer: 12, staff: 7, cash: 5,
};

/**
 * A single 0-100 read on whether the restaurant is running properly.
 * Each component is scored against the restaurant's own target, then weighted -
 * a score is only useful if you can open it up and see which part is dragging.
 */
export function healthScore(db, { date, restaurantId = 0, untilHour = 23 }) {
  const targets = getTargets(db, restaurantId);
  const today = salesSummary(db, { date, restaurantId, untilHour });
  const benchmark = sameWeekdayAverage(db, { date, restaurantId, untilHour });
  const s = scope(restaurantId);

  const components = [];
  const add = (key, label, score, detail) => components.push({ key, label, score: clamp(round(score), 0, 100), weight: HEALTH_WEIGHTS[key], detail });

  const salesRatio = benchmark && benchmark.net ? today.net / benchmark.net : 1;
  add('sales', 'Sales performance', 50 + (salesRatio - 1) * 250,
    benchmark ? `${round(change(benchmark.net, today.net), 1)}% vs the last ${benchmark.weeks} ${benchmark.weekday}s` : 'No comparable history yet');

  add('foodCost', 'Food cost', 100 - (today.foodCostPct - targets.food_cost_pct) * 12,
    `${today.foodCostPct}% against a ${round(targets.food_cost_pct, 1)}% target`);

  add('labour', 'Labour cost', 100 - (today.labourPct - targets.labour_cost_pct) * 10,
    `${today.labourPct}% against a ${round(targets.labour_cost_pct, 1)}% target`);

  add('wastage', 'Wastage', 100 - (today.wastagePct - targets.wastage_pct) * 45,
    `${today.wastagePct}% of net sales`);

  const stock = get(db, `
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE sl.qty < i.min_stock) AS below
    FROM stock_levels sl JOIN ingredients i ON i.id = sl.ingredient_id
    WHERE 1 = 1${s.clause.replace('restaurant_id', 'sl.restaurant_id')}
  `, ...s.params);
  add('inventory', 'Inventory position', 100 - (stock.total ? (stock.below / stock.total) * 260 : 0),
    `${stock.below} of ${stock.total} items below reorder level`);

  const feedback = get(db, `
    SELECT COALESCE(AVG(rating), 4.4) AS rating, COUNT(*) FILTER (WHERE is_complaint = 1) AS complaints, COUNT(*) AS total
    FROM feedback WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  add('customer', 'Customer experience', (feedback.rating / 5) * 100 - feedback.complaints * 4,
    `${round(feedback.rating, 1)}★ from ${feedback.total} responses, ${feedback.complaints} complaints`);

  const attendance = get(db, `
    SELECT COUNT(*) AS rostered, COUNT(*) FILTER (WHERE status IN ('present', 'late')) AS present
    FROM attendance WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  add('staff', 'Staff attendance', attendance.rostered ? (attendance.present / attendance.rostered) * 100 : 100,
    `${attendance.present} of ${attendance.rostered} rostered staff on shift`);

  const cash = get(db, `
    SELECT COALESCE(SUM(ABS(variance)), 0) AS variance FROM cash_recon WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  const cashScore = cash.variance === 0 ? 100 : clamp(100 - (cash.variance / 250), 0, 100);
  add('cash', 'Cash reconciliation', cashScore, cash.variance ? `${rupees(cash.variance)} unexplained` : 'Reconciled');

  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  const score = Math.round(components.reduce((sum, c) => sum + c.score * c.weight, 0) / totalWeight);
  return {
    score,
    band: score >= 80 ? 'good' : score >= 60 ? 'watch' : 'poor',
    components: components.sort((a, b) => a.score - b.score),
  };
}

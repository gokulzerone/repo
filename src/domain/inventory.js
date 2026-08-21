// Inventory answers three questions: what do I have, what will I need, and
// what am I about to run out of. The third one is the only one that changes
// what the restaurant head does today, so it drives everything here.

import { all, get, scope } from '../db/index.js';
import { addDays, daysBetween } from '../lib/dates.js';
import { round } from '../lib/format.js';

const USAGE_WINDOW_DAYS = 14;

/**
 * Average daily consumption per ingredient, taken from the theoretical
 * consumption ledger (what the recipes say was used) over the last two weeks.
 */
export function dailyUsage(db, { date, restaurantId = 0, days = USAGE_WINDOW_DAYS }) {
  const s = scope(restaurantId);
  const rows = all(db, `
    SELECT ingredient_id,
           SUM(theoretical_qty) / ? AS daily_qty,
           SUM(counted_qty) / ?     AS daily_counted,
           SUM(value) / ?           AS daily_value
    FROM ingredient_consumption
    WHERE business_date > ? AND business_date <= ?${s.clause}
    GROUP BY ingredient_id
  `, days, days, days, addDays(date, -days), date, ...s.params);
  return new Map(rows.map((r) => [r.ingredient_id, r]));
}

/** Quantities already on order and not yet received. */
export function onOrderQuantities(db, { restaurantId = 0 }) {
  const s = scope(restaurantId, 'po.restaurant_id');
  const rows = all(db, `
    SELECT poi.ingredient_id, SUM(poi.qty) AS qty
    FROM purchase_order_items poi
    JOIN purchase_orders po ON po.id = poi.po_id
    WHERE po.status IN ('draft', 'pending_approval', 'approved')${s.clause}
    GROUP BY poi.ingredient_id
  `, ...s.params);
  return new Map(rows.map((r) => [r.ingredient_id, r.qty]));
}

export function stockStatus(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'sl.restaurant_id');
  const stock = all(db, `
    SELECT i.id, i.name, i.category, i.unit, i.unit_cost, i.min_stock, i.max_stock, i.shelf_life_days,
           SUM(sl.qty) AS qty, MAX(sl.updated_at) AS updated_at
    FROM stock_levels sl
    JOIN ingredients i ON i.id = sl.ingredient_id
    WHERE 1 = 1${s.clause}
    GROUP BY i.id ORDER BY i.name
  `, ...s.params);

  const usage = dailyUsage(db, { date, restaurantId });
  const onOrder = onOrderQuantities(db, { restaurantId });
  const branches = Number(restaurantId) ? 1 : get(db, 'SELECT COUNT(*) AS n FROM restaurants').n;

  return stock.map((row) => {
    const use = usage.get(row.id);
    const daily = round(use?.daily_qty ?? 0, 2);
    const min = round(row.min_stock * branches, 2);
    const max = round(row.max_stock * branches, 2);
    const pending = round(onOrder.get(row.id) ?? 0, 2);
    const daysCover = daily > 0 ? round(row.qty / daily, 1) : null;
    const coverWithOrder = daily > 0 ? round((row.qty + pending) / daily, 1) : null;
    const runsOutOn = daysCover === null ? null : addDays(date, Math.floor(daysCover));

    let status = 'ok';
    if (row.qty <= 0) status = 'out';
    else if (daysCover !== null && coverWithOrder < 1) status = 'critical';
    else if (row.qty < min) status = 'low';
    else if (daysCover !== null && daysCover > 12 && row.qty > max) status = 'overstocked';

    // Order back up to par, net of whatever is already on its way.
    const suggestedOrder = Math.max(0, round(max - row.qty - pending, 1));

    return {
      id: row.id,
      name: row.name,
      category: row.category,
      unit: row.unit,
      unitCost: row.unit_cost,
      qty: round(row.qty, 2),
      minStock: min,
      maxStock: max,
      dailyUsage: daily,
      daysCover,
      coverWithOrder,
      runsOutOn,
      onOrder: pending,
      status,
      suggestedOrder,
      value: round(row.qty * row.unit_cost),
      updatedAt: row.updated_at,
    };
  });
}

/** Items that will not survive the next service without a delivery. */
export function stockoutRisks(db, { date, restaurantId = 0, withinDays = 2 } = {}) {
  return stockStatus(db, { date, restaurantId })
    .filter((item) => item.daysCover !== null && item.coverWithOrder !== null
      && item.coverWithOrder <= withinDays && item.dailyUsage > 0)
    .sort((a, b) => a.coverWithOrder - b.coverWithOrder);
}

export function belowReorderLevel(db, { date, restaurantId = 0 } = {}) {
  return stockStatus(db, { date, restaurantId }).filter((item) => item.qty < item.minStock);
}

export function expiringSoon(db, { date, restaurantId = 0, withinDays = 3 } = {}) {
  const s = scope(restaurantId, 'b.restaurant_id');
  return all(db, `
    SELECT b.id, i.name, i.unit, i.category, b.qty, b.unit_cost, b.expires_on,
           ROUND(b.qty * b.unit_cost, 2) AS value
    FROM stock_batches b
    JOIN ingredients i ON i.id = b.ingredient_id
    WHERE b.expires_on <= ? AND b.expires_on >= ?${s.clause}
    ORDER BY b.expires_on, value DESC
  `, addDays(date, withinDays), addDays(date, -1), ...s.params)
    .map((row) => ({ ...row, daysLeft: daysBetween(date, row.expires_on) }));
}

export function inventoryValue(db, { restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'sl.restaurant_id');
  return all(db, `
    SELECT i.category, ROUND(SUM(sl.qty * i.unit_cost), 2) AS value, COUNT(*) AS items
    FROM stock_levels sl JOIN ingredients i ON i.id = sl.ingredient_id
    WHERE 1 = 1${s.clause}
    GROUP BY i.category ORDER BY value DESC
  `, ...s.params);
}

/**
 * Inventory variance: what the recipes say should have been used against what
 * the kitchen actually issued. Persistent positive variance is either portion
 * drift, theft or an out-of-date recipe.
 */
export function inventoryVariance(db, { date, restaurantId = 0, days = 14 } = {}) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT i.name, i.unit, i.category, i.unit_cost,
           ROUND(SUM(c.theoretical_qty), 2) AS theoretical,
           ROUND(SUM(c.counted_qty), 2)     AS counted,
           ROUND(SUM(c.counted_qty - c.theoretical_qty), 2) AS variance_qty,
           ROUND(SUM((c.counted_qty - c.theoretical_qty) * i.unit_cost), 2) AS variance_value,
           ROUND(100.0 * SUM(c.counted_qty - c.theoretical_qty) / NULLIF(SUM(c.theoretical_qty), 0), 1) AS variance_pct
    FROM ingredient_consumption c
    JOIN ingredients i ON i.id = c.ingredient_id
    WHERE c.business_date > ? AND c.business_date <= ?${s.clause}
    GROUP BY i.id
    HAVING ABS(variance_value) > 100
    ORDER BY variance_value DESC
  `, addDays(date, -days), date, ...s.params);
}

export function movementProfile(db, { date, restaurantId = 0, days = 28 } = {}) {
  const s = scope(restaurantId);
  const rows = all(db, `
    SELECT i.name, i.unit, i.category,
           ROUND(SUM(c.theoretical_qty), 2) AS qty,
           ROUND(SUM(c.value), 2) AS value
    FROM ingredient_consumption c
    JOIN ingredients i ON i.id = c.ingredient_id
    WHERE c.business_date > ? AND c.business_date <= ?${s.clause}
    GROUP BY i.id ORDER BY value DESC
  `, addDays(date, -days), date, ...s.params);
  return { fast: rows.slice(0, 8), slow: rows.slice(-8).reverse() };
}

/** Everything the inventory screen needs, in one call. */
export function inventoryOverview(db, { date, restaurantId = 0 } = {}) {
  const items = stockStatus(db, { date, restaurantId });
  return {
    items,
    counts: {
      total: items.length,
      out: items.filter((i) => i.status === 'out').length,
      critical: items.filter((i) => i.status === 'critical').length,
      low: items.filter((i) => i.status === 'low').length,
      overstocked: items.filter((i) => i.status === 'overstocked').length,
    },
    totalValue: round(items.reduce((sum, i) => sum + i.value, 0)),
    byCategory: inventoryValue(db, { restaurantId }),
    expiring: expiringSoon(db, { date, restaurantId }),
    risks: items.filter((i) => i.coverWithOrder !== null && i.coverWithOrder <= 3 && i.dailyUsage > 0)
      .sort((a, b) => a.coverWithOrder - b.coverWithOrder),
  };
}

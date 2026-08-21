// Wastage is the cost line a restaurant head can move fastest, so the job
// here is to name the culprit - item, reason, shift - not just the total.

import { all, get, scope } from '../db/index.js';
import { addDays } from '../lib/dates.js';
import { change, round } from '../lib/format.js';

export function wastageSummary(db, { date, restaurantId = 0, days = 28 } = {}) {
  const s = scope(restaurantId);
  const today = get(db, `
    SELECT COALESCE(SUM(value), 0) AS value, COUNT(*) AS entries
    FROM wastage WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  const baseline = get(db, `
    SELECT COALESCE(AVG(v), 0) AS value FROM (
      SELECT business_date, SUM(value) AS v FROM wastage
      WHERE business_date >= ? AND business_date < ?${s.clause}
      GROUP BY business_date
    )
  `, addDays(date, -days), date, ...s.params);
  const sales = get(db, `
    SELECT COALESCE(SUM(net), 0) AS net FROM orders
    WHERE business_date = ? AND status != 'cancelled'${s.clause}
  `, date, ...s.params);

  return {
    value: round(today.value),
    entries: today.entries,
    average: round(baseline.value),
    changePct: round(change(baseline.value, today.value), 1),
    pctOfSales: sales.net ? round((today.value / sales.net) * 100, 2) : 0,
  };
}

export function topWastage(db, { date, restaurantId = 0, limit = 6 } = {}) {
  const s = scope(restaurantId, 'w.restaurant_id');
  return all(db, `
    SELECT i.name, i.unit, i.category,
           ROUND(SUM(w.qty), 2) AS qty,
           ROUND(SUM(w.value), 2) AS value,
           GROUP_CONCAT(DISTINCT w.reason) AS reasons
    FROM wastage w JOIN ingredients i ON i.id = w.ingredient_id
    WHERE w.business_date = ?${s.clause}
    GROUP BY i.id ORDER BY value DESC LIMIT ?
  `, date, ...s.params, limit);
}

export function wastageByReason(db, { from, to, restaurantId = 0 } = {}) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT reason, ROUND(SUM(value), 2) AS value, COUNT(*) AS entries
    FROM wastage WHERE business_date BETWEEN ? AND ?${s.clause}
    GROUP BY reason ORDER BY value DESC
  `, from, to, ...s.params);
}

export function wastageTrend(db, { from, to, restaurantId = 0 } = {}) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT business_date AS date, ROUND(SUM(value), 2) AS value
    FROM wastage WHERE business_date BETWEEN ? AND ?${s.clause}
    GROUP BY business_date ORDER BY business_date
  `, from, to, ...s.params);
}

export function wastageLog(db, { date, restaurantId = 0, limit = 50 } = {}) {
  const s = scope(restaurantId, 'w.restaurant_id');
  return all(db, `
    SELECT w.*, i.name, i.unit, r.name AS restaurant_name
    FROM wastage w
    JOIN ingredients i ON i.id = w.ingredient_id
    JOIN restaurants r ON r.id = w.restaurant_id
    WHERE w.business_date = ?${s.clause}
    ORDER BY w.value DESC LIMIT ?
  `, date, ...s.params, limit);
}

export function recordWastage(db, { restaurantId, date, ingredientId, qty, reason, loggedBy = 'Restaurant Head', note = null }) {
  const ingredient = get(db, 'SELECT * FROM ingredients WHERE id = ?', ingredientId);
  if (!ingredient) throw new Error('Unknown ingredient.');
  if (!(Number(qty) > 0)) throw new Error('Wastage quantity must be greater than zero.');
  const value = round(Number(qty) * ingredient.unit_cost, 2);
  db.prepare(`
    INSERT INTO wastage (restaurant_id, business_date, ingredient_id, qty, value, reason, logged_by, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(restaurantId, date, ingredientId, Number(qty), value, reason, loggedBy, note);
  db.prepare(`
    UPDATE stock_levels SET qty = MAX(0, qty - ?), updated_at = ?
    WHERE restaurant_id = ? AND ingredient_id = ?
  `).run(Number(qty), `${date}T23:00:00`, restaurantId, ingredientId);
  return { value, ingredient: ingredient.name };
}

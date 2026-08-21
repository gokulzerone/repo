// Customer experience. Individual reviews matter less than the shape of the
// complaints: what is being said more often this week than last.

import { all, get, scope } from '../db/index.js';
import { addDays } from '../lib/dates.js';
import { change, round } from '../lib/format.js';

export function feedbackSummary(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId);
  const today = get(db, `
    SELECT COUNT(*) AS responses, COALESCE(AVG(rating), 0) AS rating,
           COUNT(*) FILTER (WHERE is_complaint = 1) AS complaints,
           COUNT(*) FILTER (WHERE is_complaint = 1 AND resolved = 0) AS open_complaints,
           COALESCE(SUM(refund_amount), 0) AS refunds
    FROM feedback WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  const trailing = get(db, `
    SELECT COALESCE(AVG(rating), 0) AS rating FROM feedback
    WHERE business_date >= ? AND business_date < ?${s.clause}
  `, addDays(date, -28), date, ...s.params);
  return {
    responses: today.responses,
    rating: round(today.rating, 1),
    ratingTrailing: round(trailing.rating, 1),
    complaints: today.complaints,
    openComplaints: today.open_complaints,
    refunds: round(today.refunds),
  };
}

/** Which complaint topics are growing week on week - the actionable signal. */
export function complaintTrends(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId);
  const thisWeek = all(db, `
    SELECT topic, COUNT(*) AS n FROM feedback
    WHERE business_date > ? AND business_date <= ? AND is_complaint = 1${s.clause}
    GROUP BY topic
  `, addDays(date, -7), date, ...s.params);
  const lastWeek = all(db, `
    SELECT topic, COUNT(*) AS n FROM feedback
    WHERE business_date > ? AND business_date <= ? AND is_complaint = 1${s.clause}
    GROUP BY topic
  `, addDays(date, -14), addDays(date, -7), ...s.params);

  const previous = new Map(lastWeek.map((r) => [r.topic, r.n]));
  const totalComplaints = thisWeek.reduce((sum, r) => sum + r.n, 0);
  return thisWeek
    .map((row) => ({
      topic: row.topic,
      count: row.n,
      previous: previous.get(row.topic) ?? 0,
      changePct: round(change(previous.get(row.topic) ?? 0, row.n), 0),
      shareOfComplaints: totalComplaints ? round((row.n / totalComplaints) * 100, 0) : 0,
    }))
    .sort((a, b) => b.count - a.count);
}

export function recentFeedback(db, { date, restaurantId = 0, limit = 20, onlyComplaints = false } = {}) {
  const s = scope(restaurantId, 'f.restaurant_id');
  return all(db, `
    SELECT f.*, r.name AS restaurant_name FROM feedback f
    JOIN restaurants r ON r.id = f.restaurant_id
    WHERE f.business_date <= ?${onlyComplaints ? ' AND f.is_complaint = 1' : ''}${s.clause}
    ORDER BY f.business_date DESC, f.received_at DESC LIMIT ?
  `, date, ...s.params, limit);
}

export function openComplaints(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'f.restaurant_id');
  return all(db, `
    SELECT f.*, r.name AS restaurant_name FROM feedback f
    JOIN restaurants r ON r.id = f.restaurant_id
    WHERE f.is_complaint = 1 AND f.resolved = 0 AND f.business_date >= ?${s.clause}
    ORDER BY f.business_date DESC, f.rating ASC
  `, addDays(date, -3), ...s.params);
}

export function resolveComplaint(db, id) {
  db.prepare('UPDATE feedback SET resolved = 1 WHERE id = ?').run(id);
  return get(db, 'SELECT * FROM feedback WHERE id = ?', id);
}

export function ratingTrend(db, { from, to, restaurantId = 0 } = {}) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT business_date AS date, ROUND(AVG(rating), 2) AS rating, COUNT(*) AS responses
    FROM feedback WHERE business_date BETWEEN ? AND ?${s.clause}
    GROUP BY business_date ORDER BY business_date
  `, from, to, ...s.params);
}

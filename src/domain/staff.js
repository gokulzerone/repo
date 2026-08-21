// Staffing view: who is on shift, who is missing, and what it is costing.

import { all, get, scope } from '../db/index.js';
import { addDays } from '../lib/dates.js';
import { round } from '../lib/format.js';

export function shiftCoverage(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'sr.restaurant_id');
  const sa = scope(restaurantId, 'a.restaurant_id');
  const rows = all(db, `
    SELECT sr.shift, sr.department, SUM(sr.required) AS required,
      (SELECT COUNT(*) FROM attendance a JOIN staff st ON st.id = a.staff_id
        WHERE a.business_date = ? AND a.shift = sr.shift AND st.department = sr.department
          AND a.status IN ('present', 'late')${sa.clause}) AS present,
      (SELECT COUNT(*) FROM attendance a JOIN staff st ON st.id = a.staff_id
        WHERE a.business_date = ? AND a.shift = sr.shift AND st.department = sr.department
          AND a.status IN ('absent', 'leave')${sa.clause}) AS missing
    FROM shift_requirements sr
    WHERE 1 = 1${s.clause}
    GROUP BY sr.shift, sr.department
    ORDER BY CASE sr.shift WHEN 'morning' THEN 0 ELSE 1 END, sr.department
  `, date, ...sa.params, date, ...sa.params, ...s.params);

  return rows.map((row) => ({
    ...row,
    shortfall: Math.max(0, row.required - row.present),
    status: row.present >= row.required ? 'ok' : (row.required - row.present >= 2 ? 'critical' : 'short'),
  }));
}

export function attendanceToday(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'a.restaurant_id');
  return all(db, `
    SELECT a.*, st.name, st.role, st.department, r.name AS restaurant_name
    FROM attendance a
    JOIN staff st ON st.id = a.staff_id
    JOIN restaurants r ON r.id = a.restaurant_id
    WHERE a.business_date = ?${s.clause}
    ORDER BY CASE a.status WHEN 'absent' THEN 0 WHEN 'leave' THEN 1 WHEN 'late' THEN 2 ELSE 3 END, st.department, st.name
  `, date, ...s.params);
}

export function notCheckedIn(db, { date, restaurantId = 0 } = {}) {
  return attendanceToday(db, { date, restaurantId }).filter((a) => a.status === 'absent' || a.status === 'leave');
}

export function labourSummary(db, { date, restaurantId = 0, days = 28 } = {}) {
  const s = scope(restaurantId);
  const today = get(db, `
    SELECT COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(overtime_hours), 0) AS overtime,
           COUNT(*) FILTER (WHERE status = 'late') AS late,
           COUNT(*) FILTER (WHERE status IN ('absent', 'leave')) AS absent,
           COUNT(*) AS rostered
    FROM attendance WHERE business_date = ?${s.clause}
  `, date, ...s.params);
  const baseline = get(db, `
    SELECT COALESCE(AVG(c), 0) AS cost FROM (
      SELECT business_date, SUM(cost) AS c FROM attendance
      WHERE business_date >= ? AND business_date < ?${s.clause} GROUP BY business_date
    )
  `, addDays(date, -days), date, ...s.params);
  return {
    cost: round(today.cost),
    average: round(baseline.cost),
    overtimeHours: round(today.overtime, 1),
    late: today.late,
    absent: today.absent,
    rostered: today.rostered,
    attendanceRate: today.rostered ? round(((today.rostered - today.absent) / today.rostered) * 100, 1) : 100,
  };
}

export function staffRoster(db, { restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'st.restaurant_id');
  return all(db, `
    SELECT st.*, r.name AS restaurant_name FROM staff st
    JOIN restaurants r ON r.id = st.restaurant_id
    WHERE st.active = 1${s.clause} ORDER BY st.department, st.role, st.name
  `, ...s.params);
}

/** Overtime creeping up on the same people is an early sign of understaffing. */
export function overtimeLeaders(db, { date, restaurantId = 0, days = 14, limit = 6 } = {}) {
  const s = scope(restaurantId, 'a.restaurant_id');
  return all(db, `
    SELECT st.name, st.role, st.department, ROUND(SUM(a.overtime_hours), 1) AS overtime_hours,
           ROUND(SUM(a.cost), 2) AS cost
    FROM attendance a JOIN staff st ON st.id = a.staff_id
    WHERE a.business_date > ? AND a.business_date <= ?${s.clause}
    GROUP BY st.id HAVING overtime_hours > 0 ORDER BY overtime_hours DESC LIMIT ?
  `, addDays(date, -days), date, ...s.params, limit);
}

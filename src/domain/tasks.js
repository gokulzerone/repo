// Opening and closing checklists. The restaurant head does not need to see
// every tick - they need the completion rate and the items still outstanding.

import { all, get, run, scope } from '../db/index.js';
import { round } from '../lib/format.js';

export function checklistStatus(db, { date, restaurantId = 0 } = {}) {
  const branchCount = Number(restaurantId) ? 1 : get(db, 'SELECT COUNT(*) AS n FROM restaurants').n;
  const s = scope(restaurantId, 't.restaurant_id');
  const rows = all(db, `
    SELECT c.id AS checklist_id, c.name, c.phase, c.role,
           ci.id AS item_id, ci.label, ci.sort,
           COALESCE(SUM(t.done), 0) AS done_count,
           COUNT(t.id) AS tick_count
    FROM checklists c
    JOIN checklist_items ci ON ci.checklist_id = c.id
    LEFT JOIN checklist_ticks t ON t.item_id = ci.id AND t.business_date = ?${s.clause}
    GROUP BY ci.id
    ORDER BY c.phase DESC, ci.sort
  `, date, ...s.params);

  const byPhase = new Map();
  for (const row of rows) {
    if (!byPhase.has(row.phase)) {
      byPhase.set(row.phase, { phase: row.phase, name: row.name, role: row.role, checklistId: row.checklist_id, items: [] });
    }
    byPhase.get(row.phase).items.push({
      id: row.item_id,
      label: row.label,
      done: row.done_count >= branchCount && branchCount > 0,
      doneCount: row.done_count,
      branchCount,
    });
  }

  return [...byPhase.values()].map((list) => {
    const completed = list.items.reduce((sum, i) => sum + i.doneCount, 0);
    const total = list.items.length * branchCount;
    return {
      ...list,
      completed,
      total,
      pct: total ? round((completed / total) * 100, 0) : 0,
      outstanding: list.items.filter((i) => i.doneCount < branchCount),
    };
  });
}

export function toggleChecklistItem(db, { restaurantId, date, itemId, done, by = 'Restaurant Head' }) {
  if (!restaurantId) throw new Error('Pick a branch before ticking off a task.');
  run(db, `
    INSERT INTO checklist_ticks (restaurant_id, business_date, item_id, done, done_at, done_by)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (restaurant_id, business_date, item_id)
    DO UPDATE SET done = excluded.done, done_at = excluded.done_at, done_by = excluded.done_by
  `, restaurantId, date, itemId, done ? 1 : 0, done ? `${date}T${new Date().toISOString().slice(11, 19)}` : null, done ? by : null);
  return checklistStatus(db, { date, restaurantId });
}

export function checklistHistory(db, { from, to, restaurantId = 0 } = {}) {
  const s = scope(restaurantId);
  return all(db, `
    SELECT business_date AS date,
           ROUND(100.0 * SUM(done) / COUNT(*), 0) AS pct
    FROM checklist_ticks
    WHERE business_date BETWEEN ? AND ?${s.clause}
    GROUP BY business_date ORDER BY business_date
  `, from, to, ...s.params);
}

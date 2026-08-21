// Recipe costing and menu engineering. Recipe cost is never stored: it is
// recomputed from live ingredient prices, so when chicken moves the biryani
// margin moves with it on the same day.

import { all, get, scope } from '../db/index.js';
import { addDays } from '../lib/dates.js';
import { round } from '../lib/format.js';

/** Cost of one portion, broken down by ingredient, at today's prices. */
export function recipeCost(db, menuItemId) {
  const item = get(db, 'SELECT * FROM menu_items WHERE id = ?', menuItemId);
  if (!item) return null;
  const lines = all(db, `
    SELECT ing.id, ing.name, ing.unit, ing.category, ing.unit_cost, r.qty,
           ROUND(r.qty * ing.unit_cost, 2) AS cost
    FROM recipe_items r JOIN ingredients ing ON ing.id = r.ingredient_id
    WHERE r.menu_item_id = ? ORDER BY cost DESC
  `, menuItemId);
  const cost = round(lines.reduce((sum, l) => sum + l.cost, 0), 2);
  return {
    ...item,
    lines,
    cost,
    contribution: round(item.price - cost, 2),
    foodCostPct: item.price ? round((cost / item.price) * 100, 1) : 0,
  };
}

/** Portion cost for every menu item, plus how it has moved over `days`. */
export function menuCosting(db, { date, days = 30 } = {}) {
  const rows = all(db, `
    SELECT m.id, m.name, m.category, m.price, m.active,
           ROUND(SUM(r.qty * i.unit_cost), 2) AS cost
    FROM menu_items m
    JOIN recipe_items r ON r.menu_item_id = m.id
    JOIN ingredients i ON i.id = r.ingredient_id
    GROUP BY m.id ORDER BY m.category, m.name
  `);
  const past = pastRecipeCosts(db, { date, days });
  return rows.map((row) => {
    const before = past.get(row.id);
    return {
      ...row,
      contribution: round(row.price - row.cost, 2),
      foodCostPct: round((row.cost / row.price) * 100, 1),
      costThen: before ?? null,
      costChangePct: before ? round(((row.cost - before) / before) * 100, 1) : null,
    };
  });
}

/** What the same recipes would have cost `days` ago, from price snapshots. */
function pastRecipeCosts(db, { date, days }) {
  const rows = all(db, `
    WITH snapshot AS (
      SELECT ingredient_id, price,
             ROW_NUMBER() OVER (PARTITION BY ingredient_id ORDER BY effective_on DESC, price ASC) AS rn
      FROM supplier_prices WHERE effective_on <= ?
    )
    SELECT r.menu_item_id, ROUND(SUM(r.qty * s.price), 2) AS cost
    FROM recipe_items r JOIN snapshot s ON s.ingredient_id = r.ingredient_id AND s.rn = 1
    GROUP BY r.menu_item_id
  `, addDays(date, -days));
  return new Map(rows.map((r) => [r.menu_item_id, r.cost]));
}

/** Which ingredient price moves are hurting which dishes. */
export function marginPressure(db, { date, days = 30, limit = 8 } = {}) {
  return menuCosting(db, { date, days })
    .filter((item) => item.costChangePct !== null && item.costChangePct > 1)
    .sort((a, b) => b.costChangePct - a.costChangePct)
    .slice(0, limit);
}

const CLASSES = {
  star: {
    label: 'Star', hint: 'Sells well and makes money',
    actions: ['Protect availability - never 86 this item', 'Feature it in combos and on delivery apps'],
  },
  plowhorse: {
    label: 'Review pricing', hint: 'Popular but thin margin',
    actions: ['Raise price by 5-8% and watch volume', 'Re-cost the recipe or renegotiate the main ingredient'],
  },
  puzzle: {
    label: 'Promote', hint: 'Profitable but nobody orders it',
    actions: ['Push it as the staff recommendation', 'Bundle into a combo with a Star'],
  },
  dog: {
    label: 'Consider removing', hint: 'Low sales and low margin',
    actions: ['Remove from the menu or make it a weekend special', 'Free up the prep time and fridge space'],
  },
};

/**
 * Menu engineering: popularity x profitability. Popularity uses the classic
 * 70%-of-average-share rule so that a menu of 25 items is not judged against
 * an unreachable "average".
 */
export function menuPerformance(db, { from, to, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'o.restaurant_id');
  const rows = all(db, `
    SELECT m.id, m.name, m.category, m.price,
           SUM(oi.qty) AS qty,
           ROUND(SUM(oi.line_total), 2) AS revenue,
           ROUND(SUM(oi.unit_cost * oi.qty), 2) AS cost,
           ROUND(SUM(oi.line_total - oi.unit_cost * oi.qty), 2) AS contribution
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN menu_items m ON m.id = oi.menu_item_id
    WHERE o.business_date BETWEEN ? AND ? AND o.status != 'cancelled'${s.clause}
    GROUP BY m.id
  `, from, to, ...s.params);

  if (!rows.length) return { items: [], summary: null };

  const totalQty = rows.reduce((sum, r) => sum + r.qty, 0);
  const totalRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
  const expectedShare = (1 / rows.length) * 0.7;
  const avgUnitContribution = rows.reduce((sum, r) => sum + r.contribution, 0) / totalQty;

  const items = rows.map((row) => {
    const share = row.qty / totalQty;
    const unitContribution = row.contribution / row.qty;
    const popular = share >= expectedShare;
    const profitable = unitContribution >= avgUnitContribution;
    const key = popular ? (profitable ? 'star' : 'plowhorse') : (profitable ? 'puzzle' : 'dog');
    return {
      ...row,
      share: round(share * 100, 1),
      revenueShare: round((row.revenue / totalRevenue) * 100, 1),
      unitContribution: round(unitContribution, 2),
      marginPct: round((row.contribution / row.revenue) * 100, 1),
      foodCostPct: round((row.cost / row.revenue) * 100, 1),
      popular,
      profitable,
      class: key,
      classLabel: CLASSES[key].label,
      classHint: CLASSES[key].hint,
      actions: CLASSES[key].actions,
    };
  }).sort((a, b) => b.contribution - a.contribution);

  return {
    items,
    summary: {
      totalQty,
      totalRevenue: round(totalRevenue),
      avgUnitContribution: round(avgUnitContribution, 2),
      counts: Object.fromEntries(Object.keys(CLASSES).map((k) => [k, items.filter((i) => i.class === k).length])),
    },
  };
}

/** The handful of menu decisions worth making this week. */
export function menuRecommendations(db, { from, to, restaurantId = 0, date, limit = 6 } = {}) {
  const { items } = menuPerformance(db, { from, to, restaurantId });
  const pressure = new Map(marginPressure(db, { date, limit: 50 }).map((i) => [i.id, i]));
  const out = [];

  for (const item of items) {
    if (item.class === 'plowhorse' && item.marginPct < 60) {
      const moved = pressure.get(item.id);
      out.push({
        item: item.name,
        priority: item.revenueShare,
        headline: `${item.name} is doing volume on a ${item.marginPct}% margin`,
        why: moved
          ? `Portion cost is up ${moved.costChangePct}% in 30 days while the price stayed at ₹${item.price}.`
          : `It is ${item.share}% of covers but only ${round(item.revenueShare, 1)}% of revenue.`,
        action: `Raise ${item.name} to ₹${Math.ceil((item.price * 1.06) / 5) * 5} or re-cost the recipe`,
        class: item.class,
      });
    }
    if (item.class === 'dog') {
      out.push({
        item: item.name,
        priority: 100 - item.share,
        headline: `${item.name} sells ${item.qty} portions and returns ₹${Math.round(item.unitContribution)} each`,
        why: 'Low popularity and below-average contribution - it is holding prep time and fridge space.',
        action: `Remove ${item.name} from the everyday menu or move it to a weekend special`,
        class: item.class,
      });
    }
    if (item.class === 'puzzle') {
      out.push({
        item: item.name,
        priority: item.unitContribution / 10,
        headline: `${item.name} earns ₹${Math.round(item.unitContribution)} a portion but is only ${item.share}% of covers`,
        why: 'Above-average margin, below-average popularity.',
        action: `Bundle ${item.name} with a top seller or make it the staff recommendation`,
        class: item.class,
      });
    }
  }
  return out.sort((a, b) => b.priority - a.priority).slice(0, limit);
}

export function categoryPerformance(db, { from, to, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'o.restaurant_id');
  return all(db, `
    SELECT m.category,
           SUM(oi.qty) AS qty,
           ROUND(SUM(oi.line_total), 2) AS revenue,
           ROUND(SUM(oi.line_total - oi.unit_cost * oi.qty), 2) AS contribution,
           ROUND(100.0 * SUM(oi.unit_cost * oi.qty) / SUM(oi.line_total), 1) AS food_cost_pct
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN menu_items m ON m.id = oi.menu_item_id
    WHERE o.business_date BETWEEN ? AND ? AND o.status != 'cancelled'${s.clause}
    GROUP BY m.category ORDER BY revenue DESC
  `, from, to, ...s.params);
}

// The AI restaurant manager. Questions in plain English, answers built from
// the restaurant's own operational data.
//
// The answer composer here is deterministic on purpose: every sentence it
// produces is traceable to a number in the database, and it works with no
// external service. `buildContextPack` is the seam where a hosted model can be
// layered on top - it returns the same facts the composer uses, ready to be
// handed to an LLM for freer phrasing.

import { all, get, run } from '../db/index.js';
import { addDays, prettyDate, weekday } from '../lib/dates.js';
import { pct, round, rupees, titleCase } from '../lib/format.js';
import {
  salesSummary, sameWeekdayAverage, comparisons, salesByBranch, salesByChannel,
  healthScore, getTargets, listRestaurants, currentBusinessDate,
} from './metrics.js';
import { stockStatus, stockoutRisks } from './inventory.js';
import { priceMovements, supplierComparison, supplierReliability, payables } from './purchasing.js';
import { wastageSummary, topWastage, wastageByReason } from './wastage.js';
import { menuPerformance, menuRecommendations, marginPressure } from './menu.js';
import { shiftCoverage, labourSummary } from './staff.js';
import { feedbackSummary, complaintTrends } from './customers.js';
import { buildAlerts, todaysPriorities } from './alerts.js';

// Intent keywords, ordered specific first. Multi-word phrases count double,
// because "food cost" is a much stronger signal than "cost".
const INTENTS = [
  { key: 'focus', words: ['focus', 'attention', 'priorit', 'what should i do', 'handle today'] },
  { key: 'profit', words: ['profit', 'margin', 'contribution', 'making money', 'bottom line'] },
  { key: 'foodcost', words: ['food cost', 'cogs', 'cost of food', 'ingredient cost', 'cost has gone up', 'costs increased'] },
  { key: 'purchase', words: ['purchase', 'buy', 'order tomorrow', 'reorder', 'indent', 'procure'] },
  { key: 'inventory', words: ['stock', 'inventory', 'run out', 'running out', 'do we have', 'left in the'] },
  { key: 'menu', words: ['dish', 'menu', 'remove', 'item sell', 'best seller', 'selling'] },
  { key: 'supplier', words: ['supplier', 'vendor', 'expensive', 'price increase', 'negotiat'] },
  { key: 'wastage', words: ['waste', 'wastage', 'spoil', 'throw away'] },
  { key: 'branch', words: ['branch', 'outlet', 'location', 'store', 'performing best', 'best performing'] },
  { key: 'staff', words: ['staff', 'people', 'labour', 'labor', 'shift', 'attendance', 'kitchen team'] },
  { key: 'customer', words: ['customer', 'complaint', 'review', 'rating', 'feedback'] },
  { key: 'sales', words: ['sales', 'revenue', 'turnover', 'orders', 'average order'] },
  { key: 'today', words: ['how are we doing', 'how is the day', 'business today', 'going today', 'good day', 'today'] },
];

export function detectIntent(question) {
  const q = String(question ?? '').toLowerCase();
  let best = { key: 'today', score: 0 };
  for (const intent of INTENTS) {
    const score = intent.words.reduce(
      (sum, word) => (q.includes(word) ? sum + word.length * (word.includes(' ') ? 2 : 1) : sum),
      0,
    );
    if (score > best.score) best = { key: intent.key, score };
  }
  return best.key;
}

function scopeLabel(db, restaurantId) {
  if (!Number(restaurantId)) return 'across all branches';
  const branch = get(db, 'SELECT name FROM restaurants WHERE id = ?', Number(restaurantId));
  return `at ${branch?.name ?? 'this branch'}`;
}

// ------------------------------------------------------------------ answers

const HANDLERS = {
  today(db, ctx) {
    const { date, restaurantId } = ctx;
    const cmp = comparisons(db, { date, restaurantId, untilHour: ctx.untilHour });
    const health = healthScore(db, { date, restaurantId, untilHour: ctx.untilHour });
    const waste = wastageSummary(db, { date, restaurantId });
    const targets = getTargets(db, restaurantId);
    const t = cmp.today;
    const weekdayLine = cmp.weekdayAvg
      ? `${pct(cmp.weekdayAvg.netChange, { sign: true })} against your average ${weekday(date)}`
      : `${pct(cmp.yesterday.netChange, { sign: true })} against yesterday`;

    const paragraphs = [
      `Sales are ${rupees(t.net)} from ${t.orders} orders ${scopeLabel(db, restaurantId)}, ${weekdayLine}. `
      + `Average order value is ${rupees(t.aov)}.`,
      `Food cost is running at ${t.foodCostPct}% against a ${round(targets.food_cost_pct, 1)}% target and labour at ${t.labourPct}%. `
      + `Wastage is ${rupees(waste.value)}, ${pct(waste.changePct, { sign: true, decimals: 0 })} against normal.`,
    ];
    const worst = health.components[0];
    paragraphs.push(`Overall health is ${health.score}/100. The weakest part today is ${worst.label.toLowerCase()} - ${worst.detail}.`);
    return {
      headline: `${rupees(t.net)} today, health ${health.score}/100`,
      paragraphs,
      bullets: todaysPriorities(db, { date, restaurantId, untilHour: ctx.untilHour, limit: 3 })
        .map((p) => `${p.headline} - ${p.actionLabel}`),
      data: { summary: t, health, comparisons: cmp },
      links: [{ label: 'Open the dashboard', href: '/' }],
    };
  },

  focus(db, ctx) {
    const priorities = todaysPriorities(db, { ...ctx, limit: 5 });
    const alerts = buildAlerts(db, ctx);
    return {
      headline: `${alerts.counts.critical} critical, ${alerts.counts.warning} to review`,
      paragraphs: [
        priorities.length
          ? `Here is what is worth your time today, biggest first. Together they account for about ${rupees(priorities.reduce((s, p) => s + p.impact, 0))} of exposure.`
          : 'Nothing is flagged right now - the restaurant is running inside its normal ranges.',
      ],
      bullets: priorities.map((p) => `${p.headline}. ${p.why}`),
      data: { priorities },
      links: priorities.slice(0, 3).map((p) => ({ label: p.actionLabel, href: p.href })),
    };
  },

  profit(db, ctx) {
    const { date, restaurantId } = ctx;
    const thisWeek = weekTotals(db, { from: addDays(date, -6), to: date, restaurantId });
    const lastWeek = weekTotals(db, { from: addDays(date, -13), to: addDays(date, -7), restaurantId });
    const drivers = [];
    const delta = (key) => round(thisWeek[key] - lastWeek[key]);
    if (Math.abs(delta('cogs')) > 1) drivers.push(`cost of food sold ${delta('cogs') > 0 ? 'up' : 'down'} ${rupees(Math.abs(delta('cogs')))}`);
    if (Math.abs(delta('labour')) > 1) drivers.push(`labour ${delta('labour') > 0 ? 'up' : 'down'} ${rupees(Math.abs(delta('labour')))}`);
    if (Math.abs(delta('wastage')) > 1) drivers.push(`wastage ${delta('wastage') > 0 ? 'up' : 'down'} ${rupees(Math.abs(delta('wastage')))}`);
    if (Math.abs(delta('commission')) > 1) drivers.push(`delivery commission ${delta('commission') > 0 ? 'up' : 'down'} ${rupees(Math.abs(delta('commission')))}`);
    if (Math.abs(delta('discount')) > 1) drivers.push(`discounts ${delta('discount') > 0 ? 'up' : 'down'} ${rupees(Math.abs(delta('discount')))}`);

    return {
      headline: `Contribution ${rupees(thisWeek.contribution)} this week against ${rupees(lastWeek.contribution)} last week`,
      paragraphs: [
        `Net sales were ${rupees(thisWeek.net)} against ${rupees(lastWeek.net)} last week, `
        + `and what is left after food, labour, wastage and commission is ${rupees(thisWeek.contribution)} `
        + `(${round((thisWeek.contribution / thisWeek.net) * 100, 1)}% of sales against ${round((lastWeek.contribution / lastWeek.net) * 100, 1)}%).`,
        drivers.length ? `The movement is mostly ${drivers.slice(0, 3).join(', ')}.` : 'Cost lines are broadly flat week on week.',
      ],
      bullets: marginPressure(db, { date, limit: 3 }).map((m) => `${m.name}: portion cost ${pct(m.costChangePct, { sign: true })} in 30 days, now ${rupees(m.cost)} against a ${rupees(m.price)} price`),
      data: { thisWeek, lastWeek },
      links: [{ label: 'Open reports', href: '/reports' }],
    };
  },

  foodcost(db, ctx) {
    const { date, restaurantId } = ctx;
    const today = salesSummary(db, { date, restaurantId, untilHour: ctx.untilHour });
    const targets = getTargets(db, restaurantId);
    const movers = priceMovements(db, { date, days: 30, minPct: 4, perIngredient: true }).filter((m) => m.change_pct > 0).slice(0, 4);
    const pressure = marginPressure(db, { date, limit: 3 });
    return {
      headline: `Food cost is ${today.foodCostPct}% against a ${round(targets.food_cost_pct, 1)}% target`,
      paragraphs: [
        `Cost of food sold today is ${rupees(today.cogs)} on ${rupees(today.net)} of net sales.`,
        movers.length
          ? `The pressure is coming from ingredient prices: ${movers.map((m) => `${m.name} ${pct(m.change_pct, { sign: true, decimals: 0 })}`).join(', ')} over 30 days.`
          : 'Ingredient prices are stable, so the movement is coming from menu mix or portioning.',
      ],
      bullets: pressure.map((p) => `${p.name}: portion cost now ${rupees(p.cost)} (${p.foodCostPct}% of the ${rupees(p.price)} price)`),
      data: { today, movers, pressure },
      links: [{ label: 'Recipe costing', href: '/menu?view=costing' }, { label: 'Supplier prices', href: '/purchasing?view=intelligence' }],
    };
  },

  purchase(db, ctx) {
    const { date, restaurantId } = ctx;
    const risks = stockoutRisks(db, { date, restaurantId, withinDays: 3 });
    const value = round(risks.reduce((sum, r) => sum + r.suggestedOrder * r.unitCost, 0));
    return {
      headline: risks.length ? `${risks.length} items need ordering, about ${rupees(value)}` : 'Nothing needs ordering today',
      paragraphs: [
        risks.length
          ? `Based on the last 14 days of consumption, these items will not last through the next three days of service.`
          : 'Every ingredient has more than three days of cover at current consumption.',
      ],
      bullets: risks.slice(0, 8).map((r) => `${r.name}: ${r.qty} ${r.unit} left, ${r.dailyUsage} ${r.unit}/day - order ${r.suggestedOrder} ${r.unit} (${rupees(r.suggestedOrder * r.unitCost)})`),
      data: { risks },
      links: [{ label: 'Open inventory', href: '/inventory' }],
    };
  },

  inventory(db, ctx) {
    const { date, restaurantId, question } = ctx;
    const items = stockStatus(db, { date, restaurantId });
    const named = items.find((i) => String(question ?? '').toLowerCase().includes(i.name.toLowerCase()));
    if (named) {
      return {
        headline: `${named.name}: ${named.qty} ${named.unit} on hand`,
        paragraphs: [
          `Average use is ${named.dailyUsage} ${named.unit} a day, which is ${named.daysCover ?? 'plenty of'} days of cover`
          + `${named.onOrder ? `, with ${named.onOrder} ${named.unit} already on order` : ''}.`
          + (named.daysCover !== null && named.daysCover < 1
            ? ' At this rate it runs out during today\'s service.'
            : (named.runsOutOn ? ` At this rate it runs out on ${prettyDate(named.runsOutOn)}.` : '')),
          `Reorder level is ${named.minStock} ${named.unit} and par is ${named.maxStock} ${named.unit}, so the suggested order is ${named.suggestedOrder} ${named.unit}.`,
        ],
        bullets: [],
        data: { item: named },
        links: [{ label: `Order ${named.name}`, href: `/inventory/${named.id}/reorder?restaurant=${Number(restaurantId) || 1}` }],
      };
    }
    const low = items.filter((i) => i.qty < i.minStock);
    return {
      headline: `${low.length} items below reorder level`,
      paragraphs: [`Stock on hand is worth ${rupees(items.reduce((sum, i) => sum + i.value, 0))} ${scopeLabel(db, restaurantId)}.`],
      bullets: low.slice(0, 8).map((i) => `${i.name}: ${i.qty} ${i.unit} against a ${i.minStock} ${i.unit} reorder level`),
      data: { low },
      links: [{ label: 'Open inventory', href: '/inventory' }],
    };
  },

  menu(db, ctx) {
    const { date, restaurantId } = ctx;
    const from = addDays(date, -27);
    const { items, summary } = menuPerformance(db, { from, to: date, restaurantId });
    const recommendations = menuRecommendations(db, { from, to: date, restaurantId, date, limit: 5 });
    const dogs = items.filter((i) => i.class === 'dog');
    return {
      headline: `${summary.counts.star} stars, ${summary.counts.plowhorse} to reprice, ${summary.counts.dog} to drop`,
      paragraphs: [
        `Over the last four weeks the menu sold ${summary.totalQty} portions worth ${rupees(summary.totalRevenue)}.`,
        dogs.length
          ? `${dogs.map((d) => d.name).join(', ')} ${dogs.length === 1 ? 'is' : 'are'} below average on both popularity and margin - those are the removal candidates.`
          : 'Nothing on the menu is failing on both popularity and margin.',
      ],
      bullets: recommendations.map((r) => `${r.headline}. ${r.action}.`),
      data: { items: items.slice(0, 10), summary },
      links: [{ label: 'Menu performance', href: '/menu' }],
    };
  },

  supplier(db, ctx) {
    const { date, restaurantId } = ctx;
    const movers = priceMovements(db, { date, days: 30, minPct: 5 }).filter((m) => m.change_pct > 0);
    const comparison = supplierComparison(db, { date }).slice(0, 4);
    const reliability = supplierReliability(db, { date, restaurantId }).filter((s) => s.late > 0);
    const bills = payables(db, { date, restaurantId });
    return {
      headline: movers.length ? `${movers[0].supplier_name} has raised ${movers[0].name} by ${pct(movers[0].change_pct, { sign: true, decimals: 0 })}` : 'Supplier prices are stable',
      paragraphs: [
        movers.length
          ? `Over 30 days: ${movers.slice(0, 4).map((m) => `${m.name} ${pct(m.change_pct, { sign: true, decimals: 0 })} (${m.supplier_name})`).join(', ')}.`
          : 'No supplier has moved a price by more than 5% in the last 30 days.',
        bills.overdueTotal ? `You also have ${rupees(bills.overdueTotal)} overdue across ${bills.overdue.length} invoices, which is the fastest way to lose a good price.` : 'All supplier invoices are inside their terms.',
      ],
      bullets: [
        ...comparison.map((c) => `${c.name}: ${c.cheapest_supplier} is ${rupees(c.gap)}/${c.unit} cheaper than ${c.dearest_supplier} (${c.gap_pct}%)`),
        ...reliability.map((r) => `${r.supplier_name} delivered late ${r.late} of ${r.deliveries} times this month`),
      ],
      data: { movers, comparison, reliability },
      links: [{ label: 'Supplier intelligence', href: '/purchasing?view=intelligence' }],
    };
  },

  wastage(db, ctx) {
    const { date, restaurantId } = ctx;
    const summary = wastageSummary(db, { date, restaurantId });
    const monthFrom = addDays(date, -29);
    const monthTotal = get(db, `
      SELECT COALESCE(SUM(value), 0) AS value FROM wastage
      WHERE business_date BETWEEN ? AND ?${Number(restaurantId) ? ' AND restaurant_id = ' + Number(restaurantId) : ''}
    `, monthFrom, date).value;
    const reasons = wastageByReason(db, { from: monthFrom, to: date, restaurantId });
    return {
      headline: `${rupees(summary.value)} wasted today, ${rupees(monthTotal)} in 30 days`,
      paragraphs: [
        `Today is ${pct(summary.changePct, { sign: true, decimals: 0 })} against a normal day of ${rupees(summary.average)}, and ${summary.pctOfSales}% of net sales.`,
        reasons.length ? `Over the month the biggest reason is ${titleCase(reasons[0].reason).toLowerCase()} at ${rupees(reasons[0].value)}.` : '',
      ].filter(Boolean),
      bullets: topWastage(db, { date, restaurantId, limit: 5 }).map((t) => `${t.name}: ${round(t.qty, 1)} ${t.unit} worth ${rupees(t.value)} (${t.reasons})`),
      data: { summary, reasons },
      links: [{ label: 'Wastage log', href: '/wastage' }],
    };
  },

  branch(db, ctx) {
    const { date } = ctx;
    const from = addDays(date, -6);
    const rows = salesByBranch(db, { from, to: date });
    const best = rows[0];
    return {
      headline: best ? `${best.name} leads with ${rupees(best.net)} this week` : 'No branch data yet',
      paragraphs: [
        `Seven days to ${prettyDate(date)}, ranked by net sales. Food cost and average order value tell you whether the volume is worth having.`,
      ],
      bullets: rows.map((r) => `${r.name}: ${rupees(r.net)} from ${r.orders} orders, AOV ${rupees(r.aov)}, food cost ${r.food_cost_pct}%`),
      data: { rows },
      links: [{ label: 'Branch comparison', href: '/reports?view=branches' }],
    };
  },

  staff(db, ctx) {
    const { date, restaurantId } = ctx;
    const coverage = shiftCoverage(db, { date, restaurantId });
    const labour = labourSummary(db, { date, restaurantId });
    const short = coverage.filter((c) => c.shortfall > 0);
    return {
      headline: short.length ? `${short.length} shift${short.length === 1 ? '' : 's'} short-handed today` : 'Every shift is fully staffed today',
      paragraphs: [
        `Wage cost today is ${rupees(labour.cost)} against a ${rupees(labour.average)} daily average, including ${labour.overtimeHours} overtime hours.`,
        `${labour.rostered - labour.absent} of ${labour.rostered} rostered staff turned up, ${labour.late} of them late.`,
      ],
      bullets: coverage.map((c) => `${titleCase(c.shift)} ${c.department}: ${c.present}/${c.required}${c.shortfall ? ` - short by ${c.shortfall}` : ''}`),
      data: { coverage, labour },
      links: [{ label: 'Staff and shifts', href: '/staff' }],
    };
  },

  customer(db, ctx) {
    const { date, restaurantId } = ctx;
    const summary = feedbackSummary(db, { date, restaurantId });
    const trends = complaintTrends(db, { date, restaurantId });
    const worst = trends[0];
    return {
      headline: `${summary.rating}★ today from ${summary.responses} responses`,
      paragraphs: [
        `The 4-week average is ${summary.ratingTrailing}★. ${summary.complaints} complaints came in today and ${summary.openComplaints} are still open.`,
        worst ? `The most common theme this week is ${titleCase(worst.topic).toLowerCase()} - ${worst.count} complaints, ${worst.shareOfComplaints}% of everything raised, ${pct(worst.changePct, { sign: true, decimals: 0 })} against last week.` : '',
      ].filter(Boolean),
      bullets: trends.map((t) => `${titleCase(t.topic)}: ${t.count} this week against ${t.previous} last week`),
      data: { summary, trends },
      links: [{ label: 'Customer experience', href: '/customers' }],
    };
  },

  sales(db, ctx) {
    const { date, restaurantId } = ctx;
    const cmp = comparisons(db, { date, restaurantId, untilHour: ctx.untilHour });
    const channels = salesByChannel(db, { from: date, to: date, restaurantId });
    const t = cmp.today;
    return {
      headline: `${rupees(t.net)} from ${t.orders} orders`,
      paragraphs: [
        `Gross ${rupees(t.gross)} less ${rupees(t.discount)} of discounts. Average order value ${rupees(t.aov)}.`,
        `Against yesterday ${pct(cmp.yesterday.netChange, { sign: true })}, against the same day last week ${pct(cmp.lastWeek.netChange, { sign: true })}`
        + (cmp.weekdayAvg ? `, against your average ${weekday(date)} ${pct(cmp.weekdayAvg.netChange, { sign: true })}.` : '.'),
      ],
      bullets: channels.map((c) => `${titleCase(c.channel)}: ${c.orders} orders, ${rupees(c.net)}, AOV ${rupees(c.aov)}${c.commission ? `, commission ${rupees(c.commission)}` : ''}`),
      data: { comparisons: cmp, channels },
      links: [{ label: 'Sales detail', href: '/sales' }],
    };
  },
};

export function answerQuestion(db, { question, restaurantId = 0, date, untilHour = 23, log = true } = {}) {
  const businessDate = date ?? currentBusinessDate(db);
  const intent = detectIntent(question);
  const ctx = { date: businessDate, restaurantId, untilHour, question };
  const handler = HANDLERS[intent] ?? HANDLERS.today;
  const answer = handler(db, ctx);

  if (log) {
    run(db, 'INSERT INTO assistant_log (restaurant_id, asked_at, question, intent) VALUES (?, ?, ?, ?)',
      Number(restaurantId) || null, new Date().toISOString(), String(question ?? ''), intent);
  }

  return {
    question: String(question ?? ''),
    intent,
    date: businessDate,
    ...answer,
    followUps: FOLLOW_UPS[intent] ?? FOLLOW_UPS.today,
  };
}

const FOLLOW_UPS = {
  today: ['What should I focus on today?', 'Why has food cost increased?', 'How much did we waste today?'],
  focus: ['What should I purchase tomorrow?', 'How are we doing today?'],
  profit: ['Why has food cost increased?', 'Which dishes should I remove?'],
  foodcost: ['Which supplier is becoming expensive?', 'Which dishes should I remove?'],
  purchase: ['Which supplier is becoming expensive?', 'How much chicken do we have?'],
  inventory: ['What should I purchase tomorrow?', 'How much did we waste today?'],
  menu: ['Why has food cost increased?', 'Which branch is performing best?'],
  supplier: ['What should I purchase tomorrow?', 'Why has food cost increased?'],
  wastage: ['What should I focus on today?', 'How are we doing today?'],
  branch: ['How are we doing today?', 'Which dishes should I remove?'],
  staff: ['What should I focus on today?', 'How are we doing today?'],
  customer: ['What should I focus on today?', 'How are we doing today?'],
  sales: ['Why is profit down this week?', 'Which branch is performing best?'],
};

export const SUGGESTED_QUESTIONS = [
  'How are we doing today?',
  'What should I focus on today?',
  'Why is profit down this week?',
  'What should I purchase tomorrow?',
  'Why has food cost increased?',
  'Which dishes should I remove?',
  'Which supplier is becoming expensive?',
  'How much food did we waste this month?',
  'Which branch is performing best?',
];

function weekTotals(db, { from, to, restaurantId }) {
  const clause = Number(restaurantId) ? ' AND restaurant_id = ' + Number(restaurantId) : '';
  const orders = get(db, `
    SELECT COALESCE(SUM(net), 0) AS net, COALESCE(SUM(cogs), 0) AS cogs,
           COALESCE(SUM(commission), 0) AS commission, COALESCE(SUM(discount), 0) AS discount,
           COUNT(*) AS orders
    FROM orders WHERE business_date BETWEEN ? AND ? AND status != 'cancelled'${clause}
  `, from, to);
  const labour = get(db, `SELECT COALESCE(SUM(cost), 0) AS cost FROM attendance WHERE business_date BETWEEN ? AND ?${clause}`, from, to);
  const wastage = get(db, `SELECT COALESCE(SUM(value), 0) AS value FROM wastage WHERE business_date BETWEEN ? AND ?${clause}`, from, to);
  return {
    net: round(orders.net),
    cogs: round(orders.cogs),
    commission: round(orders.commission),
    discount: round(orders.discount),
    orders: orders.orders,
    labour: round(labour.cost),
    wastage: round(wastage.value),
    contribution: round(orders.net - orders.cogs - labour.cost - wastage.value - orders.commission),
  };
}

/**
 * Everything the composer used, in one object. This is the hand-off point for
 * a hosted model: pass it as context alongside the question and let the model
 * do the phrasing, with the guarantee that every number came from the database.
 */
export function buildContextPack(db, { date, restaurantId = 0, untilHour = 23 } = {}) {
  const businessDate = date ?? currentBusinessDate(db);
  const args = { date: businessDate, restaurantId, untilHour };
  return {
    generatedAt: new Date().toISOString(),
    businessDate,
    restaurants: listRestaurants(db),
    scope: Number(restaurantId) || 'all',
    targets: getTargets(db, restaurantId),
    sales: salesSummary(db, args),
    comparison: sameWeekdayAverage(db, args),
    health: healthScore(db, args),
    alerts: buildAlerts(db, args).all.map(({ key, severity, title, why, impact }) => ({ key, severity, title, why, impact })),
    priorities: todaysPriorities(db, args),
    stockRisks: stockoutRisks(db, { date: businessDate, restaurantId, withinDays: 3 }),
    wastage: wastageSummary(db, args),
    labour: labourSummary(db, args),
    customers: feedbackSummary(db, args),
    priceMovements: priceMovements(db, { date: businessDate, days: 30, minPct: 4, perIngredient: true }),
  };
}

/** Product KPI: what the restaurant head is actually asking the assistant. */
export function assistantUsage(db, { date, days = 14 } = {}) {
  return {
    total: get(db, 'SELECT COUNT(*) AS n FROM assistant_log').n,
    byIntent: all(db, `
      SELECT intent, COUNT(*) AS n FROM assistant_log
      WHERE asked_at >= ? GROUP BY intent ORDER BY n DESC
    `, `${addDays(date, -days)}T00:00:00.000Z`),
  };
}

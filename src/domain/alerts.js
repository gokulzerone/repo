// The exception engine. This is the product: instead of 50 metrics, work out
// what is actually wrong today, explain why, put a number on it, and attach
// the one action that fixes it.
//
// Every alert carries: detect (title) -> explain (why) -> recommend (action).

import { all, get, run, scope } from '../db/index.js';
import { addDays, prettyDate } from '../lib/dates.js';
import { change, round, rupees, rupeesShort, titleCase, pct } from '../lib/format.js';
import { salesSummary, sameWeekdayAverage, healthScore, getTargets, listRestaurants, labourCost } from './metrics.js';
import { stockStatus, expiringSoon, inventoryVariance } from './inventory.js';
import { payables, pendingApprovals, priceMovements } from './purchasing.js';
import { wastageSummary, topWastage } from './wastage.js';
import { shiftCoverage, notCheckedIn } from './staff.js';
import { feedbackSummary, complaintTrends, openComplaints } from './customers.js';
import { checklistStatus } from './tasks.js';

const SEVERITY_RANK = { critical: 0, warning: 1, good: 2 };

function alert(spec) {
  return {
    severity: 'warning',
    domain: 'operations',
    impact: 0,
    evidence: [],
    ...spec,
  };
}

/** Inventory and staffing are branch-level problems even in the group view. */
function branchesInScope(db, restaurantId) {
  const all_ = listRestaurants(db);
  return Number(restaurantId) ? all_.filter((r) => r.id === Number(restaurantId)) : all_;
}

function branchPrefix(branch, multi) {
  return multi ? `${branch.name}: ` : '';
}

// ------------------------------------------------------------- inventory

function inventoryAlerts(db, { date, restaurantId }) {
  const branches = branchesInScope(db, restaurantId);
  const multi = branches.length > 1;
  const out = [];

  for (const branch of branches) {
    const items = stockStatus(db, { date, restaurantId: branch.id });
    const pending = pendingApprovals(db, { restaurantId: branch.id });

    for (const item of items) {
      if (!item.dailyUsage || item.coverWithOrder === null) continue;
      const blockingPo = pending.find((po) => po.id && poContains(db, po.id, item.id));
      // Worth raising if cover is thin, or if the only thing standing between
      // the kitchen and an empty fridge is a purchase order nobody approved.
      const dependsOnApproval = item.daysCover < 1.2 && Boolean(blockingPo);
      if (item.coverWithOrder > 2 && !dependsOnApproval) continue;

      const dailyValue = round(item.dailyUsage * item.unitCost);
      const severity = item.coverWithOrder < 1 ? 'critical' : 'warning';
      const runsOut = dependsOnApproval
        ? 'today unless the pending order is approved'
        : (item.daysCover < 1 ? 'during today\'s service' : `on ${prettyDate(item.runsOutOn)}`);

      out.push(alert({
        key: `stock:${branch.id}:${item.id}`,
        severity,
        domain: 'inventory',
        restaurantId: branch.id,
        title: `${branchPrefix(branch, multi)}${item.name} runs out ${runsOut}`,
        why: `${item.qty} ${item.unit} on hand against ${item.dailyUsage} ${item.unit} a day of use`
          + (item.onOrder ? `, with ${item.onOrder} ${item.unit} on order` : ' and nothing on order')
          + `. That is ${item.coverWithOrder} days of cover.`,
        impact: dailyValue,
        evidence: [
          { label: 'On hand', value: `${item.qty} ${item.unit}` },
          { label: 'Daily use', value: `${item.dailyUsage} ${item.unit}` },
          { label: 'Cover', value: `${item.coverWithOrder} days` },
          { label: 'Reorder level', value: `${item.minStock} ${item.unit}` },
        ],
        action: blockingPo
          ? { label: `Approve ${rupeesShort(blockingPo.total)} purchase order`, href: `/purchasing/${blockingPo.id}` }
          : { label: 'Create purchase order', href: `/inventory/${item.id}/reorder?restaurant=${branch.id}` },
      }));
    }

    // Stock reaching its expiry date is only a problem to the extent the
    // kitchen cannot get through it in the time left.
    const usageByName = new Map(items.map((i) => [i.name, i.dailyUsage]));
    const expiring = expiringSoon(db, { date, restaurantId: branch.id, withinDays: 1 })
      .map((batch) => {
        const daily = usageByName.get(batch.name) ?? 0;
        const atRisk = Math.max(0, batch.qty - daily * Math.max(0.5, batch.daysLeft));
        return { ...batch, atRisk: round(atRisk, 2), value: round(atRisk * batch.unit_cost) };
      })
      .filter((batch) => batch.value > 500);
    const expiringValue = round(expiring.reduce((sum, b) => sum + b.value, 0));
    if (expiring.length) {
      out.push(alert({
        key: `expiry:${branch.id}`,
        severity: expiringValue > 4000 ? 'critical' : 'warning',
        domain: 'inventory',
        restaurantId: branch.id,
        title: `${branchPrefix(branch, multi)}${rupees(expiringValue)} of stock expires within a day`,
        why: `${expiring.length} batch${expiring.length === 1 ? '' : 'es'} will expire faster than the kitchen can use them: ${expiring.slice(0, 3).map((b) => `${b.name} (${round(b.atRisk, 1)} ${b.unit} surplus)`).join(', ')}.`,
        impact: expiringValue,
        evidence: expiring.slice(0, 4).map((b) => ({ label: b.name, value: `${round(b.atRisk, 1)} ${b.unit} at risk · ${rupees(b.value)}` })),
        action: { label: 'Plan today\'s specials around it', href: `/inventory?restaurant=${branch.id}&filter=expiring` },
      }));
    }

    const variance = inventoryVariance(db, { date, restaurantId: branch.id, days: 14 })
      .filter((v) => v.variance_pct >= 3 && v.variance_value > 2500);
    if (variance.length) {
      const worst = variance[0];
      out.push(alert({
        key: `variance:${branch.id}:${worst.name}`,
        severity: 'warning',
        domain: 'inventory',
        restaurantId: branch.id,
        title: `${branchPrefix(branch, multi)}${worst.name} usage is ${pct(worst.variance_pct, { sign: true })} above recipe`,
        why: `Over 14 days the kitchen issued ${worst.counted} ${worst.unit} against a recipe requirement of ${worst.theoretical} ${worst.unit} - ${rupees(worst.variance_value)} of unexplained consumption.`,
        impact: round(worst.variance_value),
        evidence: variance.slice(0, 3).map((v) => ({ label: v.name, value: `${pct(v.variance_pct, { sign: true })} · ${rupees(v.variance_value)}` })),
        action: { label: 'Review portioning and recipe', href: `/inventory?restaurant=${branch.id}&filter=variance` },
      }));
    }
  }
  return out;
}

function poContains(db, poId, ingredientId) {
  return Boolean(get(db, 'SELECT 1 AS x FROM purchase_order_items WHERE po_id = ? AND ingredient_id = ?', poId, ingredientId));
}

// ------------------------------------------------------------- money

function financialAlerts(db, { date, restaurantId, untilHour }) {
  const out = [];
  const today = salesSummary(db, { date, restaurantId, untilHour });
  const targets = getTargets(db, restaurantId);
  const benchmark = sameWeekdayAverage(db, { date, restaurantId, untilHour });

  if (benchmark && benchmark.net) {
    const delta = change(benchmark.net, today.net);
    if (delta <= -8) {
      out.push(alert({
        key: 'sales:below',
        severity: delta <= -15 ? 'critical' : 'warning',
        domain: 'sales',
        title: `Sales are ${pct(delta, { sign: true })} against a normal ${benchmark.weekday}`,
        why: `${rupees(today.net)} so far against ${rupees(benchmark.net)} on the last ${benchmark.weeks} ${benchmark.weekday}s, on ${today.orders} orders versus ${benchmark.orders}.`,
        impact: round(benchmark.net - today.net),
        evidence: [
          { label: 'Today', value: rupees(today.net) },
          { label: `${benchmark.weekday} average`, value: rupees(benchmark.net) },
          { label: 'Orders', value: `${today.orders} vs ${benchmark.orders}` },
          { label: 'Average order', value: `${rupees(today.aov)} vs ${rupees(benchmark.aov)}` },
        ],
        action: { label: 'Open sales breakdown', href: '/sales' },
      }));
    } else if (delta >= 5) {
      out.push(alert({
        key: 'sales:above',
        severity: 'good',
        domain: 'sales',
        title: `Sales are ${pct(delta, { sign: true })} above a normal ${benchmark.weekday}`,
        why: `${rupees(today.net)} on ${today.orders} orders, against a ${benchmark.weekday} average of ${rupees(benchmark.net)}.`,
        impact: round(today.net - benchmark.net),
        evidence: [
          { label: 'Today', value: rupees(today.net) },
          { label: `${benchmark.weekday} average`, value: rupees(benchmark.net) },
        ],
        action: { label: 'See what is selling', href: '/menu' },
      }));
    }
  }

  if (today.net && today.foodCostPct > targets.food_cost_pct) {
    const gap = round(today.foodCostPct - targets.food_cost_pct, 1);
    const movers = priceMovements(db, { date, days: 30, minPct: 5, perIngredient: true })
      .filter((m) => m.change_pct > 0).slice(0, 3);
    out.push(alert({
      key: 'cost:food',
      severity: gap >= 3 ? 'critical' : 'warning',
      domain: 'cost',
      title: `Food cost is ${today.foodCostPct}% against a ${round(targets.food_cost_pct, 1)}% target`,
      why: movers.length
        ? `Ingredient prices are moving: ${movers.map((m) => `${m.name} ${pct(m.change_pct, { sign: true, decimals: 0 })}`).join(', ')} over 30 days.`
        : 'Cost of food sold is running ahead of target for the menu mix being sold.',
      impact: round((gap / 100) * today.net),
      evidence: [
        { label: 'Cost of food sold', value: rupees(today.cogs) },
        { label: 'Food revenue', value: rupees(today.net) },
        { label: 'Gap to target', value: `${pct(gap, { sign: true })} · ${rupees((gap / 100) * today.net)}` },
      ],
      action: { label: 'Review recipe costs', href: '/menu?view=costing' },
    }));
  }

  if (today.net && today.labourPct > targets.labour_cost_pct + 0.5) {
    const gap = round(today.labourPct - targets.labour_cost_pct, 1);
    const labour = labourCost(db, { date, restaurantId });
    out.push(alert({
      key: 'cost:labour',
      severity: gap >= 3 ? 'critical' : 'warning',
      domain: 'cost',
      title: `Labour cost is ${today.labourPct}% of sales`,
      why: `${rupees(today.labour)} of wages including ${round(labour.overtime, 1)} overtime hours, against a ${round(targets.labour_cost_pct, 1)}% target.`,
      impact: round((gap / 100) * today.net),
      evidence: [
        { label: 'Wage cost', value: rupees(today.labour) },
        { label: 'Overtime', value: `${round(labour.overtime, 1)} hrs` },
        { label: 'Gap to target', value: rupees((gap / 100) * today.net) },
      ],
      action: { label: 'Review shift plan', href: '/staff' },
    }));
  }

  const waste = wastageSummary(db, { date, restaurantId });
  if (waste.average && waste.changePct >= 25) {
    const top = topWastage(db, { date, restaurantId, limit: 3 });
    out.push(alert({
      key: 'wastage:spike',
      severity: waste.changePct >= 45 ? 'critical' : 'warning',
      domain: 'cost',
      title: `Wastage is ${pct(waste.changePct, { sign: true, decimals: 0 })} above normal at ${rupees(waste.value)}`,
      why: top.length
        ? `Biggest contributors: ${top.map((t) => `${t.name} ${rupees(t.value)}`).join(', ')}. Normal for this restaurant is ${rupees(waste.average)} a day.`
        : `Normal is ${rupees(waste.average)} a day.`,
      impact: round(waste.value - waste.average),
      evidence: top.map((t) => ({ label: t.name, value: `${round(t.qty, 1)} ${t.unit} · ${rupees(t.value)}` })),
      action: { label: 'Investigate wastage', href: '/wastage' },
    }));
  }

  const cash = get(db, `
    SELECT COALESCE(SUM(variance), 0) AS variance FROM cash_recon WHERE business_date = ?${scope(restaurantId).clause}
  `, date, ...scope(restaurantId).params);
  if (Math.abs(cash.variance) >= 500) {
    out.push(alert({
      key: 'cash:variance',
      severity: Math.abs(cash.variance) >= 2000 ? 'critical' : 'warning',
      domain: 'cash',
      title: `${rupees(Math.abs(cash.variance))} cash variance at closing`,
      why: `Counted cash does not match expected cash takings for ${prettyDate(date)}.`,
      impact: Math.abs(round(cash.variance)),
      evidence: [{ label: 'Variance', value: rupees(cash.variance) }],
      action: { label: 'Open cash reconciliation', href: '/expenses' },
    }));
  }

  const bills = payables(db, { date, restaurantId });
  if (bills.overdueTotal > 0) {
    out.push(alert({
      key: 'purchasing:overdue',
      severity: bills.overdueTotal >= 25000 ? 'critical' : 'warning',
      domain: 'purchasing',
      title: `${rupees(bills.overdueTotal)} of supplier payments are overdue`,
      why: `${bills.overdue.length} invoices past their due date, the oldest from ${prettyDate(bills.overdue[0].invoice_date)}. Late payment is what turns a good supplier price into a bad one.`,
      impact: bills.overdueTotal,
      evidence: bills.overdue.slice(0, 4).map((i) => ({ label: i.supplier_name, value: `${rupees(i.amount)} · due ${prettyDate(i.due_date)}` })),
      action: { label: 'Review payables', href: '/purchasing?view=payables' },
    }));
  }

  for (const po of pendingApprovals(db, { restaurantId })) {
    out.push(alert({
      key: `purchasing:approval:${po.id}`,
      severity: 'warning',
      domain: 'purchasing',
      restaurantId: po.restaurant_id,
      title: `${rupees(po.total)} purchase order is waiting for approval`,
      why: `${po.supplier_name} · raised ${prettyDate(po.created_at)} · expected ${prettyDate(po.expected_on)}.${po.note ? ` ${po.note}` : ''}`,
      impact: round(po.total),
      evidence: [
        { label: 'Supplier', value: po.supplier_name },
        { label: 'Lines', value: `${po.line_count} item${po.line_count === 1 ? '' : 's'}` },
        { label: 'Expected', value: prettyDate(po.expected_on) },
      ],
      action: { label: 'Review and approve', href: `/purchasing/${po.id}` },
    }));
  }

  const movers = priceMovements(db, { date, days: 30, minPct: 8, perIngredient: true });
  if (movers.length) {
    const worst = movers.filter((m) => m.change_pct > 0)[0];
    if (worst) {
      out.push(alert({
        key: `purchasing:price:${worst.name}`,
        severity: 'warning',
        domain: 'purchasing',
        title: `${worst.name} is up ${pct(worst.change_pct, { sign: true, decimals: 0 })} in 30 days`,
        why: `${worst.supplier_name} now quotes ${rupees(worst.new_price)} per ${worst.unit}, up from ${rupees(worst.old_price)}. Every recipe using it has quietly lost margin.`,
        impact: 0,
        evidence: movers.slice(0, 4).map((m) => ({ label: m.name, value: `${pct(m.change_pct, { sign: true, decimals: 0 })} · ${rupees(m.new_price)}/${m.unit}` })),
        action: { label: 'Compare suppliers', href: '/purchasing?view=intelligence' },
      }));
    }
  }
  return out;
}

// ------------------------------------------------------------- people

function staffAlerts(db, { date, restaurantId }) {
  const branches = branchesInScope(db, restaurantId);
  const multi = branches.length > 1;
  const out = [];
  for (const branch of branches) {
    const coverage = shiftCoverage(db, { date, restaurantId: branch.id });
    for (const shift of coverage.filter((c) => c.shortfall > 0)) {
      const missing = notCheckedIn(db, { date, restaurantId: branch.id })
        .filter((a) => a.shift === shift.shift && a.department === shift.department);
      out.push(alert({
        key: `staff:${branch.id}:${shift.shift}:${shift.department}`,
        severity: shift.shortfall >= 2 ? 'critical' : 'warning',
        domain: 'staff',
        restaurantId: branch.id,
        title: `${branchPrefix(branch, multi)}${titleCase(shift.shift)} ${shift.department} is short by ${shift.shortfall}`,
        why: missing.length
          ? `${missing.map((m) => m.name).join(', ')} ${missing.length === 1 ? 'has' : 'have'} not checked in. ${shift.present} on shift against ${shift.required} needed.`
          : `${shift.present} on shift against ${shift.required} needed for this service.`,
        impact: 0,
        evidence: [
          { label: 'On shift', value: `${shift.present}/${shift.required}` },
          ...missing.slice(0, 3).map((m) => ({ label: m.name, value: `${m.role} · ${m.status}` })),
        ],
        action: { label: 'Find cover for the shift', href: `/staff?restaurant=${branch.id}` },
      }));
    }
  }
  return out;
}

// ------------------------------------------------------------- customers

function customerAlerts(db, { date, restaurantId }) {
  const out = [];
  const summary = feedbackSummary(db, { date, restaurantId });
  const targets = getTargets(db, restaurantId);

  if (summary.responses >= 3 && summary.rating < targets.min_rating) {
    out.push(alert({
      key: 'customer:rating',
      severity: summary.rating < targets.min_rating - 0.5 ? 'critical' : 'warning',
      domain: 'customer',
      title: `Today's rating is ${summary.rating}★ against a ${round(targets.min_rating, 1)}★ standard`,
      why: `${summary.responses} responses today, ${summary.complaints} of them complaints. The 4-week average is ${summary.ratingTrailing}★.`,
      impact: 0,
      evidence: [
        { label: 'Today', value: `${summary.rating}★` },
        { label: '4-week average', value: `${summary.ratingTrailing}★` },
        { label: 'Complaints', value: String(summary.complaints) },
      ],
      action: { label: 'Read today\'s reviews', href: '/customers' },
    }));
  }

  const open = openComplaints(db, { date, restaurantId });
  if (open.length >= 3) {
    out.push(alert({
      key: 'customer:open-complaints',
      severity: open.length >= 6 ? 'critical' : 'warning',
      domain: 'customer',
      title: `${open.length} customer complaints are still open`,
      why: `Unresolved complaints from the last three days${open[0] ? `, most recent about ${titleCase(open[0].topic)}` : ''}.`,
      impact: round(open.reduce((sum, c) => sum + c.refund_amount, 0)),
      evidence: open.slice(0, 4).map((c) => ({ label: `${c.rating}★ ${titleCase(c.topic)}`, value: c.comment.slice(0, 60) })),
      action: { label: 'Work through complaints', href: '/customers?filter=open' },
    }));
  }

  const trends = complaintTrends(db, { date, restaurantId });
  const spiking = trends.find((t) => t.count >= 4 && t.changePct >= 25);
  if (spiking) {
    out.push(alert({
      key: `customer:trend:${spiking.topic}`,
      severity: 'warning',
      domain: 'customer',
      title: `Complaints about ${titleCase(spiking.topic).toLowerCase()} are up ${pct(spiking.changePct, { sign: true, decimals: 0 })} this week`,
      why: `${spiking.count} complaints this week against ${spiking.previous} last week - ${spiking.shareOfComplaints}% of everything customers complained about.`,
      impact: 0,
      evidence: trends.slice(0, 4).map((t) => ({ label: titleCase(t.topic), value: `${t.count} this week vs ${t.previous}` })),
      action: { label: 'See complaint trends', href: '/customers?view=trends' },
    }));
  }
  return out;
}

// ------------------------------------------------------------- operations

function operationsAlerts(db, { date, restaurantId, untilHour }) {
  const out = [];
  const lists = checklistStatus(db, { date, restaurantId });
  for (const list of lists) {
    if (list.phase === 'opening' && list.pct < 100 && untilHour >= 11) {
      out.push(alert({
        key: `tasks:${list.phase}`,
        severity: list.pct < 70 ? 'critical' : 'warning',
        domain: 'tasks',
        title: `Opening checklist is ${list.pct}% complete`,
        why: `${list.outstanding.length} item${list.outstanding.length === 1 ? '' : 's'} still open: ${list.outstanding.slice(0, 3).map((i) => i.label.toLowerCase()).join(', ')}.`,
        impact: 0,
        evidence: list.outstanding.slice(0, 4).map((i) => ({ label: i.label, value: 'not done' })),
        action: { label: 'Open the checklist', href: '/tasks' },
      }));
    }
  }

  const today = salesSummary(db, { date, restaurantId, untilHour });
  const s = scope(restaurantId);
  const baseline = get(db, `
    SELECT COALESCE(AVG(prep_minutes), 0) AS avg FROM orders
    WHERE business_date >= ? AND business_date < ? AND status != 'cancelled'${s.clause}
  `, addDays(date, -28), date, ...s.params);
  if (baseline.avg && today.avgPrepMinutes > baseline.avg * 1.2) {
    out.push(alert({
      key: 'ops:prep-time',
      severity: today.avgPrepMinutes > baseline.avg * 1.4 ? 'critical' : 'warning',
      domain: 'operations',
      title: `Orders are taking ${round(today.avgPrepMinutes, 1)} minutes against a ${round(baseline.avg, 1)} minute norm`,
      why: 'Kitchen throughput is behind the order flow, which is what turns into service-speed complaints and cancelled delivery orders.',
      impact: 0,
      evidence: [
        { label: 'Today', value: `${round(today.avgPrepMinutes, 1)} min` },
        { label: '4-week average', value: `${round(baseline.avg, 1)} min` },
      ],
      action: { label: 'Check kitchen staffing', href: '/staff' },
    }));
  }
  return out;
}

// ------------------------------------------------------------- assembly

export function buildAlerts(db, { date, restaurantId = 0, untilHour = 23 } = {}) {
  const raw = [
    ...inventoryAlerts(db, { date, restaurantId }),
    ...financialAlerts(db, { date, restaurantId, untilHour }),
    ...staffAlerts(db, { date, restaurantId }),
    ...customerAlerts(db, { date, restaurantId }),
    ...operationsAlerts(db, { date, restaurantId, untilHour }),
  ];

  const states = new Map(
    all(db, `SELECT alert_key, status, note FROM alert_state WHERE business_date = ?${scope(restaurantId).clause}`,
      date, ...scope(restaurantId).params).map((r) => [r.alert_key, r]),
  );

  const alerts = raw
    .map((a) => ({ ...a, status: states.get(a.key)?.status ?? 'open' }))
    .filter((a) => a.status !== 'resolved')
    .sort((a, b) => (SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]) || (b.impact - a.impact));

  return {
    all: alerts,
    critical: alerts.filter((a) => a.severity === 'critical'),
    warning: alerts.filter((a) => a.severity === 'warning'),
    good: alerts.filter((a) => a.severity === 'good'),
    counts: {
      critical: alerts.filter((a) => a.severity === 'critical').length,
      warning: alerts.filter((a) => a.severity === 'warning').length,
      good: alerts.filter((a) => a.severity === 'good').length,
      acknowledged: alerts.filter((a) => a.status === 'ack').length,
    },
  };
}

/**
 * The top five things to handle today. Ranked by severity first, then by the
 * money at stake, and phrased as the action rather than the observation.
 */
export function todaysPriorities(db, { date, restaurantId = 0, untilHour = 23, limit = 5 } = {}) {
  const { all: alerts } = buildAlerts(db, { date, restaurantId, untilHour });
  return alerts
    .filter((a) => a.severity !== 'good' && a.status === 'open')
    .slice(0, limit)
    .map((a, index) => ({
      rank: index + 1,
      key: a.key,
      severity: a.severity,
      domain: a.domain,
      headline: a.title,
      actionLabel: a.action?.label ?? 'Open',
      why: a.why,
      impact: a.impact,
      href: a.action?.href,
    }));
}

export function acknowledgeAlert(db, { date, restaurantId, alertKey, note = null }) {
  run(db, `
    INSERT INTO alert_state (restaurant_id, business_date, alert_key, status, updated_at, note)
    VALUES (?, ?, ?, 'ack', ?, ?)
    ON CONFLICT (restaurant_id, business_date, alert_key)
    DO UPDATE SET status = 'ack', updated_at = excluded.updated_at, note = excluded.note
  `, restaurantId || 1, date, alertKey, new Date().toISOString(), note);
}

/**
 * Marking a problem solved is what the north-star metric counts, so it is
 * recorded as an event rather than just a flag.
 */
export function resolveAlert(db, { date, restaurantId, alertKey, action = 'resolved by restaurant head' }) {
  const id = restaurantId || 1;
  run(db, `
    INSERT INTO alert_state (restaurant_id, business_date, alert_key, status, updated_at, note)
    VALUES (?, ?, ?, 'resolved', ?, ?)
    ON CONFLICT (restaurant_id, business_date, alert_key)
    DO UPDATE SET status = 'resolved', updated_at = excluded.updated_at, note = excluded.note
  `, id, date, alertKey, new Date().toISOString(), action);
  run(db, `
    INSERT INTO resolution_log (restaurant_id, business_date, alert_key, action, resolved_at)
    VALUES (?, ?, ?, ?, ?)
  `, id, date, alertKey, action, new Date().toISOString());
}

/** North-star metric: problems detected and resolved per restaurant per day. */
export function resolutionStats(db, { date, restaurantId = 0, days = 14 } = {}) {
  const s = scope(restaurantId);
  const resolved = all(db, `
    SELECT business_date AS date, COUNT(*) AS resolved
    FROM resolution_log WHERE business_date > ? AND business_date <= ?${s.clause}
    GROUP BY business_date ORDER BY business_date
  `, addDays(date, -days), date, ...s.params);
  const todayDetected = buildAlerts(db, { date, restaurantId }).all.filter((a) => a.severity !== 'good').length;
  const todayResolved = get(db, `
    SELECT COUNT(*) AS n FROM resolution_log WHERE business_date = ?${s.clause}
  `, date, ...s.params).n;
  return { history: resolved, todayDetected, todayResolved };
}

export function healthWithAlerts(db, { date, restaurantId = 0, untilHour = 23 } = {}) {
  return {
    health: healthScore(db, { date, restaurantId, untilHour }),
    alerts: buildAlerts(db, { date, restaurantId, untilHour }),
  };
}

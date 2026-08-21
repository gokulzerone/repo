// Route table. Handlers pull from the domain layer and hand the result to a
// view; the JSON API returns the same objects the screens are built from.

import { all, get } from '../db/index.js';
import { addDays } from '../lib/dates.js';
import { rupees, round, titleCase } from '../lib/format.js';

import {
  salesSummary, comparisons, salesByHour, salesByChannel, salesByPayment, salesByDay,
  salesByBranch, projectDay, healthScore, getTargets, labourCost,
} from '../domain/metrics.js';
import { inventoryOverview, inventoryVariance, movementProfile, stockStatus, stockoutRisks } from '../domain/inventory.js';
import {
  listPurchaseOrders, getPurchaseOrder, pendingApprovals, payables, priceMovements,
  supplierComparison, supplierReliability, listSuppliers, purchaseSpend,
  createPurchaseOrder, approvePurchaseOrder, receivePurchaseOrder, preferredSupplier,
} from '../domain/purchasing.js';
import { menuPerformance, menuCosting, menuRecommendations, categoryPerformance, recipeCost } from '../domain/menu.js';
import { wastageSummary, topWastage, wastageByReason, wastageTrend, wastageLog, recordWastage } from '../domain/wastage.js';
import { shiftCoverage, attendanceToday, labourSummary, overtimeLeaders, staffRoster } from '../domain/staff.js';
import { checklistStatus, toggleChecklistItem, checklistHistory } from '../domain/tasks.js';
import { feedbackSummary, complaintTrends, recentFeedback, openComplaints, resolveComplaint, ratingTrend } from '../domain/customers.js';
import { buildAlerts, todaysPriorities, resolveAlert, acknowledgeAlert } from '../domain/alerts.js';
import { answerQuestion, SUGGESTED_QUESTIONS, buildContextPack, assistantUsage } from '../domain/assistant.js';
import { endOfDayReport, weeklyReport, monthlyReport, productKpis } from '../domain/reports.js';

import { dashboardView, alertsView } from './views/dashboard.js';
import { salesView, channelsView } from './views/sales.js';
import { inventoryView, reorderView } from './views/inventory.js';
import { purchasingView, purchaseOrderView } from './views/purchasing.js';
import { menuView, recipeView } from './views/menu.js';
import { wastageView, staffView, tasksView, expensesView, customersView } from './views/operations.js';
import { reportsView } from './views/reports.js';
import { assistantView } from './views/assistant.js';

const MENU_WINDOW = 28;

function backTo(body, fallback, message) {
  const target = body.back && body.back.startsWith('/') ? body.back : fallback;
  if (!message) return { redirect: target };
  const joiner = target.includes('?') ? '&' : '?';
  return { redirect: `${target}${joiner}msg=${encodeURIComponent(message)}` };
}

export function registerRoutes(router, { layout }) {
  const page = (ctx, options) => ({ html: layout(ctx, options) });

  // ------------------------------------------------------------- dashboard
  router.get('/', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId, untilHour: ctx.hour };
    const overview = inventoryOverview(db, args);
    const data = {
      summary: salesSummary(db, args),
      comparison: comparisons(db, args),
      health: healthScore(db, args),
      alerts: buildAlerts(db, args),
      priorities: todaysPriorities(db, args),
      hours: salesByHour(db, args),
      trend: salesByDay(db, { from: addDays(ctx.date, -27), to: ctx.date, restaurantId: ctx.restaurantId }),
      projection: projectDay(db, { ...args, untilHour: ctx.hour }),
      channels: salesByChannel(db, { from: ctx.date, to: ctx.date, restaurantId: ctx.restaurantId }),
      checklists: checklistStatus(db, args),
      targets: getTargets(db, ctx.restaurantId),
      wastage: wastageSummary(db, args),
      risks: overview.risks,
      suggested: SUGGESTED_QUESTIONS,
    };
    return page(ctx, {
      title: 'Today',
      heading: ctx.isToday ? 'Here is what needs your attention today' : 'How the day went',
      subheading: `${data.alerts.counts.critical} critical, ${data.alerts.counts.warning} to review, health ${data.health.score}/100.`,
      body: dashboardView(ctx, data),
    });
  });

  router.get('/alerts', ({ ctx, db }) => {
    const alerts = buildAlerts(db, { date: ctx.date, restaurantId: ctx.restaurantId, untilHour: ctx.hour });
    return page(ctx, {
      title: 'Alerts',
      heading: 'Everything the system has flagged',
      subheading: 'Sorted by severity, then by the money at stake.',
      body: alertsView(ctx, { alerts }),
    });
  });

  router.post('/alerts/resolve', ({ ctx, db, body }) => {
    resolveAlert(db, {
      date: body.date ?? ctx.date,
      restaurantId: Number(body.restaurant) || ctx.restaurantId || 1,
      alertKey: body.key,
      action: body.action ?? 'marked handled by the restaurant head',
    });
    return backTo(body, '/', 'Marked handled. It will stay off the dashboard for the rest of the day.');
  });

  router.post('/alerts/ack', ({ ctx, db, body }) => {
    acknowledgeAlert(db, {
      date: body.date ?? ctx.date,
      restaurantId: Number(body.restaurant) || ctx.restaurantId || 1,
      alertKey: body.key,
    });
    return backTo(body, '/', 'Acknowledged.');
  });

  // ----------------------------------------------------------------- sales
  router.get('/sales', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId, untilHour: ctx.hour };
    const data = {
      summary: salesSummary(db, args),
      comparison: comparisons(db, args),
      hours: salesByHour(db, args),
      days: salesByDay(db, { from: addDays(ctx.date, -27), to: ctx.date, restaurantId: ctx.restaurantId }),
      payments: salesByPayment(db, { from: ctx.date, to: ctx.date, restaurantId: ctx.restaurantId }),
      channels: salesByChannel(db, { from: ctx.date, to: ctx.date, restaurantId: ctx.restaurantId }),
      projection: projectDay(db, args),
      targets: getTargets(db, ctx.restaurantId),
    };
    return page(ctx, {
      title: 'Sales',
      heading: 'Sales and revenue',
      subheading: `${rupees(data.summary.net)} net from ${data.summary.orders} orders.`,
      body: salesView(ctx, data),
    });
  });

  router.get('/channels', ({ ctx, db }) => {
    const window = Number(ctx.query.window) || 7;
    const from = addDays(ctx.date, -(window - 1));
    return page(ctx, {
      title: 'Channels',
      heading: 'Orders by channel',
      subheading: 'Dine-in, takeaway, delivery marketplaces and your own ordering - and what each one really pays.',
      body: channelsView(ctx, {
        window,
        channels: salesByChannel(db, { from, to: ctx.date, restaurantId: ctx.restaurantId }),
        byBranch: salesByBranch(db, { from, to: ctx.date }),
      }),
    });
  });

  // ------------------------------------------------------------- inventory
  router.get('/inventory', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const overview = inventoryOverview(db, args);
    return page(ctx, {
      title: 'Inventory',
      heading: 'What you have, what you will need, what runs out next',
      subheading: `${overview.counts.critical + overview.counts.low} items below reorder level · stock worth ${rupees(overview.totalValue)}.`,
      body: inventoryView(ctx, {
        overview,
        variance: inventoryVariance(db, args),
        movement: movementProfile(db, args),
        filter: ctx.query.filter ?? null,
      }),
    });
  });

  router.get('/inventory/:id/reorder', ({ ctx, db, params }) => {
    const branchId = Number(ctx.query.restaurant) || ctx.restaurantId || 1;
    const item = stockStatus(db, { date: ctx.date, restaurantId: branchId }).find((i) => i.id === Number(params.id));
    if (!item) return { status: 404, html: layout(ctx, { title: 'Not found', heading: 'Unknown ingredient', body: '' }) };
    const supplier = preferredSupplier(db, item.id, ctx.date);
    const alternatives = all(db, `
      WITH latest AS (
        SELECT supplier_id, price, ROW_NUMBER() OVER (PARTITION BY supplier_id ORDER BY effective_on DESC) AS rn
        FROM supplier_prices WHERE ingredient_id = ? AND effective_on <= ?
      )
      SELECT l.supplier_id, l.price, s.name FROM latest l JOIN suppliers s ON s.id = l.supplier_id
      WHERE l.rn = 1 ORDER BY l.price
    `, item.id, ctx.date);
    const history = all(db, `
      SELECT po.created_at, s.name AS supplier_name, poi.qty, poi.unit_price
      FROM purchase_order_items poi
      JOIN purchase_orders po ON po.id = poi.po_id
      JOIN suppliers s ON s.id = po.supplier_id
      WHERE poi.ingredient_id = ? AND po.restaurant_id = ?
      ORDER BY po.created_at DESC LIMIT 8
    `, item.id, branchId);
    return page(ctx, {
      title: `Order ${item.name}`,
      heading: `Order ${item.name}`,
      subheading: 'Quantity, supplier and price are pre-filled from consumption and current supplier prices.',
      body: reorderView(ctx, { item, supplier, alternatives, branchId, history }),
    });
  });

  router.post('/inventory/:id/reorder', ({ ctx, db, params, body }) => {
    const restaurantId = Number(body.restaurant) || ctx.restaurantId || 1;
    const po = createPurchaseOrder(db, {
      restaurantId,
      supplierId: Number(body.supplier) || undefined,
      lines: [{ ingredientId: Number(params.id), qty: Number(body.qty), unitPrice: body.unitPrice ? Number(body.unitPrice) : undefined }],
      date: body.date ?? ctx.date,
      source: 'alert',
      note: body.note || null,
      createdBy: 'Restaurant Head',
    });
    return backTo({ back: `/purchasing/${po.id}?restaurant=${restaurantId}` }, '/purchasing',
      `Purchase order #${po.id} raised for ${rupees(po.total)}. It is waiting for approval.`);
  });

  // ------------------------------------------------------------ purchasing
  router.get('/purchasing', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const bills = payables(db, args);
    return page(ctx, {
      title: 'Purchasing',
      heading: 'Purchasing and suppliers',
      subheading: `${rupees(bills.outstanding)} outstanding, ${rupees(bills.overdueTotal)} of it overdue.`,
      body: purchasingView(ctx, {
        view: ctx.query.view ?? null,
        orders: listPurchaseOrders(db, { restaurantId: ctx.restaurantId, limit: 30 }),
        pending: pendingApprovals(db, { restaurantId: ctx.restaurantId }),
        bills,
        suppliers: listSuppliers(db, args),
        movements: priceMovements(db, { date: ctx.date, days: 30, minPct: 2 }),
        comparison: supplierComparison(db, { date: ctx.date }),
        reliability: supplierReliability(db, args),
        spend: purchaseSpend(db, args),
      }),
    });
  });

  router.get('/purchasing/:id', ({ ctx, db, params }) => {
    const po = getPurchaseOrder(db, Number(params.id));
    if (!po) return { status: 404, html: layout(ctx, { title: 'Not found', heading: 'Unknown purchase order', body: '' }) };
    return page(ctx, {
      title: `PO #${po.id}`,
      heading: `${po.supplier_name} · ${rupees(po.total)}`,
      subheading: `${titleCase(po.status)} · ${po.items.length} lines for ${po.restaurant_name}.`,
      body: purchaseOrderView(ctx, { po }),
    });
  });

  router.post('/purchasing/:id/approve', ({ ctx, db, params, body }) => {
    const po = approvePurchaseOrder(db, Number(params.id));
    return backTo(body, `/purchasing/${po.id}`, `Purchase order #${po.id} approved. ${po.supplier_name} has been sent the order.`);
  });

  router.post('/purchasing/:id/receive', ({ ctx, db, params, body }) => {
    const po = receivePurchaseOrder(db, Number(params.id), { date: body.date ?? ctx.date });
    return backTo(body, `/purchasing/${po.id}`, `Received into stock. ${po.items.length} lines updated and the invoice is on ${po.payment_terms_days} day terms.`);
  });

  // ------------------------------------------------------------------ menu
  router.get('/menu', ({ ctx, db }) => {
    const from = addDays(ctx.date, -(MENU_WINDOW - 1));
    return page(ctx, {
      title: 'Menu',
      heading: 'Menu performance and costing',
      subheading: 'Popularity against profitability, with the recipe cost behind every dish.',
      body: menuView(ctx, {
        view: ctx.query.view ?? null,
        window: MENU_WINDOW,
        performance: menuPerformance(db, { from, to: ctx.date, restaurantId: ctx.restaurantId }),
        costing: menuCosting(db, { date: ctx.date }),
        recommendations: menuRecommendations(db, { from, to: ctx.date, restaurantId: ctx.restaurantId, date: ctx.date }),
        categories: categoryPerformance(db, { from, to: ctx.date, restaurantId: ctx.restaurantId }),
      }),
    });
  });

  router.get('/menu/:id', ({ ctx, db, params }) => {
    const recipe = recipeCost(db, Number(params.id));
    if (!recipe) return { status: 404, html: layout(ctx, { title: 'Not found', heading: 'Unknown dish', body: '' }) };
    const from = addDays(ctx.date, -(MENU_WINDOW - 1));
    const performance = menuPerformance(db, { from, to: ctx.date, restaurantId: ctx.restaurantId })
      .items.find((i) => i.id === recipe.id) ?? null;
    return page(ctx, {
      title: recipe.name,
      heading: recipe.name,
      subheading: `${rupees(recipe.price)} on the menu, ${rupees(recipe.cost)} to make.`,
      body: recipeView(ctx, { recipe, performance }),
    });
  });

  // --------------------------------------------------------------- wastage
  router.get('/wastage', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const summary = wastageSummary(db, args);
    return page(ctx, {
      title: 'Wastage',
      heading: 'Food wastage',
      subheading: `${rupees(summary.value)} today against a normal ${rupees(summary.average)}.`,
      body: wastageView(ctx, {
        summary,
        top: topWastage(db, { ...args, limit: 8 }),
        reasons: wastageByReason(db, { from: addDays(ctx.date, -29), to: ctx.date, restaurantId: ctx.restaurantId }),
        trend: wastageTrend(db, { from: addDays(ctx.date, -29), to: ctx.date, restaurantId: ctx.restaurantId }),
        log: wastageLog(db, args),
        ingredients: all(db, 'SELECT id, name, unit FROM ingredients ORDER BY name'),
      }),
    });
  });

  router.post('/wastage', ({ ctx, db, body }) => {
    const result = recordWastage(db, {
      restaurantId: Number(body.restaurant) || ctx.restaurantId || 1,
      date: body.date ?? ctx.date,
      ingredientId: Number(body.ingredient),
      qty: Number(body.qty),
      reason: body.reason,
    });
    return backTo(body, '/wastage', `Recorded ${rupees(result.value)} of ${result.ingredient} wastage and reduced stock.`);
  });

  // ----------------------------------------------------------------- staff
  router.get('/staff', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const coverage = shiftCoverage(db, args);
    const short = coverage.filter((c) => c.shortfall > 0);
    return page(ctx, {
      title: 'Staff',
      heading: 'Staff and shifts',
      subheading: short.length
        ? `${short.map((s) => `${s.shift} ${s.department} short by ${s.shortfall}`).join(', ')}.`
        : 'Every shift is covered today.',
      body: staffView(ctx, {
        coverage,
        attendance: attendanceToday(db, args),
        labour: labourSummary(db, args),
        overtime: overtimeLeaders(db, args),
        roster: staffRoster(db, { restaurantId: ctx.restaurantId }),
      }),
    });
  });

  // ----------------------------------------------------------------- tasks
  router.get('/tasks', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const lists = checklistStatus(db, args);
    return page(ctx, {
      title: 'Tasks',
      heading: 'Daily operations checklist',
      subheading: lists.map((l) => `${l.name} ${l.pct}%`).join(' · '),
      body: tasksView(ctx, {
        lists,
        history: checklistHistory(db, { from: addDays(ctx.date, -27), to: ctx.date, restaurantId: ctx.restaurantId }),
      }),
    });
  });

  router.post('/tasks/toggle', ({ ctx, db, body }) => {
    toggleChecklistItem(db, {
      restaurantId: Number(body.restaurant) || ctx.restaurantId || 1,
      date: body.date ?? ctx.date,
      itemId: Number(body.item),
      done: body.done === '1',
    });
    return backTo(body, '/tasks');
  });

  // -------------------------------------------------------------- expenses
  router.get('/expenses', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const scopeClause = ctx.restaurantId ? ' AND restaurant_id = ?' : '';
    const scopeParams = ctx.restaurantId ? [ctx.restaurantId] : [];
    const monthFrom = `${ctx.date.slice(0, 7)}-01`;
    return page(ctx, {
      title: 'Expenses & cash',
      heading: 'Expenses and cash',
      subheading: 'Every rupee leaving the restaurant, and whether the till agrees with the system.',
      body: expensesView(ctx, {
        expenses: all(db, `SELECT * FROM expenses WHERE business_date = ?${scopeClause} ORDER BY amount DESC`, ctx.date, ...scopeParams),
        byCategory: all(db, `
          SELECT category, ROUND(SUM(amount), 2) AS amount FROM expenses
          WHERE business_date BETWEEN ? AND ?${scopeClause} GROUP BY category ORDER BY amount DESC
        `, monthFrom, ctx.date, ...scopeParams),
        monthTotal: get(db, `
          SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE business_date BETWEEN ? AND ?${scopeClause}
        `, monthFrom, ctx.date, ...scopeParams).total,
        cash: get(db, `
          SELECT SUM(expected) AS expected, SUM(actual) AS actual, SUM(variance) AS variance
          FROM cash_recon WHERE business_date = ?${scopeClause}
        `, ctx.date, ...scopeParams)?.expected !== null
          ? get(db, `
            SELECT SUM(expected) AS expected, SUM(actual) AS actual, SUM(variance) AS variance
            FROM cash_recon WHERE business_date = ?${scopeClause}
          `, ctx.date, ...scopeParams)
          : null,
        cashHistory: all(db, `
          SELECT business_date, SUM(expected) AS expected, SUM(actual) AS actual, SUM(variance) AS variance
          FROM cash_recon WHERE business_date BETWEEN ? AND ?${scopeClause}
          GROUP BY business_date ORDER BY business_date DESC
        `, addDays(ctx.date, -27), ctx.date, ...scopeParams),
        payables: payables(db, args),
      }),
    });
  });

  // ------------------------------------------------------------- customers
  router.get('/customers', ({ ctx, db }) => {
    const args = { date: ctx.date, restaurantId: ctx.restaurantId };
    const filter = ctx.query.filter ?? null;
    const summary = feedbackSummary(db, args);
    return page(ctx, {
      title: 'Customers',
      heading: 'Customer experience',
      subheading: `${summary.rating}★ today from ${summary.responses} responses, ${summary.openComplaints} complaints open.`,
      body: customersView(ctx, {
        summary,
        filter,
        trends: complaintTrends(db, args),
        feedback: recentFeedback(db, { ...args, limit: 25, onlyComplaints: filter === 'complaints' }),
        open: openComplaints(db, args),
        ratings: ratingTrend(db, { from: addDays(ctx.date, -27), to: ctx.date, restaurantId: ctx.restaurantId }),
      }),
    });
  });

  router.post('/customers/:id/resolve', ({ db, params, body }) => {
    resolveComplaint(db, Number(params.id));
    return backTo(body, '/customers', 'Complaint marked resolved.');
  });

  // --------------------------------------------------------------- reports
  router.get('/reports', ({ ctx, db }) => {
    const view = ctx.query.view ?? null;
    const branchWindow = 7;
    const data = { view, branchWindow };
    if (view === 'weekly') data.weekly = weeklyReport(db, { date: ctx.date, restaurantId: ctx.restaurantId });
    else if (view === 'monthly') data.monthly = monthlyReport(db, { date: ctx.date, restaurantId: ctx.restaurantId });
    else if (view === 'product') data.kpis = productKpis(db, { date: ctx.date, restaurantId: ctx.restaurantId });
    else if (view === 'branches') {
      const from = addDays(ctx.date, -(branchWindow - 1));
      data.branches = salesByBranch(db, { from, to: ctx.date });
      data.branchExtras = Object.fromEntries(data.branches.map((b) => {
        const args = { date: ctx.date, restaurantId: b.restaurant_id };
        const summary = salesSummary(db, args);
        return [b.restaurant_id, {
          wastage: wastageSummary(db, args).value,
          labourPct: summary.labourPct,
          rating: feedbackSummary(db, args).rating,
          health: healthScore(db, args).score,
        }];
      }));
    } else data.daily = endOfDayReport(db, { date: ctx.date, restaurantId: ctx.restaurantId });

    return page(ctx, {
      title: 'Reports',
      heading: 'Reports and insights',
      subheading: 'The daily close, the weekly review and the monthly picture.',
      body: reportsView(ctx, data),
    });
  });

  // ------------------------------------------------------------- assistant
  router.get('/assistant', ({ ctx, db }) => {
    const question = ctx.query.q;
    const answer = question
      ? answerQuestion(db, { question, restaurantId: ctx.restaurantId, date: ctx.date, untilHour: ctx.hour })
      : null;
    return page(ctx, {
      title: 'Ask',
      heading: 'AI restaurant manager',
      subheading: 'Ask about sales, costs, stock, staff, suppliers or customers - answered from your own data.',
      body: assistantView(ctx, {
        answer,
        suggested: SUGGESTED_QUESTIONS,
        usage: assistantUsage(db, { date: ctx.date }),
      }),
    });
  });

  // ------------------------------------------------------------------- API
  const apiArgs = (ctx) => ({ date: ctx.date, restaurantId: ctx.restaurantId, untilHour: ctx.hour });

  router.get('/api/dashboard', ({ ctx, db }) => ({
    json: {
      date: ctx.date,
      restaurantId: ctx.restaurantId,
      summary: salesSummary(db, apiArgs(ctx)),
      comparisons: comparisons(db, apiArgs(ctx)),
      health: healthScore(db, apiArgs(ctx)),
      alerts: buildAlerts(db, apiArgs(ctx)),
      priorities: todaysPriorities(db, apiArgs(ctx)),
    },
  }));

  router.get('/api/alerts', ({ ctx, db }) => ({ json: buildAlerts(db, apiArgs(ctx)) }));
  router.get('/api/inventory', ({ ctx, db }) => ({ json: inventoryOverview(db, apiArgs(ctx)) }));
  router.get('/api/inventory/risks', ({ ctx, db }) => ({ json: stockoutRisks(db, { ...apiArgs(ctx), withinDays: 3 }) }));
  router.get('/api/menu', ({ ctx, db }) => ({
    json: menuPerformance(db, { from: addDays(ctx.date, -27), to: ctx.date, restaurantId: ctx.restaurantId }),
  }));
  router.get('/api/purchasing/payables', ({ ctx, db }) => ({ json: payables(db, apiArgs(ctx)) }));
  router.get('/api/reports/daily', ({ ctx, db }) => ({ json: endOfDayReport(db, { date: ctx.date, restaurantId: ctx.restaurantId }) }));
  router.get('/api/reports/weekly', ({ ctx, db }) => ({ json: weeklyReport(db, { date: ctx.date, restaurantId: ctx.restaurantId }) }));
  router.get('/api/reports/monthly', ({ ctx, db }) => ({ json: monthlyReport(db, { date: ctx.date, restaurantId: ctx.restaurantId }) }));
  router.get('/api/kpis', ({ ctx, db }) => ({ json: productKpis(db, { date: ctx.date, restaurantId: ctx.restaurantId }) }));
  router.get('/api/assistant', ({ ctx, db }) => ({
    json: answerQuestion(db, { question: ctx.query.q ?? 'How are we doing today?', restaurantId: ctx.restaurantId, date: ctx.date, untilHour: ctx.hour }),
  }));
  router.get('/api/assistant/context', ({ ctx, db }) => ({ json: buildContextPack(db, apiArgs(ctx)) }));
  router.get('/api/health', ({ ctx, db }) => ({
    json: { status: 'ok', businessDate: ctx.latestDate, restaurants: ctx.restaurants.length, score: healthScore(db, apiArgs(ctx)).score },
  }));
}

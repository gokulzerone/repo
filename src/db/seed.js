// Builds a realistic 10-week operating history for a three-branch restaurant
// group. Deterministic: the same seed always produces the same numbers, so
// tests and screenshots stay stable.
//
// Usage: node src/db/seed.js [--force|--ensure] [--today 2026-08-21] [--days 70] [--now 21:30]
//
// --ensure rebuilds only when the database is missing or incomplete, which is
// what the double-click launchers use on every start.

import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { openDatabase, createSchema, isSeeded, DEFAULT_DB_PATH, transaction } from './index.js';
import { iso, addDays, weekday, dateRange, toDate } from '../lib/dates.js';
import { round } from '../lib/format.js';
import {
  RESTAURANTS, INGREDIENTS, SUPPLIERS, SECONDARY_SOURCING, MENU, PACKAGING_PER_ORDER,
  CHANNELS, PAYMENT_MIX, STAFF_MODEL, SHIFT_REQUIREMENTS, FIRST_NAMES, LAST_NAMES,
  CHECKLISTS, FEEDBACK_TEMPLATES, WASTAGE_REASONS,
} from './reference-data.js';

// ---------------------------------------------------------------- randomness

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRandom(seed) {
  const rnd = mulberry32(seed);
  const api = {
    next: rnd,
    between: (min, max) => min + rnd() * (max - min),
    int: (min, max) => Math.floor(min + rnd() * (max - min + 1)),
    chance: (p) => rnd() < p,
    pick: (list) => list[Math.floor(rnd() * list.length)],
    /** Weighted pick over [[value, weight], ...] or objects with .weight */
    weighted(pairs) {
      const total = pairs.reduce((sum, p) => sum + p[1], 0);
      let roll = rnd() * total;
      for (const [value, weight] of pairs) {
        roll -= weight;
        if (roll <= 0) return value;
      }
      return pairs[pairs.length - 1][0];
    },
    /** Bounded normal-ish jitter around 1.0 */
    jitter: (spread) => 1 + (rnd() + rnd() + rnd() - 1.5) * (spread / 1.5),
  };
  return api;
}

// ------------------------------------------------------------------ patterns

// Share of a full trading day's covers completed by the end of each hour.
const HOUR_WEIGHTS = [
  [11, 3], [12, 9], [13, 12], [14, 9], [15, 4], [16, 3], [17, 4],
  [18, 6], [19, 10], [20, 13], [21, 12], [22, 9], [23, 6],
];
const HOUR_TOTAL = HOUR_WEIGHTS.reduce((s, [, w]) => s + w, 0);

const WEEKDAY_FACTOR = {
  Monday: 0.92, Tuesday: 0.9, Wednesday: 0.95, Thursday: 1.0,
  Friday: 1.15, Saturday: 1.35, Sunday: 1.28,
};

/** Share of a trading day completed by `hour` (24h clock, IST). */
export function dayProgress(hour) {
  if (hour >= 24) return 1;
  let done = 0;
  for (const [h, w] of HOUR_WEIGHTS) if (hour > h) done += w;
  return Math.min(1, done / HOUR_TOTAL);
}

// Ingredient price movements over the seeded window, expressed as the multiplier
// applied to today's cost `daysAgo` days back. These drive the purchasing
// intelligence ("chicken is up 12% this month") and recipe re-costing.
const PRICE_TRENDS = {
  Chicken: (daysAgo) => 1 / (1 + 0.14 * Math.min(daysAgo, 30) / 30),
  'Refined Oil': (daysAgo) => 1 / (1 + 0.09 * Math.min(daysAgo, 45) / 45),
  Tomato: (daysAgo) => 1 - 0.22 * Math.sin((daysAgo / 21) * Math.PI),
  Onion: (daysAgo) => 1 - 0.12 * Math.sin((daysAgo / 30) * Math.PI),
  Mutton: (daysAgo) => 1 / (1 + 0.06 * Math.min(daysAgo, 60) / 60),
  Paneer: (daysAgo) => 1 / (1 + 0.05 * Math.min(daysAgo, 60) / 60),
  'Basmati Rice': (daysAgo) => 1 / (1 + 0.07 * Math.min(daysAgo, 40) / 40),
};

// Everything else drifts up gently with general food inflation, which is what
// pushes food cost % away from target even when the menu mix does not change.
function priceFactor(name, daysAgo) {
  const trend = PRICE_TRENDS[name];
  if (trend) return trend(daysAgo);
  return 1 / (1 + 0.035 * Math.min(daysAgo, 25) / 25);
}
// --------------------------------------------------------------------- seed

export function seedDatabase(db, options = {}) {
  const today = options.today ?? iso(new Date());
  const days = options.days ?? 70;
  const nowHour = options.nowHour ?? currentIstHour();
  const rng = makeRandom(options.seed ?? 20260821);
  const start = addDays(today, -(days - 1));

  createSchema(db);

  return transaction(db, () => {
    const ctx = { db, rng, today, start, days, nowHour };
    seedRestaurants(ctx);
    seedIngredients(ctx);
    seedSuppliers(ctx);
    seedMenu(ctx);
    seedStaff(ctx);
    seedChecklists(ctx);
    seedTrading(ctx);
    seedPurchasing(ctx);
    seedStock(ctx);
    seedTodayChecklist(ctx);
    return summarise(db, today);
  });
}

function currentIstHour() {
  const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  // Demo floor: before lunch service there is no trading day to look at yet.
  return Math.max(13, nowIst.getUTCHours());
}

function insert(db, table, columns) {
  const stmt = db.prepare(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
  );
  return (row) => stmt.run(...columns.map((c) => (row[c] === undefined ? null : row[c])));
}

// ------------------------------------------------------------------ masters

function seedRestaurants(ctx) {
  const { db } = ctx;
  const addRestaurant = insert(db, 'restaurants', ['id', 'code', 'name', 'region', 'city', 'seats', 'opened_on']);
  const addTarget = insert(db, 'targets', ['restaurant_id', 'food_cost_pct', 'labour_cost_pct', 'wastage_pct', 'daily_sales', 'min_rating']);
  ctx.restaurants = RESTAURANTS.map((r, i) => ({ ...r, id: i + 1 }));
  for (const r of ctx.restaurants) {
    addRestaurant(r);
    addTarget({
      restaurant_id: r.id,
      food_cost_pct: 30,
      labour_cost_pct: 13,
      wastage_pct: 1.2,
      daily_sales: round(285000 * r.scale, 0),
      min_rating: 4.2,
    });
  }
}

function seedIngredients(ctx) {
  const { db } = ctx;
  const add = insert(db, 'ingredients', ['id', 'name', 'category', 'unit', 'unit_cost', 'min_stock', 'max_stock', 'shelf_life_days']);
  ctx.ingredients = INGREDIENTS.map(([name, category, unit, unit_cost, min_stock, max_stock, shelf_life_days], i) => ({
    id: i + 1, name, category, unit, unit_cost, min_stock, max_stock, shelf_life_days,
  }));
  ctx.ingredientByName = new Map(ctx.ingredients.map((ing) => [ing.name, ing]));
  ctx.ingredients.forEach(add);
}

function seedSuppliers(ctx) {
  const { db, rng, today, days } = ctx;
  const addSupplier = insert(db, 'suppliers', ['id', 'name', 'category', 'contact', 'payment_terms_days', 'lead_time_days']);
  const addPrice = insert(db, 'supplier_prices', ['supplier_id', 'ingredient_id', 'price', 'effective_on']);

  ctx.suppliers = SUPPLIERS.map(([name, category, contact, payment_terms_days, lead_time_days, supplies], i) => ({
    id: i + 1, name, category, contact, payment_terms_days, lead_time_days, supplies,
  }));
  ctx.supplierByName = new Map(ctx.suppliers.map((s) => [s.name, s]));
  ctx.suppliers.forEach((s) => addSupplier(s));

  // Primary supplier per ingredient, plus an alternate for the big-ticket items.
  ctx.supplierFor = new Map();
  for (const s of ctx.suppliers) {
    for (const name of s.supplies) {
      if (!ctx.supplierFor.has(name)) ctx.supplierFor.set(name, s.id);
    }
  }

  // Weekly price snapshots for the whole window.
  for (let daysAgo = days - 1; daysAgo >= 0; daysAgo -= 7) {
    const date = addDays(today, -daysAgo);
    for (const ing of ctx.ingredients) {
      const base = ing.unit_cost * priceFactor(ing.name, daysAgo);
      const primary = ctx.supplierFor.get(ing.name);
      if (primary) {
        addPrice({ supplier_id: primary, ingredient_id: ing.id, price: round(base * rng.jitter(0.02), 2), effective_on: date });
      }
      const altName = SECONDARY_SOURCING[ing.name];
      if (altName) {
        const alt = ctx.supplierByName.get(altName);
        // The alternate runs consistently dearer on chicken - that is the story
        // the supplier comparison screen tells.
        addPrice({ supplier_id: alt.id, ingredient_id: ing.id, price: round(base * 1.075 * rng.jitter(0.015), 2), effective_on: date });
      }
    }
  }
}

function seedMenu(ctx) {
  const { db } = ctx;
  const addItem = insert(db, 'menu_items', ['id', 'name', 'category', 'price', 'prep_minutes', 'active']);
  const addRecipe = insert(db, 'recipe_items', ['menu_item_id', 'ingredient_id', 'qty']);

  ctx.menu = MENU.map(([name, category, price, prep_minutes, weight, recipe], i) => ({
    id: i + 1, name, category, price, prep_minutes, active: 1, weight, recipe,
  }));
  for (const item of ctx.menu) {
    addItem(item);
    for (const [ingName, qty] of item.recipe) {
      const ing = ctx.ingredientByName.get(ingName);
      if (!ing) throw new Error(`Unknown ingredient in recipe: ${ingName}`);
      addRecipe({ menu_item_id: item.id, ingredient_id: ing.id, qty });
    }
  }
}

function seedStaff(ctx) {
  const { db, rng } = ctx;
  const addStaff = insert(db, 'staff', ['id', 'restaurant_id', 'name', 'role', 'department', 'daily_wage', 'phone', 'active']);
  const addReq = insert(db, 'shift_requirements', ['restaurant_id', 'shift', 'department', 'required']);

  let id = 0;
  ctx.staff = [];
  for (const r of ctx.restaurants) {
    const scaled = (n) => Math.max(1, Math.round(n * (r.scale > 0.9 ? 1 : r.scale + 0.25)));
    const requirements = SHIFT_REQUIREMENTS.map(([shift, department, required]) => ({
      shift, department, required: scaled(required),
    }));
    for (const req of requirements) {
      addReq({ restaurant_id: r.id, shift: req.shift, department: req.department, required: req.required });
    }

    const people = [];
    for (const [role, department, wage, count] of STAFF_MODEL) {
      for (let i = 0; i < scaled(count); i += 1) {
        id += 1;
        people.push({
          id,
          restaurant_id: r.id,
          name: `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`,
          role,
          department,
          daily_wage: Math.round(wage * (r.scale > 0.9 ? 1 : 0.92)),
          phone: `+91 9${rng.int(100000000, 999999999)}`,
          active: 1,
          shift: 'morning',
        });
      }
    }

    // Split each department across the two services in the same proportion as
    // the shift requirements, so a well-staffed restaurant is not permanently
    // reported as short-handed.
    const byDepartment = new Map();
    for (const person of people) {
      if (!byDepartment.has(person.department)) byDepartment.set(person.department, []);
      byDepartment.get(person.department).push(person);
    }
    for (const [department, members] of byDepartment) {
      if (department === 'management') {
        for (const person of members) person.shift = 'both';
        continue;
      }
      const morningNeed = requirements.find((q) => q.shift === 'morning' && q.department === department)?.required ?? 1;
      const eveningNeed = requirements.find((q) => q.shift === 'evening' && q.department === department)?.required ?? 1;
      const morningCount = Math.round((members.length * morningNeed) / (morningNeed + eveningNeed));
      members.forEach((person, index) => { person.shift = index < morningCount ? 'morning' : 'evening'; });
    }

    people.forEach(addStaff);
    ctx.staff.push(...people);
  }
  ctx.staffByRestaurant = new Map(
    ctx.restaurants.map((r) => [r.id, ctx.staff.filter((s) => s.restaurant_id === r.id)]),
  );

  // Today's story at the flagship: three of the evening kitchen team never
  // checked in, which is what leaves the service short-handed.
  const eveningKitchen = ctx.staffByRestaurant.get(1)
    .filter((p) => p.department === 'kitchen' && p.shift === 'evening' && p.role !== 'Head Chef');
  ctx.absentToday = new Set(eveningKitchen.slice(0, 3).map((p) => p.id));
}

function seedChecklists(ctx) {
  const { db } = ctx;
  const addList = insert(db, 'checklists', ['id', 'name', 'phase', 'role']);
  const addItem = insert(db, 'checklist_items', ['id', 'checklist_id', 'label', 'sort']);
  let itemId = 0;
  ctx.checklists = CHECKLISTS.map((list, i) => {
    const id = i + 1;
    addList({ id, name: list.name, phase: list.phase, role: list.role });
    const items = list.items.map((label, sort) => {
      itemId += 1;
      addItem({ id: itemId, checklist_id: id, label, sort });
      return { id: itemId, label, sort };
    });
    return { id, ...list, items };
  });
}

// ------------------------------------------------------------------ trading

function recipeCostAt(ctx, item, daysAgo) {
  let cost = 0;
  for (const [name, qty] of item.recipe) {
    const ing = ctx.ingredientByName.get(name);
    cost += ing.unit_cost * priceFactor(name, daysAgo) * qty;
  }
  return cost;
}

function seedTrading(ctx) {
  const { db, rng, today, start, days, nowHour } = ctx;

  const addOrder = insert(db, 'orders', ['id', 'restaurant_id', 'business_date', 'placed_at', 'channel', 'payment_method',
    'gross', 'discount', 'tax', 'commission', 'net', 'cogs', 'prep_minutes', 'status', 'refund']);
  const addOrderItem = insert(db, 'order_items', ['order_id', 'menu_item_id', 'qty', 'unit_price', 'unit_cost', 'line_total']);
  const addWastage = insert(db, 'wastage', ['restaurant_id', 'business_date', 'ingredient_id', 'qty', 'value', 'reason', 'logged_by', 'note']);
  const addAttendance = insert(db, 'attendance', ['staff_id', 'restaurant_id', 'business_date', 'shift', 'status', 'check_in', 'check_out', 'hours', 'overtime_hours', 'cost']);
  const addExpense = insert(db, 'expenses', ['restaurant_id', 'business_date', 'category', 'amount', 'mode', 'note']);
  const addCash = insert(db, 'cash_recon', ['restaurant_id', 'business_date', 'expected', 'actual', 'variance', 'note']);
  const addFeedback = insert(db, 'feedback', ['restaurant_id', 'business_date', 'received_at', 'source', 'rating', 'comment', 'topic', 'is_complaint', 'resolved', 'refund_amount']);
  const addConsumption = insert(db, 'ingredient_consumption', ['restaurant_id', 'business_date', 'ingredient_id', 'theoretical_qty', 'counted_qty', 'value']);
  const addTick = insert(db, 'checklist_ticks', ['restaurant_id', 'business_date', 'item_id', 'done', 'done_at', 'done_by']);

  const menuWeights = ctx.menu.map((m) => [m, m.weight]);
  let orderId = 0;
  ctx.consumption = new Map(); // `${restaurantId}:${ingredientId}` -> running total, last 14 days

  for (const date of dateRange(start, today)) {
    const daysAgo = -1 * (toDate(date) - toDate(today)) / 86400000;
    const isToday = date === today;
    const progress = isToday ? dayProgress(nowHour) : 1;
    const growth = (1 + 0.0016) ** (days - daysAgo); // slow, steady business growth

    for (const r of ctx.restaurants) {
      const usage = new Map();

      // --- covers for the day -------------------------------------------
      const dayFactor = WEEKDAY_FACTOR[weekday(date)] * rng.jitter(0.09) * growth;
      // Today runs a little hot at the flagship - the dashboard should be able
      // to say something positive as well as flag problems.
      const uplift = isToday && r.id === 1 ? 1.08 : 1;
      const fullDayOrders = Math.round(430 * r.scale * dayFactor * uplift);
      const orderCount = Math.max(1, Math.round(fullDayOrders * progress));

      let cashSales = 0;
      let dayCogs = 0;
      let daySales = 0;

      for (let i = 0; i < orderCount; i += 1) {
        const hour = rng.weighted(HOUR_WEIGHTS.filter(([h]) => !isToday || h <= nowHour));
        const minute = rng.int(0, 59);
        const channel = rng.weighted(CHANNELS.map((c) => [c, c.share * (c.key === 'delivery_app' && r.id === 3 ? 1.35 : 1)]));
        const payment = rng.weighted(PAYMENT_MIX[channel.key]);

        const itemCount = rng.weighted([[1, 18], [2, 30], [3, 26], [4, 16], [5, 10]]);
        const chosen = new Map();
        for (let k = 0; k < itemCount; k += 1) {
          const item = rng.weighted(menuWeights);
          const qty = rng.weighted([[1, 82], [2, 18]]);
          chosen.set(item.id, { item, qty: (chosen.get(item.id)?.qty ?? 0) + qty });
        }

        let gross = 0;
        let cogs = 0;
        let prep = 0;
        const lines = [];
        for (const { item, qty } of chosen.values()) {
          const unitCost = recipeCostAt(ctx, item, daysAgo);
          const scaledQty = Math.max(1, Math.round(qty * channel.aov));
          gross += item.price * scaledQty;
          cogs += unitCost * scaledQty;
          prep = Math.max(prep, item.prep_minutes);
          lines.push({ item, qty: scaledQty, unitCost });
          for (const [name, q] of item.recipe) {
            const ing = ctx.ingredientByName.get(name);
            usage.set(ing.id, (usage.get(ing.id) ?? 0) + q * scaledQty);
          }
        }
        for (const [name, q] of PACKAGING_PER_ORDER[channel.key]) {
          const ing = ctx.ingredientByName.get(name);
          cogs += ing.unit_cost * q;
          usage.set(ing.id, (usage.get(ing.id) ?? 0) + q);
        }

        const discountRate = rng.chance(channel.key === 'delivery_app' ? 0.34 : 0.11)
          ? rng.weighted([[0.1, 60], [0.15, 25], [0.2, 15]])
          : 0;
        const discount = round(gross * discountRate, 2);
        const taxable = gross - discount;
        const tax = round(taxable * 0.05, 2);
        const commission = round(taxable * channel.commission, 2);
        const status = rng.chance(0.012) ? (rng.chance(0.5) ? 'cancelled' : 'refunded') : 'completed';
        const refund = status === 'refunded' ? round(taxable, 2) : 0;
        const net = status === 'cancelled' ? 0 : round(taxable - refund, 2);

        // Kitchen slows down when the evening rush and delivery collide.
        const load = hour >= 19 && hour <= 21 ? rng.between(1.25, 1.75) : rng.between(0.9, 1.3);
        const prepMinutes = round(prep * load + (channel.commission > 0 ? rng.between(4, 11) : 0), 1);

        orderId += 1;
        addOrder({
          id: orderId,
          restaurant_id: r.id,
          business_date: date,
          placed_at: `${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`,
          channel: channel.key,
          payment_method: payment,
          gross: round(gross, 2),
          discount,
          tax,
          commission,
          net,
          cogs: status === 'cancelled' ? 0 : round(cogs, 2),
          prep_minutes: prepMinutes,
          status,
          refund,
        });
        for (const line of lines) {
          addOrderItem({
            order_id: orderId,
            menu_item_id: line.item.id,
            qty: line.qty,
            unit_price: line.item.price,
            unit_cost: round(line.unitCost, 2),
            line_total: round(line.item.price * line.qty, 2),
          });
        }
        if (payment === 'cash' && status !== 'cancelled') cashSales += net + tax;
        if (status !== 'cancelled') {
          dayCogs += cogs;
          daySales += net;
        }
      }

      // --- consumption ledger + inventory variance ----------------------
      for (const [ingredientId, qty] of usage) {
        const ing = ctx.ingredients[ingredientId - 1];
        // Kitchens issue a little more than the recipe says; chicken drifts most.
        const drift = ing.name === 'Chicken' ? rng.between(1.02, 1.06) : rng.between(0.985, 1.035);
        addConsumption({
          restaurant_id: r.id,
          business_date: date,
          ingredient_id: ingredientId,
          theoretical_qty: round(qty, 3),
          counted_qty: round(qty * drift, 3),
          value: round(qty * ing.unit_cost * priceFactor(ing.name, daysAgo), 2),
        });
        if (daysAgo <= 14) {
          const key = `${r.id}:${ingredientId}`;
          const entry = ctx.consumption.get(key) ?? { qty: 0, days: 0 };
          entry.qty += qty;
          entry.days += progress;
          ctx.consumption.set(key, entry);
        }
      }

      // --- wastage -------------------------------------------------------
      // Normally ~1.1% of sales; today's kitchen is having a bad day.
      const wastageFactor = isToday && r.id === 1 ? 1.62 : rng.jitter(0.35);
      const wastageBudget = daySales * 0.011 * wastageFactor;
      let logged = 0;
      const wasteCandidates = ctx.ingredients.filter((ing) => ing.category !== 'packaging');
      let guard = 0;
      while (logged < wastageBudget && guard < 40) {
        guard += 1;
        const ing = rng.weighted(wasteCandidates.map((c) => [c, usage.get(c.id) ?? 0.2]));
        const share = rng.between(0.08, 0.3);
        const qty = round(((wastageBudget * share) / ing.unit_cost), 3);
        if (qty <= 0) continue;
        const value = round(qty * ing.unit_cost, 2);
        // Today's spike is concentrated in chicken - the dashboard should be
        // able to name the culprit, not just the total.
        const reason = isToday && r.id === 1 && ing.name === 'Chicken'
          ? 'overproduction'
          : rng.weighted(WASTAGE_REASONS.map((w) => [w, w === 'prep_waste' ? 34 : 12]));
        addWastage({
          restaurant_id: r.id,
          business_date: date,
          ingredient_id: ing.id,
          qty,
          value,
          reason,
          logged_by: rng.pick(ctx.staffByRestaurant.get(r.id)).name,
          note: null,
        });
        logged += value;
      }

      // --- attendance and labour ----------------------------------------
      const roster = ctx.staffByRestaurant.get(r.id);
      for (const person of roster) {
        // Managers cover both services on a single day's pay, so the evening
        // row is recorded for coverage but carries no extra labour cost.
        const shifts = person.shift === 'both' ? ['morning', 'evening'] : [person.shift];
        for (const shift of shifts) {
          const paid = shift === 'morning' || person.shift !== 'both';
          let status = rng.weighted([['present', 92], ['late', 5], ['absent', 2], ['leave', 1]]);
          if (isToday && ctx.absentToday.has(person.id) && shift === 'evening') status = 'absent';
          const present = status === 'present' || status === 'late';
          const startHour = shift === 'morning' ? 9 : 16;
          const lateBy = status === 'late' ? rng.int(12, 55) : 0;
          const overtime = present && rng.chance(0.22) ? round(rng.between(0.5, 2.5), 1) : 0;
          const hours = present ? round(8 + overtime, 1) : 0;
          const hourly = person.daily_wage / 8;
          addAttendance({
            staff_id: person.id,
            restaurant_id: r.id,
            business_date: date,
            shift,
            status,
            check_in: present ? `${date}T${String(startHour).padStart(2, '0')}:${String(lateBy).padStart(2, '0')}:00` : null,
            check_out: present && (!isToday || nowHour >= startHour + 8) ? `${date}T${String(startHour + 8).padStart(2, '0')}:15:00` : null,
            hours: paid ? hours : 0,
            overtime_hours: paid ? overtime : 0,
            cost: present && paid ? round(person.daily_wage + overtime * hourly * 1.5, 2) : 0,
          });
        }
      }

      // --- expenses -------------------------------------------------------
      const dayOfMonth = Number(date.slice(8, 10));
      if (dayOfMonth === 1) {
        addExpense({ restaurant_id: r.id, business_date: date, category: 'rent', amount: round(285000 * r.scale, 0), mode: 'bank', note: 'Monthly rent' });
      }
      if (weekday(date) === 'Monday') {
        addExpense({ restaurant_id: r.id, business_date: date, category: 'utilities', amount: round(21500 * r.scale * rng.jitter(0.18), 0), mode: 'bank', note: 'Electricity, water, gas' });
      }
      if (weekday(date) === 'Thursday') {
        addExpense({ restaurant_id: r.id, business_date: date, category: 'maintenance', amount: round(6800 * r.scale * rng.jitter(0.3), 0), mode: 'bank', note: 'AMC and pest control' });
      }
      if (rng.chance(0.08)) {
        addExpense({ restaurant_id: r.id, business_date: date, category: 'repairs', amount: round(9400 * r.scale * rng.jitter(0.6), 0), mode: 'cash', note: rng.pick(['Chimney repair', 'Fridge servicing', 'Plumbing', 'POS printer']) });
      }
      const petty = round(1450 * r.scale * rng.jitter(0.4), 0);
      addExpense({ restaurant_id: r.id, business_date: date, category: 'petty_cash', amount: petty, mode: 'cash', note: 'Daily petty cash' });

      // --- cash reconciliation (only for closed days) ----------------------
      if (!isToday || nowHour >= 23) {
        const expected = round(cashSales - petty, 2);
        const variance = rng.chance(0.58) ? 0 : round(rng.between(-2600, 900), 0);
        addCash({
          restaurant_id: r.id,
          business_date: date,
          expected,
          actual: round(expected + variance, 2),
          variance,
          note: variance ? 'Counted at closing' : null,
        });
      }

      // --- customer feedback ----------------------------------------------
      const feedbackCount = Math.max(1, Math.round(rng.int(5, 12) * r.scale * progress));
      // Service-speed complaints have been climbing over the last week.
      const recentPressure = daysAgo <= 7 ? 2.1 : 1;
      for (let i = 0; i < feedbackCount; i += 1) {
        const [topic, rating, comment] = rng.weighted(
          FEEDBACK_TEMPLATES.map((t) => [t, t[0] === 'praise' ? 58 : (t[0] === 'service_speed' ? 12 * recentPressure : 10)]),
        );
        const isComplaint = rating <= 3 ? 1 : 0;
        addFeedback({
          restaurant_id: r.id,
          business_date: date,
          received_at: `${date}T${String(rng.int(12, Math.max(13, Math.min(22, nowHour)))).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00`,
          source: rng.weighted([['google', 30], ['delivery_app', 45], ['in_house', 25]]),
          rating,
          comment,
          topic,
          is_complaint: isComplaint,
          resolved: isComplaint && !isToday && rng.chance(0.8) ? 1 : 0,
          refund_amount: isComplaint && rng.chance(0.18) ? round(rng.between(120, 640), 0) : 0,
        });
      }

      // --- historic checklist completion -----------------------------------
      if (!isToday) {
        for (const list of ctx.checklists) {
          for (const item of list.items) {
            const done = rng.chance(0.94) ? 1 : 0;
            addTick({
              restaurant_id: r.id,
              business_date: date,
              item_id: item.id,
              done,
              done_at: done ? `${date}T${list.phase === 'opening' ? '09' : '23'}:${String(rng.int(10, 55)).padStart(2, '0')}:00` : null,
              done_by: done ? rng.pick(ctx.staffByRestaurant.get(r.id)).name : null,
            });
          }
        }
      }
    }
  }
  ctx.orderId = orderId;
}

// --------------------------------------------------------------- purchasing

function seedPurchasing(ctx) {
  const { db, rng, today, days } = ctx;
  const addPo = insert(db, 'purchase_orders', ['id', 'restaurant_id', 'supplier_id', 'status', 'created_at', 'expected_on', 'received_on', 'total', 'created_by', 'source', 'note']);
  const addPoItem = insert(db, 'purchase_order_items', ['po_id', 'ingredient_id', 'qty', 'unit_price', 'amount']);
  const addInvoice = insert(db, 'supplier_invoices', ['restaurant_id', 'supplier_id', 'po_id', 'amount', 'invoice_date', 'due_date', 'paid_on']);

  let poId = 0;
  const usageFor = (restaurantId, ingredientId) => {
    const entry = ctx.consumption.get(`${restaurantId}:${ingredientId}`);
    if (!entry || !entry.days) return 0;
    return entry.qty / entry.days;
  };

  for (const r of ctx.restaurants) {
    for (const supplier of ctx.suppliers) {
      // Perishables come in almost daily, groceries and packaging in bulk.
      const cadence = supplier.category === 'produce' || supplier.category === 'dairy' || supplier.category === 'meat' ? 2 : 9;
      for (let daysAgo = days - 2; daysAgo >= 1; daysAgo -= cadence) {
        const createdOn = addDays(today, -daysAgo);
        const items = supplier.supplies
          .map((name) => ctx.ingredientByName.get(name))
          .filter((ing) => ctx.supplierFor.get(ing.name) === supplier.id)
          .map((ing) => {
            const daily = usageFor(r.id, ing.id) || ing.min_stock / 6;
            const qty = round(Math.max(ing.min_stock * 0.4, daily * cadence * rng.between(1.05, 1.5)), 2);
            const unitPrice = round(ing.unit_cost * priceFactor(ing.name, daysAgo) * rng.jitter(0.02), 2);
            return { ingredient: ing, qty, unitPrice, amount: round(qty * unitPrice, 2) };
          })
          .filter((line) => line.qty > 0);
        if (!items.length) continue;

        const total = round(items.reduce((s, l) => s + l.amount, 0), 2);
        const receivedOn = addDays(createdOn, supplier.lead_time_days);
        poId += 1;
        addPo({
          id: poId,
          restaurant_id: r.id,
          supplier_id: supplier.id,
          status: 'received',
          created_at: `${createdOn}T10:${String(rng.int(0, 59)).padStart(2, '0')}:00`,
          expected_on: receivedOn,
          received_on: receivedOn,
          total,
          created_by: 'Purchase Manager',
          source: 'manual',
          note: null,
        });
        for (const line of items) {
          addPoItem({ po_id: poId, ingredient_id: line.ingredient.id, qty: line.qty, unit_price: line.unitPrice, amount: line.amount });
        }
        const invoiceDate = receivedOn;
        const dueDate = addDays(invoiceDate, supplier.payment_terms_days);
        // Invoices are settled on terms; the only arrears are the three the
        // flagship has actually let slip (added below), so the overdue figure
        // the dashboard shows is exact rather than incidental.
        const dueBefore = dueDate < today;
        addInvoice({
          restaurant_id: r.id,
          supplier_id: supplier.id,
          po_id: poId,
          amount: total,
          invoice_date: invoiceDate,
          due_date: dueDate,
          paid_on: dueBefore ? addDays(dueDate, -rng.int(0, 3)) : null,
        });
      }
    }
  }

  // The flagship has let three invoices slip past their due date. Exact amounts
  // so the alert copy and the ledger always agree.
  const overdueAmounts = [8600, 6300, 3500];
  overdueAmounts.forEach((amount, i) => {
    addInvoice({
      restaurant_id: 1,
      supplier_id: (i % ctx.suppliers.length) + 1,
      po_id: null,
      amount,
      invoice_date: addDays(today, -(18 + i * 4)),
      due_date: addDays(today, -(4 + i * 3)),
      paid_on: null,
    });
  });

  // Today: a purchase waiting on the restaurant head's approval.
  const meat = ctx.supplierByName.get('Coastal Meats & Seafood');
  const chicken = ctx.ingredientByName.get('Chicken');
  const mutton = ctx.ingredientByName.get('Mutton');
  poId += 1;
  const pendingLines = [
    { ing: chicken, qty: 100, price: 248 },
    { ing: mutton, qty: 10, price: 742 },
  ];
  const pendingTotal = round(pendingLines.reduce((s, l) => s + l.qty * l.price, 0), 2);
  addPo({
    id: poId,
    restaurant_id: 1,
    supplier_id: meat.id,
    status: 'pending_approval',
    created_at: `${today}T08:40:00`,
    expected_on: addDays(today, 1),
    received_on: null,
    total: pendingTotal,
    created_by: 'Purchase Manager',
    source: 'manual',
    note: 'Weekend meat indent - needs approval before 2pm cut-off',
  });
  for (const line of pendingLines) {
    addPoItem({ po_id: poId, ingredient_id: line.ing.id, qty: line.qty, unit_price: line.price, amount: round(line.qty * line.price, 2) });
  }
  ctx.poId = poId;
}

// -------------------------------------------------------------------- stock

function seedStock(ctx) {
  const { db, rng, today } = ctx;
  const addStock = insert(db, 'stock_levels', ['restaurant_id', 'ingredient_id', 'qty', 'updated_at']);
  const addBatch = insert(db, 'stock_batches', ['restaurant_id', 'ingredient_id', 'qty', 'unit_cost', 'received_on', 'expires_on']);
  const setLevels = db.prepare('UPDATE ingredients SET min_stock = ?, max_stock = ? WHERE id = ?');

  const flagship = ctx.restaurants[0];
  const dailyUse = (restaurantId, ingredientId) => {
    const entry = ctx.consumption.get(`${restaurantId}:${ingredientId}`);
    return entry && entry.days ? entry.qty / entry.days : 0;
  };
  // Reorder levels are only useful if they are derived from how fast the
  // kitchen actually gets through the item, so recompute them from consumption.
  const stepRound = (value) => {
    if (value >= 200) return Math.round(value / 10) * 10;
    if (value >= 50) return Math.round(value / 5) * 5;
    if (value >= 10) return Math.round(value);
    return Math.round(value * 2) / 2;
  };
  const coverPolicy = (ing) => {
    if (ing.shelf_life_days <= 5) return { min: 1.5, max: 3.5, stock: [1.7, 3.2] };
    if (ing.shelf_life_days <= 21) return { min: 3, max: 8, stock: [3.4, 7] };
    return { min: 6, max: 16, stock: [7, 14] };
  };

  // Deliberate shortages at the flagship so the dashboard has real problems to
  // work on: chicken is covered only if the pending purchase order is approved,
  // milk and paneer have nothing on the way at all.
  const engineered = { Chicken: 55, Milk: 16, Paneer: 4.2, Coriander: 1.4 };

  for (const ing of ctx.ingredients) {
    const daily = dailyUse(flagship.id, ing.id);
    if (daily > 0) {
      const policy = coverPolicy(ing);
      ing.min_stock = Math.max(1, stepRound(daily * policy.min));
      ing.max_stock = Math.max(ing.min_stock * 2, stepRound(daily * policy.max));
      setLevels.run(ing.min_stock, ing.max_stock, ing.id);
    }
  }

  for (const r of ctx.restaurants) {
    for (const ing of ctx.ingredients) {
      const daily = dailyUse(r.id, ing.id) || ing.min_stock / 5;
      const policy = coverPolicy(ing);
      let qty;
      if (r.id === flagship.id && engineered[ing.name] !== undefined) {
        qty = engineered[ing.name];
      } else {
        qty = round(daily * rng.between(policy.stock[0], policy.stock[1]), 2);
      }
      qty = round(Math.max(0.5, qty), 2);
      addStock({ restaurant_id: r.id, ingredient_id: ing.id, qty, updated_at: `${today}T08:15:00` });

      // Split what is on hand into received batches so expiry warnings and
      // stock levels can never disagree with each other.
      let remaining = qty;
      const batches = ing.shelf_life_days <= 21 ? rng.int(1, 3) : rng.int(1, 2);
      for (let b = 0; b < batches && remaining > 0.01; b += 1) {
        const share = b === batches - 1 ? remaining : round(remaining * rng.between(0.35, 0.7), 2);
        const age = Math.min(ing.shelf_life_days - 1, rng.int(0, Math.max(1, Math.round(ing.shelf_life_days * 0.45))));
        const receivedOn = addDays(today, -age);
        addBatch({
          restaurant_id: r.id,
          ingredient_id: ing.id,
          qty: share,
          unit_cost: ing.unit_cost,
          received_on: receivedOn,
          expires_on: addDays(receivedOn, ing.shelf_life_days),
        });
        remaining = round(remaining - share, 2);
      }
    }
  }
}

function seedTodayChecklist(ctx) {
  const { db, rng, today, nowHour } = ctx;
  const addTick = insert(db, 'checklist_ticks', ['restaurant_id', 'business_date', 'item_id', 'done', 'done_at', 'done_by']);
  for (const r of ctx.restaurants) {
    for (const list of ctx.checklists) {
      const isOpening = list.phase === 'opening';
      for (const item of list.items) {
        // Opening is nearly done; closing only starts late in the evening.
        const done = isOpening
          ? (item.sort < list.items.length - 1 ? 1 : 0)
          : (nowHour >= 23 && rng.chance(0.5) ? 1 : 0);
        addTick({
          restaurant_id: r.id,
          business_date: today,
          item_id: item.id,
          done,
          done_at: done ? `${today}T${isOpening ? '09' : '23'}:${String(rng.int(5, 55)).padStart(2, '0')}:00` : null,
          done_by: done ? rng.pick(ctx.staffByRestaurant.get(r.id)).name : null,
        });
      }
    }
  }
}

function summarise(db, today) {
  const counts = {};
  for (const table of ['restaurants', 'ingredients', 'menu_items', 'orders', 'order_items', 'wastage', 'attendance', 'purchase_orders', 'feedback']) {
    counts[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  }
  counts.today = today;
  return counts;
}

// ---------------------------------------------------------------------- CLI

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) args[key] = true;
    else { args[key] = next; i += 1; }
  }
  return args;
}

/** A database file that exists but has no schema is worse than none at all. */
function databaseIsUsable(path) {
  if (!existsSync(path)) return false;
  let db;
  try {
    db = openDatabase(path);
    return isSeeded(db);
  } catch {
    return false;
  } finally {
    try { db?.close(); } catch { /* already gone */ }
  }
}

function removeDatabaseFiles(path) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${path}${suffix}`, { force: true });
}

/**
 * A build killed outright leaves its temporary files behind. Clear the old
 * ones - anything recent might belong to a build running right now.
 */
function sweepAbandonedBuilds(path, olderThanMs = 10 * 60 * 1000) {
  const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.';
  const prefix = `${path.slice(directory.length + 1)}.building.`;
  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(prefix)) continue;
    const candidate = `${directory}/${entry}`;
    try {
      if (Date.now() - statSync(candidate).mtimeMs > olderThanMs) rmSync(candidate, { force: true });
    } catch { /* someone else cleaned it up */ }
  }
}

/**
 * Builds into a temporary file and moves it into place only once it is
 * complete, so an interrupted build - a closed window, two launches racing -
 * can never leave a half-written database behind.
 */
export function buildDatabaseFile(path, options = {}) {
  const buildPath = `${path}.building.${process.pid}`;
  sweepAbandonedBuilds(path);
  removeDatabaseFiles(buildPath);
  try {
    const db = openDatabase(buildPath);
    const summary = seedDatabase(db, options);
    // Fold the write-ahead log back in so the finished database is one file.
    db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    db.close();
    removeDatabaseFiles(path);
    renameSync(buildPath, path);
    return summary;
  } catch (error) {
    removeDatabaseFiles(buildPath);
    throw error;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const path = args.db ?? DEFAULT_DB_PATH;

  if (args.ensure && databaseIsUsable(path)) {
    process.exit(0);
  }
  if (!args.ensure && !args.force && existsSync(path)) {
    console.error(`${path} already exists. Re-run with --force to rebuild it.`);
    process.exit(1);
  }
  if (args.ensure && existsSync(path)) {
    console.log('The existing data file is incomplete - rebuilding it.');
  }

  const started = Date.now();
  const summary = buildDatabaseFile(path, {
    today: typeof args.today === 'string' ? args.today : undefined,
    days: args.days ? Number(args.days) : undefined,
    nowHour: typeof args.now === 'string' ? Number(args.now.split(':')[0]) : undefined,
    seed: args.seed ? Number(args.seed) : undefined,
  });
  console.log(`Seeded ${path} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  for (const [key, value] of Object.entries(summary)) console.log(`  ${key.padEnd(16)} ${value}`);
}

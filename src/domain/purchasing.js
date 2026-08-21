// Purchasing turns "we are running out" into a supplier order, and turns
// purchase history into supplier intelligence: who is getting expensive, who
// delivers late, and what we owe today.

import { all, get, run, scope, transaction } from '../db/index.js';
import { addDays } from '../lib/dates.js';
import { round } from '../lib/format.js';

export function listSuppliers(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'po.restaurant_id');
  const sInv = scope(restaurantId, 'si.restaurant_id');
  const rows = all(db, `
    SELECT s.*,
           (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id${s.clause}) AS orders,
           (SELECT COALESCE(SUM(po.total), 0) FROM purchase_orders po
              WHERE po.supplier_id = s.id AND po.created_at >= ?${s.clause}) AS spend_30d,
           (SELECT COALESCE(SUM(si.amount), 0) FROM supplier_invoices si
              WHERE si.supplier_id = s.id AND si.paid_on IS NULL${sInv.clause}) AS outstanding,
           (SELECT COALESCE(SUM(si.amount), 0) FROM supplier_invoices si
              WHERE si.supplier_id = s.id AND si.paid_on IS NULL AND si.due_date < ?${sInv.clause}) AS overdue
    FROM suppliers s ORDER BY spend_30d DESC
  `, ...s.params, addDays(date, -30), ...s.params, ...sInv.params, date, ...sInv.params);
  return rows;
}

export function listPurchaseOrders(db, { restaurantId = 0, status, limit = 40 } = {}) {
  const s = scope(restaurantId, 'po.restaurant_id');
  const statusClause = status ? ' AND po.status = ?' : '';
  return all(db, `
    SELECT po.*, s.name AS supplier_name, r.name AS restaurant_name,
           (SELECT COUNT(*) FROM purchase_order_items i WHERE i.po_id = po.id) AS line_count
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    JOIN restaurants r ON r.id = po.restaurant_id
    WHERE 1 = 1${s.clause}${statusClause}
    ORDER BY po.created_at DESC LIMIT ?
  `, ...s.params, ...(status ? [status] : []), limit);
}

export function getPurchaseOrder(db, id) {
  const po = get(db, `
    SELECT po.*, s.name AS supplier_name, s.contact, s.payment_terms_days, r.name AS restaurant_name
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    JOIN restaurants r ON r.id = po.restaurant_id
    WHERE po.id = ?
  `, id);
  if (!po) return null;
  po.items = all(db, `
    SELECT i.*, ing.name, ing.unit, ing.category
    FROM purchase_order_items i JOIN ingredients ing ON ing.id = i.ingredient_id
    WHERE i.po_id = ? ORDER BY i.amount DESC
  `, id);
  return po;
}

export function pendingApprovals(db, { restaurantId = 0 } = {}) {
  return listPurchaseOrders(db, { restaurantId, status: 'pending_approval', limit: 20 });
}

export function payables(db, { date, restaurantId = 0 } = {}) {
  const s = scope(restaurantId, 'si.restaurant_id');
  const rows = all(db, `
    SELECT si.*, s.name AS supplier_name
    FROM supplier_invoices si JOIN suppliers s ON s.id = si.supplier_id
    WHERE si.paid_on IS NULL${s.clause}
    ORDER BY si.due_date
  `, ...s.params);
  const overdue = rows.filter((r) => r.due_date < date);
  return {
    invoices: rows,
    outstanding: round(rows.reduce((sum, r) => sum + r.amount, 0)),
    overdue,
    overdueTotal: round(overdue.reduce((sum, r) => sum + r.amount, 0)),
    dueThisWeek: rows.filter((r) => r.due_date >= date && r.due_date <= addDays(date, 7)),
  };
}

/**
 * Ingredient price movement over the window, from supplier price snapshots.
 * This is what lets the product say "chicken is up 12%" instead of leaving the
 * restaurant head to notice it in a food cost number weeks later.
 */
export function priceMovements(db, { date, days = 30, minPct = 3, perIngredient = false } = {}) {
  const from = addDays(date, -days);
  const rows = all(db, `
    WITH latest AS (
      SELECT ingredient_id, supplier_id, price, effective_on,
             ROW_NUMBER() OVER (PARTITION BY ingredient_id, supplier_id ORDER BY effective_on DESC) AS rn
      FROM supplier_prices WHERE effective_on <= ?
    ),
    earliest AS (
      SELECT ingredient_id, supplier_id, price, effective_on,
             ROW_NUMBER() OVER (PARTITION BY ingredient_id, supplier_id ORDER BY effective_on ASC) AS rn
      FROM supplier_prices WHERE effective_on >= ? AND effective_on <= ?
    )
    SELECT i.name, i.unit, i.category, s.name AS supplier_name,
           ROUND(e.price, 2) AS old_price, ROUND(l.price, 2) AS new_price,
           ROUND(100.0 * (l.price - e.price) / e.price, 1) AS change_pct
    FROM latest l
    JOIN earliest e ON e.ingredient_id = l.ingredient_id AND e.supplier_id = l.supplier_id AND e.rn = 1
    JOIN ingredients i ON i.id = l.ingredient_id
    JOIN suppliers s ON s.id = l.supplier_id
    WHERE l.rn = 1
    ORDER BY ABS(change_pct) DESC
  `, date, from, date);
  const filtered = rows.filter((r) => Math.abs(r.change_pct) >= minPct);
  if (!perIngredient) return filtered;
  // One line per ingredient - the sharpest move across its suppliers.
  const best = new Map();
  for (const row of filtered) {
    const seen = best.get(row.name);
    if (!seen || Math.abs(row.change_pct) > Math.abs(seen.change_pct)) best.set(row.name, row);
  }
  return [...best.values()].sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct));
}

/** Where the same ingredient is available from more than one supplier. */
export function supplierComparison(db, { date }) {
  return all(db, `
    WITH latest AS (
      SELECT ingredient_id, supplier_id, price,
             ROW_NUMBER() OVER (PARTITION BY ingredient_id, supplier_id ORDER BY effective_on DESC) AS rn
      FROM supplier_prices WHERE effective_on <= ?
    ),
    current AS (SELECT * FROM latest WHERE rn = 1)
    SELECT i.name, i.unit,
           MIN(c.price) AS best_price, MAX(c.price) AS worst_price,
           ROUND(MAX(c.price) - MIN(c.price), 2) AS gap,
           ROUND(100.0 * (MAX(c.price) - MIN(c.price)) / MIN(c.price), 1) AS gap_pct,
           (SELECT s.name FROM current c2 JOIN suppliers s ON s.id = c2.supplier_id
             WHERE c2.ingredient_id = i.id ORDER BY c2.price ASC LIMIT 1) AS cheapest_supplier,
           (SELECT s.name FROM current c2 JOIN suppliers s ON s.id = c2.supplier_id
             WHERE c2.ingredient_id = i.id ORDER BY c2.price DESC LIMIT 1) AS dearest_supplier
    FROM current c JOIN ingredients i ON i.id = c.ingredient_id
    GROUP BY i.id HAVING COUNT(*) > 1 AND gap > 0
    ORDER BY gap_pct DESC
  `, date);
}

/** Delivery reliability: did the goods arrive when the PO said they would. */
export function supplierReliability(db, { date, restaurantId = 0, days = 30 } = {}) {
  const s = scope(restaurantId, 'po.restaurant_id');
  return all(db, `
    SELECT su.name AS supplier_name, su.id AS supplier_id,
           COUNT(*) AS deliveries,
           COUNT(*) FILTER (WHERE po.received_on > po.expected_on) AS late,
           ROUND(COALESCE(SUM(po.total), 0), 2) AS spend
    FROM purchase_orders po JOIN suppliers su ON su.id = po.supplier_id
    WHERE po.status = 'received' AND po.received_on >= ?${s.clause}
    GROUP BY su.id ORDER BY spend DESC
  `, addDays(date, -days), ...s.params);
}

export function currentPrice(db, ingredientId, { supplierId, date } = {}) {
  const row = get(db, `
    SELECT price, supplier_id FROM supplier_prices
    WHERE ingredient_id = ?${supplierId ? ' AND supplier_id = ?' : ''}${date ? ' AND effective_on <= ?' : ''}
    ORDER BY effective_on DESC, price ASC LIMIT 1
  `, ingredientId, ...(supplierId ? [supplierId] : []), ...(date ? [date] : []));
  return row;
}

/** Cheapest current supplier for an ingredient - the default when raising a PO. */
export function preferredSupplier(db, ingredientId, date) {
  return get(db, `
    WITH latest AS (
      SELECT supplier_id, price,
             ROW_NUMBER() OVER (PARTITION BY supplier_id ORDER BY effective_on DESC) AS rn
      FROM supplier_prices WHERE ingredient_id = ? AND effective_on <= ?
    )
    SELECT l.supplier_id, l.price, s.name, s.lead_time_days, s.payment_terms_days
    FROM latest l JOIN suppliers s ON s.id = l.supplier_id
    WHERE l.rn = 1 ORDER BY l.price ASC LIMIT 1
  `, ingredientId, date);
}

/**
 * Raise a purchase order. Lines are [{ ingredientId, qty }]; pricing and
 * supplier default to the cheapest current source, which is what the
 * "Create purchase order" button on an inventory alert hands over.
 */
export function createPurchaseOrder(db, { restaurantId, supplierId, lines, date, createdBy = 'Restaurant Head', source = 'manual', note = null, status = 'pending_approval' }) {
  if (!restaurantId) throw new Error('A purchase order belongs to one restaurant - pick a branch first.');
  if (!lines?.length) throw new Error('A purchase order needs at least one line.');

  return transaction(db, () => {
    const priced = lines.map((line) => {
      const qty = Number(line.qty);
      if (!(qty > 0)) throw new Error('Purchase order quantities must be greater than zero.');
      const preferred = preferredSupplier(db, line.ingredientId, date);
      const unitPrice = Number(line.unitPrice ?? preferred?.price ?? get(db, 'SELECT unit_cost AS price FROM ingredients WHERE id = ?', line.ingredientId)?.price ?? 0);
      return { ingredientId: line.ingredientId, qty: round(qty, 2), unitPrice: round(unitPrice, 2), amount: round(qty * unitPrice, 2), supplierId: preferred?.supplier_id };
    });

    const resolvedSupplier = supplierId ?? priced[0].supplierId;
    const supplier = get(db, 'SELECT * FROM suppliers WHERE id = ?', resolvedSupplier);
    if (!supplier) throw new Error('Unknown supplier.');

    const total = round(priced.reduce((sum, l) => sum + l.amount, 0));
    const result = run(db, `
      INSERT INTO purchase_orders (restaurant_id, supplier_id, status, created_at, expected_on, total, created_by, source, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, restaurantId, resolvedSupplier, status, `${date}T${new Date().toISOString().slice(11, 19)}`,
       addDays(date, supplier.lead_time_days), total, createdBy, source, note);
    const poId = Number(result.lastInsertRowid);
    for (const line of priced) {
      run(db, 'INSERT INTO purchase_order_items (po_id, ingredient_id, qty, unit_price, amount) VALUES (?, ?, ?, ?, ?)',
        poId, line.ingredientId, line.qty, line.unitPrice, line.amount);
    }
    return getPurchaseOrder(db, poId);
  });
}

export function approvePurchaseOrder(db, id, { approvedBy = 'Restaurant Head' } = {}) {
  const po = getPurchaseOrder(db, id);
  if (!po) throw new Error('Purchase order not found.');
  if (po.status !== 'pending_approval' && po.status !== 'draft') {
    throw new Error(`Purchase order is already ${po.status}.`);
  }
  run(db, 'UPDATE purchase_orders SET status = ?, note = COALESCE(note, ?) WHERE id = ?',
    'approved', `Approved by ${approvedBy}`, id);
  return getPurchaseOrder(db, id);
}

/** Receiving a PO moves stock, records a batch and raises the supplier invoice. */
export function receivePurchaseOrder(db, id, { date, receivedOn }) {
  const po = getPurchaseOrder(db, id);
  if (!po) throw new Error('Purchase order not found.');
  if (po.status === 'received') throw new Error('Purchase order has already been received.');
  const when = receivedOn ?? date;

  return transaction(db, () => {
    for (const line of po.items) {
      run(db, `
        INSERT INTO stock_levels (restaurant_id, ingredient_id, qty, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT (restaurant_id, ingredient_id) DO UPDATE SET qty = qty + excluded.qty, updated_at = excluded.updated_at
      `, po.restaurant_id, line.ingredient_id, line.qty, `${when}T10:00:00`);
      const shelfLife = get(db, 'SELECT shelf_life_days FROM ingredients WHERE id = ?', line.ingredient_id).shelf_life_days;
      run(db, `
        INSERT INTO stock_batches (restaurant_id, ingredient_id, qty, unit_cost, received_on, expires_on)
        VALUES (?, ?, ?, ?, ?, ?)
      `, po.restaurant_id, line.ingredient_id, line.qty, line.unit_price, when, addDays(when, shelfLife));
    }
    run(db, 'UPDATE purchase_orders SET status = ?, received_on = ? WHERE id = ?', 'received', when, id);
    run(db, `
      INSERT INTO supplier_invoices (restaurant_id, supplier_id, po_id, amount, invoice_date, due_date, paid_on)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `, po.restaurant_id, po.supplier_id, id, po.total, when, addDays(when, po.payment_terms_days));
    return getPurchaseOrder(db, id);
  });
}

export function purchaseSpend(db, { date, restaurantId = 0, days = 30 } = {}) {
  const s = scope(restaurantId, 'po.restaurant_id');
  return all(db, `
    SELECT i.category, ROUND(SUM(poi.amount), 2) AS amount
    FROM purchase_order_items poi
    JOIN purchase_orders po ON po.id = poi.po_id
    JOIN ingredients i ON i.id = poi.ingredient_id
    WHERE po.created_at >= ? AND po.status IN ('received', 'approved')${s.clause}
    GROUP BY i.category ORDER BY amount DESC
  `, addDays(date, -days), ...s.params);
}

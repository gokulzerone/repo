-- Restaurant Operations Command Center - operational data model.
-- Everything the daily dashboard shows is derived from these tables.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE restaurants (
  id           INTEGER PRIMARY KEY,
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  region       TEXT NOT NULL,
  city         TEXT NOT NULL,
  seats        INTEGER NOT NULL,
  opened_on    TEXT NOT NULL
);

-- Per-restaurant operating targets. Alerts compare actuals against these.
CREATE TABLE targets (
  restaurant_id     INTEGER PRIMARY KEY REFERENCES restaurants(id),
  food_cost_pct     REAL NOT NULL,
  labour_cost_pct   REAL NOT NULL,
  wastage_pct       REAL NOT NULL,
  daily_sales       REAL NOT NULL,
  min_rating        REAL NOT NULL
);

CREATE TABLE ingredients (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  category        TEXT NOT NULL,          -- meat / dairy / produce / grain / grocery / packaging
  unit            TEXT NOT NULL,          -- kg / l / pcs
  unit_cost       REAL NOT NULL,          -- current landed cost per unit
  min_stock       REAL NOT NULL,          -- reorder level
  max_stock       REAL NOT NULL,          -- par level
  shelf_life_days INTEGER NOT NULL
);

-- Current stock on hand, one row per restaurant + ingredient.
CREATE TABLE stock_levels (
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty           REAL NOT NULL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (restaurant_id, ingredient_id)
);

-- Received batches, used for expiry tracking and inventory valuation.
CREATE TABLE stock_batches (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty           REAL NOT NULL,
  unit_cost     REAL NOT NULL,
  received_on   TEXT NOT NULL,
  expires_on    TEXT NOT NULL
);

CREATE TABLE suppliers (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  category           TEXT NOT NULL,
  contact            TEXT NOT NULL,
  payment_terms_days INTEGER NOT NULL,
  lead_time_days     INTEGER NOT NULL
);

-- Price history per supplier + ingredient. Drives "price increased 12%" intelligence.
CREATE TABLE supplier_prices (
  id            INTEGER PRIMARY KEY,
  supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  price         REAL NOT NULL,
  effective_on  TEXT NOT NULL
);

CREATE TABLE purchase_orders (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
  status        TEXT NOT NULL,            -- draft / pending_approval / approved / received / cancelled
  created_at    TEXT NOT NULL,
  expected_on   TEXT NOT NULL,
  received_on   TEXT,
  total         REAL NOT NULL,
  created_by    TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'manual',  -- manual / alert (the Detect->Act loop)
  note          TEXT
);

CREATE TABLE purchase_order_items (
  id             INTEGER PRIMARY KEY,
  po_id          INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  ingredient_id  INTEGER NOT NULL REFERENCES ingredients(id),
  qty            REAL NOT NULL,
  unit_price     REAL NOT NULL,
  amount         REAL NOT NULL
);

CREATE TABLE supplier_invoices (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
  po_id         INTEGER REFERENCES purchase_orders(id),
  amount        REAL NOT NULL,
  invoice_date  TEXT NOT NULL,
  due_date      TEXT NOT NULL,
  paid_on       TEXT
);

CREATE TABLE menu_items (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL,
  price        REAL NOT NULL,
  prep_minutes INTEGER NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE recipe_items (
  menu_item_id  INTEGER NOT NULL REFERENCES menu_items(id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty           REAL NOT NULL,
  PRIMARY KEY (menu_item_id, ingredient_id)
);

CREATE TABLE orders (
  id             INTEGER PRIMARY KEY,
  restaurant_id  INTEGER NOT NULL REFERENCES restaurants(id),
  business_date  TEXT NOT NULL,
  placed_at      TEXT NOT NULL,
  channel        TEXT NOT NULL,   -- dine_in / takeaway / delivery_app / website / phone
  payment_method TEXT NOT NULL,   -- cash / card / upi / online
  gross          REAL NOT NULL,   -- menu value before discount
  discount       REAL NOT NULL,
  tax            REAL NOT NULL,
  commission     REAL NOT NULL,   -- marketplace fee
  net            REAL NOT NULL,   -- what the restaurant keeps, ex-tax, ex-commission
  cogs           REAL NOT NULL,   -- recipe cost of what was sold
  prep_minutes   REAL NOT NULL,
  status         TEXT NOT NULL,   -- completed / cancelled / refunded
  refund         REAL NOT NULL DEFAULT 0
);

CREATE TABLE order_items (
  id           INTEGER PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders(id),
  menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
  qty          INTEGER NOT NULL,
  unit_price   REAL NOT NULL,
  unit_cost    REAL NOT NULL,
  line_total   REAL NOT NULL
);

CREATE TABLE wastage (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty           REAL NOT NULL,
  value         REAL NOT NULL,
  reason        TEXT NOT NULL,   -- spoilage / overproduction / expired / prep_waste / returned / damaged
  logged_by     TEXT NOT NULL,
  note          TEXT
);

CREATE TABLE expenses (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  category      TEXT NOT NULL,   -- utilities / rent / repairs / maintenance / staff / petty_cash / commission / other
  amount        REAL NOT NULL,
  mode          TEXT NOT NULL,   -- cash / bank / upi
  note          TEXT
);

CREATE TABLE cash_recon (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  expected      REAL NOT NULL,
  actual        REAL NOT NULL,
  variance      REAL NOT NULL,
  note          TEXT,
  UNIQUE (restaurant_id, business_date)
);

CREATE TABLE staff (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  name          TEXT NOT NULL,
  role          TEXT NOT NULL,        -- chef / cook / server / cashier / cleaner / manager
  department    TEXT NOT NULL,        -- kitchen / service / cleaning / management
  daily_wage    REAL NOT NULL,
  phone         TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1
);

-- Required headcount per shift, per department. Shortfall drives staffing alerts.
CREATE TABLE shift_requirements (
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  shift         TEXT NOT NULL,        -- morning / evening
  department    TEXT NOT NULL,
  required      INTEGER NOT NULL,
  PRIMARY KEY (restaurant_id, shift, department)
);

CREATE TABLE attendance (
  id             INTEGER PRIMARY KEY,
  staff_id       INTEGER NOT NULL REFERENCES staff(id),
  restaurant_id  INTEGER NOT NULL REFERENCES restaurants(id),
  business_date  TEXT NOT NULL,
  shift          TEXT NOT NULL,
  status         TEXT NOT NULL,       -- present / late / absent / leave
  check_in       TEXT,
  check_out      TEXT,
  hours          REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0,
  cost           REAL NOT NULL DEFAULT 0,
  UNIQUE (staff_id, business_date, shift)
);

CREATE TABLE feedback (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  received_at   TEXT NOT NULL,
  source        TEXT NOT NULL,        -- google / delivery_app / in_house
  rating        INTEGER NOT NULL,
  comment       TEXT NOT NULL,
  topic         TEXT NOT NULL,        -- service_speed / food_quality / packaging / pricing / cleanliness / praise
  is_complaint  INTEGER NOT NULL DEFAULT 0,
  resolved      INTEGER NOT NULL DEFAULT 0,
  refund_amount REAL NOT NULL DEFAULT 0
);

CREATE TABLE checklists (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL,
  phase TEXT NOT NULL,                -- opening / closing
  role  TEXT NOT NULL
);

CREATE TABLE checklist_items (
  id           INTEGER PRIMARY KEY,
  checklist_id INTEGER NOT NULL REFERENCES checklists(id),
  label        TEXT NOT NULL,
  sort         INTEGER NOT NULL
);

CREATE TABLE checklist_ticks (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  item_id       INTEGER NOT NULL REFERENCES checklist_items(id),
  done          INTEGER NOT NULL DEFAULT 0,
  done_at       TEXT,
  done_by       TEXT,
  UNIQUE (restaurant_id, business_date, item_id)
);

-- Alerts are recomputed from live data on every request; this table only
-- remembers what the restaurant head has already acknowledged or resolved.
CREATE TABLE alert_state (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  alert_key     TEXT NOT NULL,
  status        TEXT NOT NULL,        -- ack / resolved
  updated_at    TEXT NOT NULL,
  note          TEXT,
  UNIQUE (restaurant_id, business_date, alert_key)
);

-- Product KPI: questions asked of the AI restaurant manager.
CREATE TABLE assistant_log (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER,
  asked_at      TEXT NOT NULL,
  question      TEXT NOT NULL,
  intent        TEXT NOT NULL
);

-- North-star metric: problems detected vs problems resolved, per day.
CREATE TABLE resolution_log (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  business_date TEXT NOT NULL,
  alert_key     TEXT NOT NULL,
  action        TEXT NOT NULL,
  resolved_at   TEXT NOT NULL
);

CREATE INDEX idx_orders_date ON orders (business_date, restaurant_id);
CREATE INDEX idx_orders_rest ON orders (restaurant_id, business_date);
CREATE INDEX idx_order_items_order ON order_items (order_id);
CREATE INDEX idx_order_items_menu ON order_items (menu_item_id);
CREATE INDEX idx_wastage_date ON wastage (business_date, restaurant_id);
CREATE INDEX idx_attendance_date ON attendance (business_date, restaurant_id);
CREATE INDEX idx_feedback_date ON feedback (business_date, restaurant_id);
CREATE INDEX idx_expenses_date ON expenses (business_date, restaurant_id);
CREATE INDEX idx_batches_expiry ON stock_batches (restaurant_id, expires_on);
CREATE INDEX idx_prices_ing ON supplier_prices (ingredient_id, effective_on);

-- Theoretical consumption ledger, posted per trading day from what was sold.
-- counted_qty is what the kitchen physically issued; the gap is inventory variance.
CREATE TABLE ingredient_consumption (
  id              INTEGER PRIMARY KEY,
  restaurant_id   INTEGER NOT NULL REFERENCES restaurants(id),
  business_date   TEXT NOT NULL,
  ingredient_id   INTEGER NOT NULL REFERENCES ingredients(id),
  theoretical_qty REAL NOT NULL,
  counted_qty     REAL NOT NULL,
  value           REAL NOT NULL,
  UNIQUE (restaurant_id, business_date, ingredient_id)
);

CREATE INDEX idx_consumption_lookup ON ingredient_consumption (restaurant_id, ingredient_id, business_date);

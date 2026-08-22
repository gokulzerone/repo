// Thin wrapper over node:sqlite so the rest of the app never touches the
// driver directly. No ORM on purpose: restaurant reporting is aggregate-heavy
// and SQL expresses it far more clearly than a query builder would.

import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

export const DEFAULT_DB_PATH = process.env.OPS_DB ?? join(root, 'data', 'ops.db');
export const SCHEMA_PATH = join(here, 'schema.sql');

let cached = null;

export function openDatabase(path = DEFAULT_DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

export function createSchema(db) {
  db.exec(readFileSync(SCHEMA_PATH, 'utf8'));
  return db;
}

/** True once the schema is in place - an empty file is not a usable database. */
export function isSeeded(db) {
  try {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'restaurants'").get());
  } catch {
    return false;
  }
}

/** Process-wide connection used by the HTTP layer. */
export function getDatabase() {
  if (!cached) {
    if (DEFAULT_DB_PATH !== ':memory:' && !existsSync(DEFAULT_DB_PATH)) {
      throw new Error(
        `No database at ${DEFAULT_DB_PATH}. Run "npm run seed" to build the demo restaurant.`,
      );
    }
    const db = openDatabase(DEFAULT_DB_PATH);
    if (!isSeeded(db)) {
      db.close();
      throw new Error(
        `The database at ${DEFAULT_DB_PATH} is empty or incomplete - a data build was probably interrupted.\n`
        + 'Run "npm run seed" to rebuild it.',
      );
    }
    cached = db;
  }
  return cached;
}

export function closeDatabase() {
  if (cached) {
    cached.close();
    cached = null;
  }
}

/** all(db, sql, ...params) -> plain objects (node:sqlite returns null-prototype rows). */
export function all(db, sql, ...params) {
  return db
    .prepare(sql)
    .all(...params)
    .map((row) => ({ ...row }));
}

export function get(db, sql, ...params) {
  const row = db.prepare(sql).get(...params);
  return row ? { ...row } : undefined;
}

export function run(db, sql, ...params) {
  return db.prepare(sql).run(...params);
}

/** Wrap a function in a transaction; returns whatever the function returns. */
export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Restaurant scope helper. The dashboard supports "all branches" (id 0/undefined)
 * and a single branch, and every query needs the same optional filter.
 */
export function scope(restaurantId, column = 'restaurant_id') {
  const id = Number(restaurantId);
  if (!id) return { clause: '', params: [] };
  return { clause: ` AND ${column} = ?`, params: [id] };
}

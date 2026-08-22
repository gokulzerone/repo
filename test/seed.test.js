import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildDatabaseFile } from '../src/db/seed.js';
import { openDatabase, isSeeded } from '../src/db/index.js';

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'ops-seed-'));
  return { dir, path: join(dir, 'ops.db'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const options = { today: '2026-08-21', days: 14, nowHour: 23, seed: 7 };

test('a built database is usable and leaves no temporary files behind', (t) => {
  const ws = workspace();
  t.after(ws.cleanup);

  const summary = buildDatabaseFile(ws.path, options);
  assert.equal(summary.restaurants, 3);
  assert.ok(summary.orders > 0);

  assert.deepEqual(readdirSync(ws.dir), ['ops.db'], 'no -wal, -shm or .building files should survive');

  const db = openDatabase(ws.path);
  assert.ok(isSeeded(db));
  db.close();
});

test('an empty or half-built file is replaced, not trusted', (t) => {
  const ws = workspace();
  t.after(ws.cleanup);

  // This is exactly what an interrupted first run used to leave behind.
  writeFileSync(ws.path, '');
  const empty = openDatabase(ws.path);
  assert.equal(isSeeded(empty), false, 'an empty file is not a usable database');
  empty.close();

  buildDatabaseFile(ws.path, options);
  const rebuilt = openDatabase(ws.path);
  assert.ok(isSeeded(rebuilt));
  assert.ok(rebuilt.prepare('SELECT COUNT(*) AS n FROM restaurants').get().n > 0);
  rebuilt.close();
});

test('a failed build never overwrites the database already in place', (t) => {
  const ws = workspace();
  t.after(ws.cleanup);

  buildDatabaseFile(ws.path, options);
  const before = (() => {
    const db = openDatabase(ws.path);
    const n = db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
    db.close();
    return n;
  })();

  assert.throws(() => buildDatabaseFile(ws.path, { ...options, today: 'not-a-date' }));

  const db = openDatabase(ws.path);
  assert.ok(isSeeded(db), 'the working database survives a failed rebuild');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, before);
  db.close();
  assert.deepEqual(readdirSync(ws.dir), ['ops.db'], 'the failed attempt cleans up after itself');
});

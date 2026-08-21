// Shared test fixture: a deterministic in-memory restaurant group.

import { openDatabase } from '../src/db/index.js';
import { seedDatabase } from '../src/db/seed.js';

export const TODAY = '2026-08-21';

let cached = null;

/** One seeded database shared by the whole test run - seeding is the slow bit. */
export function testDatabase() {
  if (!cached) {
    const db = openDatabase(':memory:');
    seedDatabase(db, { today: TODAY, days: 42, nowHour: 23, seed: 424242 });
    cached = db;
  }
  return cached;
}

/** A throwaway copy for tests that write. */
export function freshDatabase(options = {}) {
  const db = openDatabase(':memory:');
  seedDatabase(db, { today: TODAY, days: 28, nowHour: 23, seed: 99, ...options });
  return db;
}

export const scope = { date: TODAY, restaurantId: 1 };

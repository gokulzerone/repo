#!/usr/bin/env node
// Entry point. `npm run seed` builds the demo data, `npm start` serves it.

import { createApp } from './src/http/server.js';
import { getDatabase, DEFAULT_DB_PATH } from './src/db/index.js';

const port = Number(process.env.PORT) || 3000;

let db;
try {
  db = getDatabase();
} catch (error) {
  console.error(`\n${error.message}\n`);
  process.exit(1);
}

const server = createApp(db);

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\nPort ${port} is already in use - something else is running there.`);
    console.error(`Start on a different port with: PORT=${port + 1} npm start\n`);
    process.exit(1);
  }
  throw error;
});

server.listen(port, () => {
  console.log(`Restaurant Command Center running at http://localhost:${port}`);
  console.log(`Database: ${DEFAULT_DB_PATH}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}

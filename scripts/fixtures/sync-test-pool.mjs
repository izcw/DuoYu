import assert from 'node:assert/strict';
import pg from '../../../DuoYu-Backend/server/sync/node_modules/pg/lib/index.js';

// Use the same disposable local database contract as auth-isolated.mjs.
// Retain the development defaults for the existing docker-compose service.
export function createSyncTestPool() {
  const dsn = new URL(
    process.env.DUOYU_TEST_DATABASE_URL ||
      'postgres://duoyu:duoyu_dev_only@127.0.0.1:55432/duoyu_sync_test',
  );
  assert.ok(['postgres:', 'postgresql:'].includes(dsn.protocol));
  assert.ok(['localhost', '127.0.0.1'].includes(dsn.hostname));
  assert.equal(dsn.pathname, '/duoyu_sync_test');
  return new pg.Pool({
    host: dsn.hostname,
    port: Number(dsn.port || 5432),
    user: decodeURIComponent(dsn.username),
    password: decodeURIComponent(dsn.password),
    database: 'duoyu_sync_test',
  });
}

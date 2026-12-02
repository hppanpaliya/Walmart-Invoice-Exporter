'use strict';

/**
 * OrderDb inactivity retention (Settings → Advanced, ON by default): if the
 * extension hasn't been used in N days, ALL saved data is wiped in one shot —
 * NOT per-order aging. An active user's clock (lastUsedAt, reset by markUsed)
 * keeps resetting, so they never lose data.
 */

// Vitest 4 is ESM-only (require('vitest') throws), so the ported files use
// `import`; the shared sandbox helper stays CJS via Vite's interop.
import { test, expect } from 'vitest';
import assert from 'node:assert/strict';
import { loadSandbox, evalIn } from './helpers/sandbox';

const DAY = 24 * 60 * 60 * 1000;

function loadDb() {
  return loadSandbox({ scripts: ['utils.js', 'orderdb.js'] });
}

function setLocal(sandbox, obj) {
  return new Promise((resolve) => sandbox.chrome.storage.local.set(obj, resolve));
}

test('enforceInactivityRetention: wipes EVERYTHING when unused past the window', async () => {
  const sandbox = loadDb();
  const OrderDb = evalIn(sandbox, 'OrderDb');
  await OrderDb.putSummaries({ '1': { orderDate: '2026-01-01T00:00:00.000Z' } }, {}, 'WALMART_US');
  await OrderDb.putSummaries({ '2': { orderDate: '2026-02-01T00:00:00.000Z' } }, {}, 'WALMART_CA');

  // Enabled (default), 30-day window, last used 40 days ago → wipe all.
  await setLocal(sandbox, { dataRetentionDays: 30, lastUsedAt: Date.now() - 40 * DAY });

  const wiped = await OrderDb.enforceInactivityRetention();
  assert.equal(wiped, 2, 'both providers wiped');
  assert.equal((await OrderDb.getAllOrders('WALMART_US')).length, 0);
  assert.equal((await OrderDb.getAllOrders('WALMART_CA')).length, 0);
});

test('enforceInactivityRetention: keeps everything while the extension is still active', async () => {
  const sandbox = loadDb();
  const OrderDb = evalIn(sandbox, 'OrderDb');
  await OrderDb.putSummaries({ '1': { orderDate: '2026-01-01T00:00:00.000Z' } }, {});

  // Used 5 days ago, 30-day window → nothing wiped.
  await setLocal(sandbox, { dataRetentionDays: 30, lastUsedAt: Date.now() - 5 * DAY });

  assert.equal(await OrderDb.enforceInactivityRetention(), 0);
  assert.equal((await OrderDb.getAllOrders()).length, 1);
});

test('enforceInactivityRetention: no-op when the setting is turned off', async () => {
  const sandbox = loadDb();
  const OrderDb = evalIn(sandbox, 'OrderDb');
  await OrderDb.putSummaries({ '1': { orderDate: '2026-01-01T00:00:00.000Z' } }, {});

  // Disabled — even a long-abandoned install keeps its data.
  await setLocal(sandbox, { dataRetentionEnabled: false, dataRetentionDays: 30, lastUsedAt: Date.now() - 400 * DAY });

  assert.equal(await OrderDb.enforceInactivityRetention(), 0);
  assert.equal((await OrderDb.getAllOrders()).length, 1);
});

test('enforceInactivityRetention: no baseline yet (fresh install) never wipes', async () => {
  const sandbox = loadDb();
  const OrderDb = evalIn(sandbox, 'OrderDb');
  await OrderDb.putSummaries({ '1': { orderDate: '2026-01-01T00:00:00.000Z' } }, {});

  // No lastUsedAt stored → nothing to compare against → keep data.
  assert.equal(await OrderDb.enforceInactivityRetention(), 0);
  assert.equal((await OrderDb.getAllOrders()).length, 1);
});

test('markUsed then enforce: a fresh "use" saves data that would otherwise be wiped', async () => {
  const sandbox = loadDb();
  const OrderDb = evalIn(sandbox, 'OrderDb');
  await OrderDb.putSummaries({ '1': { orderDate: '2026-01-01T00:00:00.000Z' } }, {});
  await setLocal(sandbox, { dataRetentionDays: 30, lastUsedAt: Date.now() - 400 * DAY });

  await OrderDb.markUsed(); // opening the panel resets the clock
  assert.equal(await OrderDb.enforceInactivityRetention(), 0, 'clock reset → nothing wiped');
  assert.equal((await OrderDb.getAllOrders()).length, 1);
});

test('invalid inactivity baselines never authorize deletion', async () => {
  for (const lastUsedAt of [NaN, Infinity, -Infinity, 0, -1, 'invalid']) {
    const sandbox = loadDb();
    const db = evalIn(sandbox, 'OrderDb');
    await db.putSummaries({ '1': { orderTotal: '$10' } }, {});
    await setLocal(sandbox, { dataRetentionDays: 30, lastUsedAt });
    assert.equal(await db.enforceInactivityRetention(), 0, `invalid baseline ${lastUsedAt}`);
    assert.equal((await db.getAllOrders()).length, 1);
  }
});

test('blank retention windows use the default instead of shortening it to one day', async () => {
  for (const dataRetentionDays of [null, '', ' ', false]) {
    const sandbox = loadDb();
    const db = evalIn(sandbox, 'OrderDb');
    await db.putSummaries({ '1': { orderTotal: '$10' } }, {});
    await setLocal(sandbox, { dataRetentionDays, lastUsedAt: Date.now() - 5 * DAY });
    assert.equal(await db.enforceInactivityRetention(), 0, `blank window ${dataRetentionDays}`);
    assert.equal((await db.getAllOrders()).length, 1);
  }
});

test('category choices are cleared by account and inactivity', async () => {
  const s = loadDb();
  const db = evalIn(s, 'OrderDb');
  const key = 'wieCategoryAssignmentsV1';
  for (const account of ['a', 'b']) await db.putInvoice(account, { items: [{ productName: account }] }, 'WALMART_US', account);
  s.chrome.storage.local.set({ [key]: { 'WALMART_US::a': { 'name:a': 'groceries' }, 'WALMART_US::b': { 'name:b': 'groceries' },
    'WALMART_US::all-accounts': { 'name:a': 'groceries', 'name:b': 'groceries' } } });
  await db.clearAccount('a');
  const remaining = s.chrome.storage.local._dump()[key];
  assert.equal(remaining['WALMART_US::a'], undefined);
  assert.ok(remaining['WALMART_US::b']);
  assert.equal(remaining['WALMART_US::all-accounts']['name:a'], undefined);
  assert.ok(remaining['WALMART_US::all-accounts']['name:b']);
  s.chrome.storage.local.set({ dataRetentionDays: 1, lastUsedAt: Date.now() - 3 * 86400000 });
  await db.enforceInactivityRetention();
  assert.equal(s.chrome.storage.local._dump()[key], undefined);
});

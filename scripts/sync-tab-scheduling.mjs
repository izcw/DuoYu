// Measure automatic sync requests across a burst of four tabs of one account.
// The browser, IndexedDB, locks and UI are real. The empty server is in memory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';

const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const label = process.env.TEST_EVIDENCE || 'sync-tabs';
if (!/^[a-z0-9-]+$/i.test(label)) throw Error('Invalid result name');
const root = path.resolve('work/visual-parity', label);
await mkdir(root, { recursive: true });
const ctx = await launchExtension('', {
  headless: true,
  viewport: { width: 1440, height: 900 },
  extension,
});
const account = {
  issuer: 'https://fixture.invalid',
  sub: 'tabs',
  name: '跨标签同步测试',
};
const owner = createHash('sha256')
  .update(account.issuer + '\0' + account.sub)
  .digest('hex');
const errors = [];
const report = {};
try {
  ctx.on('weberror', (event) => errors.push(event.error().message));
  await ctx.route(/^https?:/, (route) => route.abort());
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const origin = new URL(worker.url()).host;
  // Force a concurrent launch even when one browser process starts slowly.
  // No timer in this fixture changes the production sync interval.
  const starting = new Set();
  let begin;
  const barrier = new Promise((resolve) => {
    begin = resolve;
  });
  await ctx.exposeBinding('accountReady', ({ page }) => {
    starting.add(page);
    if (starting.size === 4) begin();
    return barrier;
  });
  await ctx.addInitScript(
    ({ origin, owner, account }) => {
      if (globalThis.chrome?.runtime?.id !== origin) return;
      localStorage.setItem('duoyu-sync-account', owner);
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      const calls = (window.syncRequests = []);
      const base = { schemaVersion: 1, epoch: 'test-tabs', revision: '0' };
      const backups = [];
      chrome.runtime.sendMessage = async (msg, ...args) => {
        if (msg.type !== 'duoyu-auth') return send(msg, ...args);
        if (msg.action === 'status') {
          await window.accountReady();
          return { view: { account } };
        }
        if (msg.action !== 'sync') return send(msg, ...args);
        const name = msg.path.split('?')[0].split('/').at(-1);
        const method = msg.method || 'GET';
        calls.push(method + ' ' + name);
        await new Promise((resolve) => setTimeout(resolve, 40));
        if (name === 'snapshot')
          return { status: 200, data: { ...base, entities: [] } };
        if (name === 'changes')
          return { status: 200, data: { ...base, head: '0', operations: [] } };
        if (name === 'conflicts')
          return { status: 200, data: { conflicts: [] } };
        if (name === 'backups' && method === 'POST') {
          const backup = {
            id: crypto.randomUUID(),
            revision: '0',
            created_at: new Date().toISOString(),
            entity_count: 0,
          };
          backups.push(backup);
          return { status: 201, data: backup };
        }
        if (name === 'backups') return { status: 200, data: { backups } };
        return { status: 500, error: 'unexpected ' + name };
      };
    },
    { origin, owner, account },
  );
  const tabs = await Promise.all(
    Array.from({ length: 4 }, async () => {
      const page = await ctx.newPage();
      await page.goto('chrome-extension://' + origin + '/newtab.html');
      await expect(
        page.getByRole('button', { name: '我的账号' }),
      ).toBeVisible();
      return page;
    }),
  );
  const first = tabs[0];
  const counters = async () => {
    const calls = (
      await Promise.all(tabs.map((t) => t.evaluate(() => window.syncRequests)))
    ).flat();
    const n = (name) => calls.filter((c) => c === name).length;
    return {
      snapshots: n('GET snapshot'),
      pulls: n('GET changes'),
      conflicts: n('GET conflicts'),
      backups: n('POST backups'),
    };
  };
  async function settle() {
    await first.waitForTimeout(350);
    await first.evaluate(
      (key) => navigator.locks.request(key, () => undefined),
      'duoyu:sync:' + owner,
    );
  }
  await expect
    .poll(async () => (await counters()).conflicts)
    .toBeGreaterThanOrEqual(1);
  await settle();
  report.startup = await counters();
  await first.bringToFront();
  await first.locator('.account-entry').click();
  const backup = first.getByRole('button', { name: '立即同步', exact: true });
  await expect(backup).toBeEnabled();
  await settle();
  const before = await counters();
  await backup.click();
  await expect(
    first.getByRole('button', { name: '恢复此备份', exact: true }),
  ).toBeVisible();
  if (!process.argv.includes('--observe'))
    await expect(
      first.getByText('已创建云端备份', { exact: true }),
    ).toBeVisible();
  const after = await counters();
  report.manual = {
    pulls: after.pulls - before.pulls,
    backups: after.backups - before.backups,
  };
  await first.screenshot({ path: path.join(root, 'account.png') });
  if (process.argv.includes('--idle')) {
    const old = await counters();
    await first.waitForTimeout(32500);
    await settle();
    const next = await counters();
    report.idle = {
      pulls: next.pulls - old.pulls,
      conflicts: next.conflicts - old.conflicts,
    };
  }
  assert.deepEqual(errors, []);
  console.log('Measured', JSON.stringify(report));
  if (!process.argv.includes('--observe')) {
    assert.deepEqual(report.startup, {
      snapshots: 1,
      pulls: 1,
      conflicts: 1,
      backups: 0,
    });
    assert.equal(report.manual.backups, 1);
    assert.ok(
      report.manual.pulls >= 1,
      'Manual backup must always pull fresh data',
    );
    if (report.idle) assert.deepEqual(report.idle, { pulls: 1, conflicts: 1 });
  }
  console.log('PASS concurrent automatic sync scheduling and explicit backup');
} finally {
  await writeFile(
    path.join(root, 'result.json'),
    JSON.stringify({ ...report, errors }, null, 2),
  );
  await ctx.close();
}

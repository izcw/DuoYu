import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';

const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const dir = await mkdtemp(path.resolve('work/preference-account-'));
const results = [];
const issuer = 'https://fixture.invalid';
const key = (sub) =>
  createHash('sha256')
    .update(issuer + '\0' + sub)
    .digest('hex');
const alice = key('alice'),
  bob = key('bob');
async function storedGlass(page, owner) {
  return page.evaluate(async (owner) => {
    const result = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await result(
      indexedDB.open(
        owner ? 'duoyu-account-' + owner : 'duoyu-guest-template-v1',
      ),
    );
    try {
      const row = await result(
        db
          .transaction('preferences')
          .objectStore('preferences')
          .get('glassMode'),
      );
      return row?.value ?? null;
    } finally {
      db.close();
    }
  }, owner);
}
const context = await launchExtension(path.join(dir, 'profile'), {
  headless: true,
  extension,
});
try {
  await context.route(/^https?:/, (route) => route.abort());
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent('serviceworker'));
  const origin = 'chrome-extension://' + new URL(worker.url()).host;
  for (const [owner, next] of [
    [alice, bob],
    [alice, ''],
    ['', bob],
    [alice, alice],
    ['', ''],
  ]) {
    const page = await context.newPage();
    // Establish the page identity before simulating another tab's marker write.
    await page.addInitScript(
      ({ owner, issuer }) => {
        localStorage.clear();
        localStorage.setItem('duoyu-sync-account', owner);
        const original = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (message) =>
          message.type === 'duoyu-auth' && message.action === 'status'
            ? Promise.resolve({
                view: {
                  account: owner
                    ? { issuer, sub: 'alice', name: 'Alice' }
                    : null,
                },
              })
            : message.action === 'sync'
              ? Promise.resolve({ status: 503, error: 'Offline UI fixture' })
              : original(message);
      },
      { owner, issuer },
    );
    await page.goto(origin + '/newtab.html');
    await page.locator('.account-entry').click();
    await page.getByRole('radio', { name: '常规设置', exact: true }).click();
    const previousGlass = await storedGlass(page, owner);
    await page.evaluate(() =>
      chrome.storage.local.set({ glassMode: 'natural' }),
    );
    await page.getByRole('combobox', { name: '当前页面布局' }).click();
    await page
      .getByRole('option', { name: '自动布局' })
      .evaluate((el, next) => {
        localStorage.setItem('duoyu-sync-account', next);
        el.click();
      }, next);
    if (!owner) {
      const login = page.getByRole('dialog', { name: '登录后编辑' });
      await expect(login).toBeVisible();
      await login.getByRole('button', { name: '继续浏览' }).click();
    }
    const layout = await page.evaluate(() =>
      Object.entries(localStorage)
        .filter(
          ([key, value]) => key.includes('duoyu-layout-') && value === 'auto',
        )
        .map(([key]) => key),
    );
    await page.getByRole('combobox', { name: '玻璃效果' }).click();
    await page.getByRole('option', { name: '柔和' }).click();
    if (!owner) {
      const login = page.getByRole('dialog', { name: '登录后编辑' });
      await expect(login).toBeVisible();
      await login.getByRole('button', { name: '继续浏览' }).click();
    }
    await expect(
      page.getByRole('combobox', { name: '玻璃效果' }),
    ).toBeEnabled();
    const guestGlass = await page.evaluate(
      async () => (await chrome.storage.local.get('glassMode')).glassMode,
    );
    const rejected =
      (await page
        .getByRole('alert')
        .filter({ hasText: '账号已切换' })
        .count()) > 0;
    const databaseGlass = await storedGlass(page, owner);
    results.push({
      owner,
      next,
      layout,
      guestGlass,
      previousGlass,
      databaseGlass,
      rejected,
    });
    await page.close();
  }
  await writeFile(
    path.join(dir, 'results.json'),
    JSON.stringify(results, null, 2),
  );
  console.log('Evidence:', dir);
  for (const row of results) {
    if (!row.owner) {
      assert.deepEqual(row.layout, []);
      assert.equal(row.guestGlass, 'natural');
      assert.equal(row.databaseGlass, row.previousGlass);
    } else if (row.owner !== row.next) {
      assert.deepEqual(row.layout, [], 'Stale page wrote layout preferences');
      assert.equal(
        row.guestGlass,
        'natural',
        'Stale page modified guest settings',
      );
      assert.ok(row.rejected, 'Stale action must explain the account change');
      assert.equal(row.databaseGlass, row.previousGlass);
    } else {
      assert.equal(row.layout.length, 1);
      assert.ok(
        row.layout[0].startsWith(
          row.owner
            ? 'account:' + row.owner + ':duoyu-layout-'
            : 'duoyu-layout-',
        ),
      );
      assert.equal(row.guestGlass, row.owner ? 'natural' : 'soft');
      assert.equal(row.databaseGlass, row.owner ? 'soft' : row.previousGlass);
    }
  }
  console.log(
    'PASS stale account, logout, guest login, active account and guest preferences',
  );
} finally {
  await context.close();
}

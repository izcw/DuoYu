// Two actual extension tabs, an offline account and an oversized JSON import.
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';

const observe = process.argv.includes('--observe');
const label =
  process.env.TEST_EVIDENCE ||
  (observe ? 'before-cross-tab' : 'after-cross-tab');
if (!/^[\w-]+$/.test(label)) throw Error('Invalid evidence directory');
const dir = path.resolve('work/visual-parity', label);
await mkdir(dir, { recursive: true });
const ext = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const context = await launchExtension('', {
  headless: true,
  viewport: { width: 1400, height: 880 },
  extension: ext,
});
const errors = [],
  result = {};
context.on('weberror', (event) => errors.push(event.error().message));
await context.route(/^https?:/, (route) => route.abort());
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function shot(page, file) {
  await page.waitForTimeout(330);
  await page.screenshot({
    path: path.join(dir, file + '.png'),
    animations: 'disabled',
  });
}
async function check(name, read, expected) {
  try {
    await expect.poll(read, { timeout: 5200 }).toEqual(expected);
    result[name] = true;
  } catch (e) {
    result[name] = false;
    if (!observe) throw e;
  }
}
let page;
try {
  await prepareEditableDesktop(context);
  const origin =
    'chrome-extension://' + new URL(context.serviceWorkers()[0].url()).host;
  async function open() {
    const p = await context.newPage();
    p.setDefaultTimeout(14000);
    await p.goto(origin + '/newtab.html');
    await button(p, '展开 常用工具').waitFor();
    return p;
  }
  const other = await open();
  page = await open();
  await expect(page.getByLabel('桌面导航快捷键')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByRole('dialog', { name: '工作区', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('dialog', { name: '工作区', exact: true }),
  ).toHaveCount(0);
  await button(page, '展开 常用工具').click();
  await expect(
    page.getByRole('dialog', { name: '常用工具', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  result.navigation = true;
  console.log(
    'PASS keyboard hint, current workspace shortcut and current home folder',
  );
  for (const type of ['engine', 'wallpaper']) {
    const show = async (p) => {
      await p.bringToFront();
      if (type === 'engine') await p.locator('.engine-trigger').click();
      else await p.mouse.click(195, 170, { button: 'right' });
      await expect(p.locator('.' + type + '-wheel')).toHaveClass(/is-open/);
      return p.locator('.' + type + '-wheel .radial-choice');
    };
    const list = await show(page);
    const order = (items) =>
      items.evaluateAll((nodes) => nodes.map((n) => n.dataset.item));
    const expected = await order(list);
    assert.ok(expected.length >= 3);
    [expected[0], expected[1]] = [expected[1], expected[0]];
    await list.first().press('Alt+ArrowDown');
    await expect.poll(() => order(list)).toEqual(expected);
    await list.nth(1).press('Escape');
    await page.waitForTimeout(300);
    const visible = await show(other);
    await check(type + 'Order', () => order(visible), expected);
    await shot(other, type);
    await visible.first().press('Escape');
    await page.bringToFront();
  }
  await page.locator('.engine-trigger').click();
  await page.locator('.engine-wheel [data-item=google]').click();
  await check(
    'activeEngine',
    () => other.locator('.engine-trigger').getAttribute('aria-label'),
    '切换搜索引擎，当前 Google',
  );
  console.log('Cross-tab changes', result);
  await page.locator('.account-entry').click();
  await button(page, '备份与恢复')
    .or(page.getByRole('radio', { name: '备份与恢复' }))
    .click();
  await button(page, '导入备份').click();
  const dialog = page.getByRole('dialog', { name: '导入JSON文件' });
  const tabs = Array.from({ length: 2001 }, (_, i) => ({
    id: 'tab-' + i,
    title: 'Tab ' + i,
    url: 'https://example.invalid/' + i,
    savedAt: 1,
  }));
  await dialog.locator('input[type=file]').setInputFiles({
    name: '多鱼桌面-2001个标签.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'duoyu-backup',
        version: 1,
        tables: { tabCollections: [{ id: 'long', name: 'Imported', tabs }] },
      }),
    ),
  });
  await expect(dialog.getByRole('alert')).toContainText('单次导入最多2000条');
  await expect(button(dialog, '导入数据')).toBeDisabled();
  await shot(page, 'limit');
  const consent = dialog.getByRole('checkbox', { name: /分批同步/ });
  result.batchOption = (await consent.count()) === 1;
  if (!observe || result.batchOption) {
    await consent.check();
    await expect(dialog.getByText(/预计分 2 批/)).toBeVisible();
    await shot(page, 'preview');
    await button(dialog, '导入数据').click();
    await expect(dialog.getByText(/导入已保存/)).toBeVisible();
    await expect(dialog.getByRole('alert')).toContainText('云同步尚未完成');
    await shot(page, 'offline');
    await button(dialog, '完成').click();
    await page.keyboard.press('Escape');
    await page.reload();
    await button(page, '展开 常用工具').waitFor();
    const persisted = await page.evaluate(async () => {
      const owner = localStorage.getItem('duoyu-sync-account');
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('duoyu-account-' + owner);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction(['tabCollections', 'syncOutbox']);
        const all = (name) =>
          new Promise((resolve, reject) => {
            const req = tx.objectStore(name).getAll();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        const [collections, outbox] = await Promise.all([
          all('tabCollections'),
          all('syncOutbox'),
        ]);
        return {
          count: collections.find((x) => x.name === 'Imported')?.tabs.length,
          batches: outbox.filter((op) =>
            Object.values(op.rows).some((row) => row.table === 'savedTabs'),
          ).length,
        };
      } finally {
        db.close();
      }
    });
    assert.deepEqual(persisted, { count: 2001, batches: 2 });
    result.reopen = true;
    console.log(
      'PASS opted-in import, offline message, all 2001 tabs and both upload batches survive reload',
    );
  }
  assert.deepEqual(errors, []);
} catch (error) {
  if (page) await shot(page, 'failure').catch(() => {});
  throw error;
} finally {
  await writeFile(
    path.join(dir, 'checks.json'),
    JSON.stringify({ result, errors }, null, 2),
  );
  await context.close();
}

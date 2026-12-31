// The old 2x4 standalone cards are now folder previews. Verify the same
// layout and moves plus overflow in the active paginated folder, not a cap
// on the number of saved items.
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
const ext = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const folder = path.resolve('work/visual-parity/folder-transfer');
await mkdir(folder, { recursive: true });
const context = await launchExtension('', {
  headless: true,
  hasTouch: true,
  viewport: { width: 1440, height: 900 },
  extension: ext,
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const group = (n) =>
  page.locator('[data-folder-preview="home-widget-' + n + '"]');
const icon = (id) =>
  page.locator('.preview-icons [data-folder-item="home-' + id + '"]');
const ids = async (n) =>
  group(n)
    .locator('[data-folder-item]')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.dataset.folderItem.slice(5)),
    );
const snapshot = async (name) =>
  page.screenshot({
    path: path.join(folder, name + '.png'),
    animations: 'disabled',
  });
async function drag(id, n, slot, interruption) {
  const start = icon(id);
  await start.hover();
  const target = group(n);
  const same = await target
    .locator('[data-folder-item="home-' + id + '"]')
    .count();
  const bounds = await target.boundingBox();
  const end = [
    bounds.x + (((slot % 4) + 0.5) * bounds.width) / 4,
    bounds.y + ((Math.floor(slot / 4) + 0.5) * bounds.height) / 2,
  ];
  await page.mouse.down();
  await page.mouse.move(...end, { steps: 16 });
  if (!same) {
    const ghost = page.locator('.desktop-transfer-preview');
    await expect(ghost).toBeVisible();
    const box = await ghost.boundingBox();
    assert.ok(
      Math.abs(box.x + box.width / 2 - end[0]) < 2 &&
        Math.abs(box.y + box.height / 2 - end[1]) < 2,
      'The dragged icon must stay under the pointer',
    );
    await expect(target.locator('.folder-slot')).toBeVisible();
    await expect(target.locator('.folder-slot')).toHaveCSS(
      'grid-column-start',
      String((slot % 4) + 1),
    );
  } else await expect.poll(async () => (await ids(n))[slot]).toBe(id);
  if (id === 'chatgpt' && n === 2 && !interruption) await snapshot('during');
  if (interruption === 'Escape') await page.keyboard.press(interruption);
  else if (interruption)
    await page.evaluate(
      (type) => window.dispatchEvent(new Event(type)),
      interruption,
    );
  await page.mouse.up();
  await expect(page.locator('.folder-slot,.drag-landing-preview')).toHaveCount(
    0,
  );
  if (!interruption)
    await expect.poll(async () => (await ids(n))[slot]).toBe(id);
}
try {
  await context.route(/^https?:/, (route) => route.abort());
  await prepareEditableDesktop(context);
  await page.goto(
    'chrome-extension://' +
      new URL(context.serviceWorkers()[0].url()).host +
      '/newtab.html',
  );
  await expect(icon('chatgpt')).toBeVisible();
  const pageCount = context.pages().length;
  for (const n of [1, 2, 3]) {
    const shape = await group(n).evaluate((el) => {
      const style = getComputedStyle(el);
      return [
        style.gridTemplateColumns.split(' ').length,
        style.gridTemplateRows.split(' ').length,
      ];
    });
    assert.deepEqual(shape, [4, 2]);
  }
  const desktop = page.locator('main[data-desktop-page]');
  await page.mouse.move(1200, 450);
  await page.mouse.wheel(0, 160);
  await expect(desktop).toHaveAttribute('data-desktop-page', '1');
  await expect(
    page.getByRole('navigation', { name: '收藏页面' }),
  ).toBeVisible();
  await page.waitForTimeout(700);
  await page.mouse.wheel(0, -160);
  await expect(desktop).toHaveAttribute('data-desktop-page', '0');
  await group(1).scrollIntoViewIfNeeded();
  await drag('chatgpt', 1, 2);
  assert.deepEqual(await ids(1), ['deepseek', 'claude', 'chatgpt']);
  for (const kind of ['Escape', 'blur', 'pointercancel']) {
    await drag('chatgpt', 2, 1, kind);
    assert.deepEqual(await ids(2), ['bilibili', 'xiaohongshu', 'music']);
    assert.deepEqual(await ids(1), ['deepseek', 'claude', 'chatgpt']);
  }
  await drag('chatgpt', 2, 1);
  await expect.poll(() => ids(1)).toEqual(['deepseek', 'claude']);
  const moved = ['bilibili', 'chatgpt', 'xiaohongshu', 'music'];
  assert.deepEqual(await ids(2), moved);
  await snapshot('moved');
  await page.reload();
  await expect.poll(() => ids(2)).toEqual(moved);
  assert.equal(context.pages().length, pageCount);
  console.log(
    'PASS 4x2 preview, wheel paging, in-folder reorder, cross-folder insert, three cancellation paths, reload',
  );
  for (const [i, id] of [
    'deepseek',
    'claude',
    'github',
    'deepl',
    'mail',
  ].entries()) {
    await drag(id, 2, Math.min(i + 4, 7));
  }
  await expect(group(2)).toHaveAttribute('data-count', '9');
  await expect(group(1)).toHaveAttribute('data-count', '0');
  await expect(group(3)).toHaveAttribute('data-count', '0');
  await page.reload();
  await expect(group(2)).toHaveAttribute('data-count', '9');
  await page
    .getByRole('button', { name: '展开 休闲娱乐', exact: true })
    .click();
  const items = page.locator('.folder-dialog [data-folder-item]');
  await expect(items).toHaveCount(9);
  const all = await items.evaluateAll((nodes) =>
    nodes.map((node) => node.dataset.folderItem.slice(5)),
  );
  assert.deepEqual(
    all.sort(),
    [...moved, 'deepseek', 'claude', 'github', 'deepl', 'mail'].sort(),
  );
  await snapshot('overflow');
  await page.keyboard.press('Escape');
  await expect(page.locator('.folder-dialog')).toHaveCount(0);
  await drag('chatgpt', 1, 0);
  await expect(group(2)).toHaveAttribute('data-count', '8');
  assert.equal(context.pages().length, pageCount);
  assert.deepEqual(errors, []);
  console.log(
    'PASS saved all nine links in a full preview, verified unique IDs in the folder and moved back into an empty folder',
  );
} catch (error) {
  await snapshot('failure').catch(() => {});
  throw error;
} finally {
  await context.close();
}

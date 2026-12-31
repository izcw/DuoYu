// The home screen now has an always-visible shortcut legend and a focusable
// Dock. Floating mouse-only edge targets were retired before the React port.
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';
const folder = path.resolve('work/visual-parity/navigation');
await mkdir(folder, { recursive: true });
const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const context = await launchExtension('', {
  headless: true,
  viewport: { width: 1440, height: 900 },
  extension,
});
try {
  await context.route(/^https?:/, (route) => route.abort());
  await prepareEditableDesktop(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(
    'chrome-extension://' +
      new URL(context.serviceWorkers()[0].url()).host +
      '/newtab.html',
  );
  const legend = page.getByRole('complementary', { name: '桌面导航快捷键' });
  const dock = page.getByRole('navigation', { name: '快捷 Dock' });
  const entry = dock.getByRole('button', { name: '标签工作区' });
  const board = page.getByRole('dialog', { name: '工作区', exact: true });
  const search = page.locator('#search-input');
  await expect(legend).toBeVisible();
  await expect(legend).toHaveCSS('pointer-events', 'none');
  await expect(legend.locator('svg.nav-keys')).toHaveCount(2);
  await expect(legend).toContainText('切换页面');
  await expect(legend).toContainText('翻页');
  await expect(entry).toBeVisible();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const a = await legend.boundingBox(),
          b = await dock.boundingBox();
        return (
          a &&
          b &&
          a.x >= 0 &&
          a.y >= 0 &&
          a.x + a.width <= width + 1 &&
          a.y + a.height <= 901 &&
          (a.x >= b.x + b.width || a.y + a.height <= b.y)
        );
      })
      .toBe(true);
    await page.screenshot({
      path: path.join(folder, 'hint-' + width + '.png'),
      animations: 'disabled',
    });
  }
  await search.fill('aD');
  await page.keyboard.press('ArrowRight');
  await expect(search).toHaveValue('aD');
  await expect(board).toHaveCount(0);
  await search.fill('');
  await entry.click();
  await expect(board).toBeFocused();
  await expect(legend).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(legend).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await entry.focus();
  await page.keyboard.press('Enter');
  await expect(board).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(legend).toBeVisible();
  await page.mouse.click(400, 90);
  await page.keyboard.press('ArrowRight');
  await expect(board).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(legend).toBeVisible();
  assert.deepEqual(errors, []);
  console.log(
    'PASS 390/768/1440 shortcut hint, unobstructed Dock, keyboard and pointer entry, search editing and Escape',
  );
} finally {
  await context.close();
}

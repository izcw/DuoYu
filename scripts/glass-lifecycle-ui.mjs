// The actual extension with a fresh GPU program cache, using two tabs at once.
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';

const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const interrupt = process.argv.includes('--interrupt');
const channel = process.env.TEST_BROWSER_CHANNEL || 'msedge';
const folder = path.resolve(
  'work/visual-parity',
  'controls-' +
    channel +
    '-' +
    (process.env.TEST_RENDERER || 'default') +
    (interrupt ? '-reload' : ''),
);
await mkdir(folder, { recursive: true });
const ctx = await launchExtension('', {
  channel,
  headless: true,
  viewport: { width: 1440, height: 900 },
  extension,
});
const workers = [],
  errors = [],
  durations = [];
const data = { channel, workers, errors, durations };
try {
  const targets = await ctx.browser().newBrowserCDPSession();
  const seen = new Set();
  function observe({ targetInfo: { targetId, type, url } }) {
    if (
      type !== 'shared_worker' ||
      !url.includes('prepare.worker') ||
      seen.has(targetId)
    )
      return;
    seen.add(targetId);
    workers.push(url.split('/').at(-1));
  }
  targets.on('Target.targetCreated', observe);
  targets.on('Target.targetInfoChanged', observe);
  await targets.send('Target.setDiscoverTargets', { discover: true });
  ctx.on('weberror', (e) => errors.push(e.error().message));
  await ctx.route(/^https?:/, (route) => route.abort());
  await prepareEditableDesktop(ctx);
  const url =
    'chrome-extension://' +
    new URL(ctx.serviceWorkers()[0].url()).host +
    '/newtab.html';
  const tabs = await Promise.all(
    [0, 1].map(async () => {
      const page = await ctx.newPage();

      await page.goto(url);
      await expect(page.locator('.clock-time')).toBeVisible();
      return page;
    }),
  );
  assert.equal(workers.length, 0, 'No shader work for an ordinary new tab');
  const first = tabs[0];
  async function open(page) {
    const start = performance.now();
    await page.locator('.account-entry').click();
    const radio = page.getByRole('radio', { name: '备份与恢复' });
    await expect(radio).toBeVisible();
    await radio.click();
    const button = page.getByRole('button', { name: '导入备份', exact: true });
    await expect(button).toBeEnabled();
    durations.push(Math.round(performance.now() - start));
    return button;
  }
  await first.bringToFront();
  const start = performance.now();
  if (interrupt) {
    await open(first);
    await first.reload();
    await expect(first.locator('.clock-time')).toBeVisible();
    data.interruptedMs = Math.round(performance.now() - start);
  }
  // Keep the measured interaction in the foreground. Chromium may throttle
  // an unfocused page to one frame a second, even in headless mode.
  const button = await open(first);
  await tabs[1].bringToFront();
  await open(tabs[1]);
  await first.bringToFront();
  await button.focus();
  const host = await button.elementHandle();
  assert.equal(
    await host.evaluate((el) => el.hasAttribute('data-glass-host')),
    true,
  );
  await first.screenshot({ path: path.join(folder, 'opening.png') });
  if (process.env.TEST_RENDERER !== 'fallback') {
    // Never relax the interaction watchdog above. The optical effect can
    // finish later while the user is already navigating and editing.
    await Promise.all(
      tabs.map((p) =>
        p
          .locator('[data-glass-ready]')
          .first()
          .waitFor({ state: 'attached', timeout: 22000 }),
      ),
    );
    data.readyMs = Math.round(performance.now() - start);
    assert.equal(
      workers.length,
      1,
      'Only one compilation across two extension pages',
    );
  } else {
    for (const page of tabs)
      await expect(page.locator('[data-glass-ready]')).toHaveCount(0);
  }
  assert.equal(
    await host.evaluate(
      (el) => el.isConnected && document.activeElement === el,
    ),
    true,
    'Button and keyboard focus survive paint',
  );
  await first.mouse.move(100, 100);
  await first.waitForTimeout(350);
  await first.screenshot({ path: path.join(folder, 'ready.png') });
  const downloads = [];
  first.on('download', (download) => downloads.push(download));
  await first.getByRole('button', { name: '导出备份', exact: true }).click();
  await expect.poll(() => downloads.length).toBe(1);
  assert.equal(await downloads[0].failure(), null);
  const selected = first.getByRole('radio', { name: '备份与恢复' });
  await selected.focus();
  await first.keyboard.press('ArrowUp');
  await expect(first.getByRole('radio', { name: '常规设置' })).toBeChecked();
  assert.equal(downloads.length, 1);
  const general = first.getByRole('radio', { name: '常规设置' });
  if (process.env.TEST_RENDERER !== 'fallback') {
    // The official lens exists only during pointer gestures. A keyboard
    // change alone cannot prove that its vertical drag axis is working.
    const track = first.getByRole('radiogroup').filter({ has: selected });
    await expect(track).toHaveCount(1);
    await expect(track.locator('canvas')).toHaveCount(1);
    const start = await general.boundingBox(),
      end = await selected.boundingBox();
    assert.ok(start && end && start.y < end.y);
    const x = start.x + start.width / 2,
      from = start.y + start.height / 2,
      to = end.y + end.height / 2;
    await first.mouse.move(x, from);
    await first.mouse.down();
    try {
      await first.mouse.move(x, to, { steps: 9 });
      await expect(track).toHaveAttribute('data-glass-moving', '');
      await expect(general).toBeChecked();
      await first.screenshot({ path: path.join(folder, 'dragging.png') });
    } finally {
      await first.mouse.up();
    }
    await expect(selected).toBeChecked();
    await expect(button).toBeVisible();
    await expect(track).not.toHaveAttribute('data-glass-moving', '');
    data.dragged = true;
    await first.screenshot({ path: path.join(folder, 'released.png') });
  }
  await first.keyboard.press('Escape');
  await expect(first.getByRole('dialog')).toHaveCount(0);
  await first.reload();
  await open(first);
  if (process.env.TEST_RENDERER !== 'fallback') {
    await first
      .locator('[data-glass-ready]')
      .first()
      .waitFor({ state: 'attached' });
    assert.equal(workers.length, 1);
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS two tabs, real controls, preserved focus, one export, keyboard, reload',
    JSON.stringify(data),
  );
} finally {
  await writeFile(
    path.join(folder, 'result.json'),
    JSON.stringify(data, null, 2),
  );
  await ctx.close();
}

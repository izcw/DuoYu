// Real GridStack events, including native touch gestures on a fresh profile.
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';
const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
const name = process.env.TEST_EVIDENCE || 'grid-interruptions';
if (!/^[a-z0-9-]+$/i.test(name)) throw Error('Invalid evidence folder');
const folder = path.resolve('work/visual-parity', name);
await mkdir(folder, { recursive: true });
const ctx = await launchExtension('', {
  headless: true,
  hasTouch: true,
  viewport: { width: 1440, height: 1000 },
  extension,
});
const errors = [];
const report = { errors };
try {
  await ctx.route(/^https?:/, (route) => route.abort());
  await prepareEditableDesktop(ctx);
  ctx.on('weberror', (e) => errors.push(e.error().message));
  const p = await ctx.newPage();
  const url =
    'chrome-extension://' +
    new URL(ctx.serviceWorkers()[0].url()).host +
    '/newtab.html';
  p.setDefaultTimeout(8000);
  const cdp = await ctx.newCDPSession(p);
  const widget = p.locator('[data-library-id="demo-calendar"]');
  const screen = (label) =>
    p.screenshot({
      path: path.join(folder, label + '.png'),
      animations: 'disabled',
    });
  const layout = () =>
    widget.evaluate((el) =>
      Object.fromEntries(
        [...el.parentElement.children]
          .filter((e) => e.dataset.libraryId && e.gridstackNode)
          .map((e) => [
            e.dataset.libraryId,
            ['x', 'y', 'w', 'h'].map((k) => e.gridstackNode[k]),
          ]),
      ),
    );
  async function load() {
    await p.goto(url);
    await p.locator('.library-cell-grid').first().waitFor();
    await p.mouse.move(2, 450);
    await p.getByRole('button', { name: '体验桌面', exact: true }).click();
    await widget.waitFor();
    await p.waitForTimeout(500);
  }
  await load();
  const start = await layout();
  assert.ok(start['demo-calendar']);
  report.start = start;
  await screen('initial');
  const touch = (type, point) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: point ? [point] : [],
    });
  async function drag(mode, resize = false) {
    const card = widget.locator('.widget-card');
    await card.hover();
    const handle = resize ? widget.locator('.ui-resizable-se') : card;
    const rect = await handle.boundingBox();
    const x = rect.x + (resize ? rect.width / 2 : 20),
      y = rect.y + (resize ? rect.height / 2 : 20);
    const dx = resize ? 150 : 700,
      dy = resize ? 100 : 220;
    if (mode.startsWith('touch')) {
      await touch('touchStart', { x, y });
      await p.waitForTimeout(450);
      for (let i = 1; i <= 20; i++)
        await touch('touchMove', {
          x: x + (dx * i) / 20,
          y: y + (dy * i) / 20,
        });
    } else {
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + dx, y + dy, { steps: 22 });
    }
    await p.waitForTimeout(200);
    const prefix = (resize ? 'resize-' : '') + mode;
    const active = await p
      .locator('.ui-draggable-dragging,.ui-resizable-resizing')
      .count();
    report[prefix] = { active };
    console.log('ACTIVE', prefix, active);
    assert.ok(active, 'Gesture did not start: ' + prefix);
    if (mode === 'escape' || mode === 'touchCancel' || mode === 'touchEnd')
      await screen(prefix + '-during');
    if (mode === 'escape') await p.keyboard.press('Escape');
    if (mode === 'blur')
      await p.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (mode === 'pointercancel')
      await p.evaluate(() =>
        window.dispatchEvent(
          new PointerEvent('pointercancel', { bubbles: true }),
        ),
      );
    if (mode.startsWith('touch')) await touch(mode);
    else await p.mouse.up();
    await p.waitForTimeout(550);
    const remaining = await p
      .locator(
        '.ui-draggable-dragging,.ui-resizable-resizing,.desktop-transfer-preview',
      )
      .count();
    const current = await layout();
    Object.assign(report[prefix], { remaining, current });
    console.log(
      'END',
      prefix,
      remaining,
      JSON.stringify(current['demo-calendar']),
    );
    await screen(prefix + '-after');
    assert.equal(remaining, 0, 'No stranded gesture');
    if (mode === 'touchEnd') assert.notDeepEqual(current, start);
    else
      assert.deepEqual(
        current,
        start,
        'Cancelled movement must roll back every card',
      );
    return current;
  }
  for (const mode of ['escape', 'blur', 'pointercancel']) await drag(mode);
  for (const mode of ['escape', 'blur', 'pointercancel'])
    await drag(mode, true);
  await drag('touchCancel');
  await load();
  assert.deepEqual(
    await layout(),
    start,
    'No writes from cancelled interactions',
  );
  const moved = await drag('touchEnd');
  await load();
  assert.deepEqual(
    await layout(),
    moved,
    'Committed touch drop must survive reload',
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS Escape, blur, pointer and touch cancellation, resize rollback, native touch reorder and reload',
  );
} finally {
  await writeFile(
    path.join(folder, 'result.json'),
    JSON.stringify(report, null, 2),
  );
  await ctx.close();
}

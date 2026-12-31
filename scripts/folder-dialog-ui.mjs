import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
await mkdir('work', { recursive: true });
const ext = path.resolve('.output/chrome-mv3');
const c = await launchExtension(
  await mkdtemp(path.resolve('work/crud-audit-')),
  {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    extension: ext,
  },
);
c.setDefaultTimeout(12000);
try {
  await prepareEditableDesktop(c);
  const p = await c.newPage();
  await p.goto('chrome://newtab');
  const icon = p
    .locator('[data-library-id="home-widget-1"] .preview-icons button:has(img)')
    .first();
  await icon.hover();
  const geometry = (el) => {
    const box = el.getBoundingClientRect(),
      img = el.querySelector('img').getBoundingClientRect();
    return [
      box.width,
      box.height,
      img.width,
      img.height,
      img.x - box.x,
      img.y - box.y,
    ];
  };
  // Start from the target hit by the real mouse, not a viewport coordinate
  // sampled before the startup grid and its hover styles settled.
  await icon.evaluate((el) =>
    el.addEventListener(
      'mousedown',
      (event) => {
        globalThis.__folderDragStart = { x: event.clientX, y: event.clientY };
      },
      { once: true },
    ),
  );
  await p.mouse.down();
  const start = await p.evaluate(() => globalThis.__folderDragStart);
  expect(start, 'Mouse press must reach the seeded folder icon').toBeTruthy();
  const { x, y } = start;
  const before = await icon.evaluate(geometry);
  await p.mouse.move(x + 8, y + 2, { steps: 3 });
  const ghost = p.locator('.drag-landing-preview');
  await ghost.waitFor();
  const after = await ghost.evaluate(geometry);
  for (let i = 0; i < before.length; i++)
    expect(Math.abs(after[i] - before[i])).toBeLessThan(1);
  await p.mouse.up();
  await expect(ghost).toHaveCount(0);
  console.log('PASS folder drag preserves image dimensions and offset');

  const previews = p.locator(
    '[data-library-id="home-widget-1"] .preview-icons [data-folder-item]',
  );
  const order = () =>
    previews.evaluateAll((nodes) =>
      nodes.map((node) => node.dataset.folderItem),
    );
  const original = await order();
  expect(original.length).toBeGreaterThan(1);
  for (const interruption of ['Escape', 'blur', 'pointercancel']) {
    // Interrupt before mouseup, after the ghost has actually moved to a new slot.
    // Sample the destination only when the preceding reorder has settled.
    await previews.evaluateAll((nodes) =>
      Promise.all(
        nodes.flatMap((el) =>
          el
            .getAnimations()
            .filter((a) => a.effect.getTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => {})),
        ),
      ),
    );
    await previews.first().hover();
    const next = await previews.nth(1).boundingBox();
    await p.mouse.down();
    await p.mouse.move(next.x + next.width / 2, next.y + next.height / 2, {
      steps: 5,
    });
    await expect(ghost).toBeVisible();
    await expect.poll(order).not.toEqual(original);
    if (interruption === 'Escape') await p.keyboard.press('Escape');
    else
      await p.evaluate(
        (type) => window.dispatchEvent(new Event(type)),
        interruption,
      );
    await expect(ghost).toHaveCount(0);
    await p.mouse.up();
    await expect.poll(order).toEqual(original);
  }
  console.log(
    'PASS Escape, blur and pointer cancellation discard temporary folder ordering',
  );
  await p.getByRole('button', { name: '展开 常用工具', exact: true }).click();
  const folder = p.getByRole('dialog', { name: '常用工具', exact: true });
  await folder.waitFor();
  await folder.locator('.folder-link').first().click({ button: 'right' });
  await p.getByRole('button', { name: '编辑', exact: true }).click();
  const editor = p.getByRole('dialog', { name: '编辑网址', exact: true });
  await editor.waitFor();
  const field = p.getByLabel('收藏名称', { exact: true });
  await expect(field).toBeVisible();
  const above = await field.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return (
      document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e
    );
  });
  expect(above).toBe(true);
  await field.fill('文件夹编辑回归');
  await p.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(folder).toBeVisible();
  await expect(folder).toContainText('文件夹编辑回归');
  await folder.locator('.folder-link').first().click({ button: 'right' });
  await p.getByRole('button', { name: '编辑', exact: true }).click();
  await editor.waitFor();
  await p.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(folder).toBeVisible();
  console.log(
    'PASS folder context edit is topmost, editable, saves into folder, Escape closes editor only',
  );
} finally {
  await c.close();
}

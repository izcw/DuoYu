import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';

// Use a disposable profile and the same offline data on both builds.
const label = process.argv[2] || 'react';
if (!/^[\w-]+$/.test(label)) throw Error('Invalid evidence directory');
const directory = path.resolve('work/visual-parity', label);
const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH || '.output/chrome-mv3',
);
await mkdir(directory, { recursive: true });
const context = await launchExtension('', {
  headless: true,
  colorScheme: 'light',
  viewport: { width: 1440, height: 900 },
  extension,
  args: [...(process.env.TEST_NO_WEBGL ? ['--disable-webgl'] : [])],
});
context.setDefaultTimeout(10000);
const errors = [],
  measurements = [];
try {
  await context.route(/^https?:/, (route) => route.abort());
  context.on('weberror', (event) => {
    errors.push(event.error().stack);
    console.error(String(event.error().stack).slice(0, 1100));
  });
  context.on('console', (event) => {
    if (
      event.type() === 'error' &&
      !event.text().includes('Failed to load resource')
    )
      console.log(event.text().slice(0, 230));
  });
  await prepareEditableDesktop(context);
  let page = await context.newPage();
  page.on('console', (m) => {
    if (
      m.type() === 'warning' ||
      (m.type() === 'error' && !m.text().includes('Failed to load resource'))
    )
      console.log(m.text().slice(0, 330));
  });
  const url =
    'chrome-extension://' +
    new URL(context.serviceWorkers()[0].url()).host +
    '/newtab.html';
  const button = (name) =>
    page
      .getByRole('button', { name, exact: true })
      .or(page.getByRole('radio', { name, exact: true }));
  const dock = (name) =>
    page
      .getByRole('navigation', { name: '快捷 Dock' })
      .getByRole('button', { name, exact: true });
  async function shot(name) {
    await page.mouse.move(400, 40);
    if (process.env.TEST_GLASS_EXPECT && ['backup', 'editor'].includes(name)) {
      await page
        .locator('[data-glass-ready]')
        .first()
        .waitFor({ state: 'attached', timeout: 15000 });
    }
    await page.waitForTimeout(550);
    await page.screenshot({
      path: path.join(directory, name + '.png'),
      animations: 'disabled',
    });
    measurements.push({
      name,
      ...(await page.evaluate(() => ({
        elements: document.querySelectorAll('*').length,
        canvases: document.querySelectorAll('canvas').length,
        glassReady: document.querySelectorAll('[data-glass-ready]').length,
        glassHosts: document.querySelectorAll('[data-glass-host]').length,
        overflow: Math.max(
          0,
          document.documentElement.scrollWidth - innerWidth,
        ),
        paints: performance
          .getEntriesByType('paint')
          .map((p) => [p.name, p.startTime]),
        scripts: performance
          .getEntriesByType('resource')
          .filter((r) => r.name.endsWith('.js'))
          .reduce((a, r) => a + r.decodedBodySize, 0),
      }))),
    });
    console.log('Captured', name);
  }
  await page.goto(url);
  await button('展开 常用工具').waitFor();
  await shot('home');
  await page.locator('.account-entry').click();
  await button('常规设置').waitFor();
  await shot('account');
  await button('备份与恢复').click();
  await button('导出备份').waitFor();
  await shot('backup');
  await button('常规设置').click();
  await shot('settings');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '设置' })).toHaveCount(0);
  await button('展开 常用工具').click();
  const folder = page.getByRole('dialog', { name: '常用工具', exact: true });
  await folder.waitFor();
  await shot('folder');
  await folder.locator('.folder-link').first().click({ button: 'right' });
  await button('编辑').click();
  await page.getByRole('dialog', { name: '编辑网址', exact: true }).waitFor();
  await shot('editor');
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('dialog', { name: '编辑网址', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(folder).toHaveCount(0);
  await page
    .locator('[data-library-page-id="library-demo"]')
    .waitFor({ state: 'attached' });
  await page.mouse.move(2, 450);
  await button('体验桌面').click();
  await page.locator('[data-library-id="demo-calendar"]').waitFor();
  await expect(
    page.locator(
      '[data-library-page-id="library-demo"] button.side-menu-choice',
    ),
  ).toHaveAttribute('aria-current', 'page');
  await page.waitForTimeout(600);
  await shot('library');
  await dock('标签工作区').click();
  await page.locator('.workspace-overlay').waitFor();
  await shot('workspace');
  await dock('便签').click();
  await page.locator('.memo-board').waitFor();
  await shot('memo');
  await dock('首页').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('narrow');
  page = await context.newPage();
  await page.goto(url.replace('newtab.html', 'popup.html'));
  await page.setViewportSize({ width: 340, height: 240 });
  await page.locator('.popup-header').waitFor();
  await shot('popup');
  await context.route('https://api.bimg.cc/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><defs><linearGradient id="sky" x2=".9" y2="1"><stop stop-color="#172a51"/><stop offset=".47" stop-color="#346c93"/><stop offset=".8" stop-color="#d69587"/><stop offset="1" stop-color="#f7d8a2"/></linearGradient></defs><rect width="1440" height="900" fill="url(#sky)"/></svg>',
    }),
  );
  page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await button('展开 常用工具').waitFor();
  await shot('wallpaper');
  expect(errors).toEqual([]);
} finally {
  await writeFile(
    path.join(directory, 'measurements.json'),
    JSON.stringify({ measurements, errors }, null, 2),
  );
  await context.close();
}

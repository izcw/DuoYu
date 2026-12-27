import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';

const extension = path.resolve('.output/chrome-mv3');
const channel = process.env.TEST_BROWSER_CHANNEL || 'msedge';
const context = await chromium.launchPersistentContext('', {
  channel,
  headless: true,
  viewport: { width: 1536, height: 729 },
  reducedMotion: 'no-preference',
  colorScheme: 'light',
  ignoreDefaultArgs: ['--disable-extensions'],
  args:
    channel === 'chrome'
      ? ['--enable-unsafe-extension-debugging']
      : [
          '--load-extension=' + extension,
          '--disable-extensions-except=' + extension,
        ],
});
try {
  if (channel === 'chrome') {
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send('Extensions.loadUnpacked', { path: extension });
    await cdp.detach();
  }
  context.setDefaultTimeout(12000);
  let requests = 0;
  await context.route('https://**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'api.bimg.cc')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="white"/></svg>',
      });
    if (url.hostname === 'api.bing.com') {
      requests++;
      const q = url.searchParams.get('query');
      return route.fulfill({
        json: [q, Array.from({ length: 10 }, (_, i) => q + ' ' + i)],
      });
    }
    return route.abort();
  });
  await prepareEditableDesktop(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.initialGridMoves = [];
    const record = (event) => {
      if (
        event.target.matches?.('.library-cell-grid > [data-library-id]') &&
        ['top', 'left'].includes(event.propertyName)
      )
        window.initialGridMoves.push(event.propertyName);
    };
    document.addEventListener('transitionrun', record);
    window.stopGridProbe = () => {
      document.removeEventListener('transitionrun', record);
      return window.initialGridMoves;
    };
  });
  await page.goto('chrome://newtab');
  const first = page.locator('[data-library-id="home-widget-1"]');
  await expect(first).toBeVisible();
  await expect(page.locator('.bottom-widgets .library-cell-grid')).toHaveClass(
    /grid-stack-animate/,
  );
  const moves = await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => done(window.stopGridProbe())),
        ),
      ),
  );
  assert.deepEqual(
    moves,
    [],
    'Initial icons must appear at their saved positions',
  );
  const moveEnabled = () =>
    first.evaluate((item) => {
      const style = getComputedStyle(item);
      return (
        style.transitionProperty.includes('top') &&
        style.transitionDuration.split(',').some((s) => parseFloat(s) > 0)
      );
    });
  assert.equal(await moveEnabled(), true, 'Reordering still animates');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(moveEnabled).toBe(false);
  console.log(
    'PASS initial grid placement, later transitions and reduced motion',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-bright-wallpaper',
    '',
  );
  await expect(page.locator('.clock-time')).toHaveCSS(
    'color',
    'rgb(34, 34, 34)',
  );
  const saved = () =>
    page.evaluate(async () => {
      const account = localStorage.getItem('duoyu-sync-account');
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('duoyu-account-' + account);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const store = db
          .transaction('libraryItems')
          .objectStore('libraryItems');
        return await new Promise((resolve, reject) => {
          const req = store.getAll();
          req.onerror = () => reject(req.error);
          req.onsuccess = () =>
            resolve(
              req.result.map(
                ({ id, pageId, order, gridX, gridY, width, height }) => [
                  id,
                  pageId,
                  order,
                  gridX,
                  gridY,
                  width,
                  height,
                ],
              ),
            );
        });
      } finally {
        db.close();
      }
    });
  const before = await saved();
  async function resize(width, height) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
  }
  const viewport = page.locator('.library-grid-container');
  const switcher = page.locator('.grid-view-switch button');
  for (const [width, height] of [
    [3840, 2160],
    [2560, 1440],
    [1920, 1080],
    [1536, 729],
    [1280, 606],
    [1280, 500],
    [1024, 640],
    [768, 600],
    [844, 390],
    [568, 320],
    [390, 844],
    [320, 568],
  ]) {
    await resize(width, height);
    const compact = width <= 1024 || height <= 500;
    await expect(switcher).toHaveCount(compact ? 1 : 0);
    const icon = await first.locator('.folder-icon').first().boundingBox();
    assert.ok(
      icon.width >= (width === 1280 && height === 606 ? 36 : 39) &&
        Math.abs(icon.width - icon.height) < 1,
      width + 'px icon is too small',
    );
    const area = await viewport.boundingBox();
    const search = await page.locator('.search-box').boundingBox();
    const dock = await page.locator('.desktop-dock').boundingBox();
    assert.ok(area.y >= search.y + search.height - 1);
    assert.ok(
      area.height >= 94,
      'at least one full row is reachable at ' + width + 'x' + height,
    );
    assert.ok(area.y + area.height <= dock.y + 1);
    assert.ok(dock.x >= 0 && dock.x + dock.width <= width);
    if (compact) {
      await expect(viewport).toHaveClass(/is-reflow/);
      if (width <= 390) {
        const card = await first.boundingBox();
        assert.ok(
          Math.abs(card.x + card.width / 2 - (area.x + area.width / 2)) < 2,
          'single-row folders must stay centered',
        );
      }
      assert.ok(
        await viewport.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    }
  }
  await switcher.click();
  await expect(viewport).toHaveClass(/is-original/);
  assert.ok(await viewport.evaluate((el) => el.scrollWidth > el.clientWidth));
  await switcher.click();
  await expect(viewport).toHaveClass(/is-reflow/);
  await first.locator('.folder-caption').click();
  const folder = page.locator('.folder-dialog .folder-icon-grid');
  await expect(folder).toBeVisible();
  await expect(page.locator('.folder-dialog h2')).toHaveCSS(
    'color',
    'rgb(34, 34, 34)',
  );
  assert.ok((await folder.boundingBox()).height <= 100);
  assert.ok(
    (await folder.locator('.folder-icon').first().boundingBox()).width >= 40,
  );
  await page.keyboard.press('Escape');
  await first.locator('.folder-caption').click({ button: 'right' });
  await expect(page.locator('.grid-item-menu')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.size-picker button').last()).toBeInViewport({
    ratio: 1,
  });
  await page.keyboard.press('Escape');
  await resize(1536, 729);
  await expect(switcher).toHaveCount(0);
  assert.deepEqual(
    await saved(),
    before,
    'reflow must not write back any desktop coordinates',
  );
  await resize(320, 568);
  const input = page.locator('#search-input');
  await input.focus();
  await input.evaluate((el) => {
    for (const value of ['d', 'du', 'duo', 'duoy', 'duoyu']) {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await expect(page.locator('.suggestion-list [role=option]')).toHaveCount(10);
  assert.equal(requests, 1);
  await input.press('ArrowUp');
  await expect(
    page.locator('.suggestion-list [aria-selected=true]'),
  ).toBeInViewport({ ratio: 0.98 });
  const popup = await page.locator('.search-suggestions').boundingBox();
  const dock = await page.locator('.desktop-dock').boundingBox();
  assert.ok(popup.y + popup.height <= dock.y);
  const accountButton = page.locator('.account-entry');
  await expect(accountButton).toBeVisible();
  assert.ok(popup.y + popup.height <= (await accountButton.boundingBox()).y);
  await input.press('Escape');
  await input.fill('');
  await input.blur();
  await page.keyboard.press('ArrowDown');
  await expect(
    page.locator('.desktop-library .library-grid-container'),
  ).toBeVisible();
  const sidebar = await page.locator('.library-page-menu').boundingBox();
  const search = await page.locator('.search-box').boundingBox();
  assert.ok(sidebar.x + sidebar.width <= search.x);
  await page.keyboard.press('ArrowDown');
  const weather = page.locator('.cell-widget[data-widget="weather"]');
  await expect(weather).toBeVisible();
  const date = page.locator('.calendar b').last();
  await expect(date).toBeVisible();
  for (const el of [weather, page.locator('.calendar')]) {
    assert.ok(
      await el.evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        return [...node.children].every((child) => {
          const rect = child.getBoundingClientRect();
          return (
            rect.bottom <= bounds.bottom + 1 && rect.right <= bounds.right + 1
          );
        });
      }),
      'widget details must fit even in compact cells',
    );
  }
  // In a short landscape window no menu button should be partially clipped.
  await resize(568, 320);
  const menu = page.locator('.library-page-menu');
  for (const target of [
    '.library-home',
    '[aria-current="page"]',
    '.library-page-add',
  ]) {
    await expect(menu.locator(target)).toBeInViewport({ ratio: 0.99 });
  }
  await resize(320, 568);
  const lastLink = page.locator('[data-library-id="demo-link-11"]');
  await lastLink.scrollIntoViewIfNeeded();
  await expect(lastLink).toBeInViewport({ ratio: 0.98 });
  await page.keyboard.press('Escape');
  await expect(first).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute(
    'data-fallback-theme',
    'dark',
  );
  await expect(page.locator('.clock-time')).toHaveCSS(
    'color',
    'rgb(243, 241, 255)',
  );
  await page.locator('[data-dock-id="duoyu-workspace"]').click();
  const ws = page.getByRole('searchbox', { name: '搜索工作区' });
  await expect(ws).toBeVisible();
  assert.ok((await ws.boundingBox()).width >= 150);
  await page.keyboard.press('Control+f');
  await expect(ws).toBeFocused();
  await page.locator('[data-dock-id="duoyu-memo"]').click();
  const create = page.getByRole('button', { name: '新建便签', exact: true });
  await expect(create).toBeInViewport({ ratio: 1 });
  await create.click();
  await expect(page.locator('.memo-card')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: '便签正文' })).toBeVisible();
  await page.locator('[data-dock-id="duoyu-home"]').click();
  await page.locator('.account-entry').click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(settings).toBeVisible();
  for (const name of ['常规设置', '备份与恢复', '账号与同步']) {
    await settings.getByRole('button', { name, exact: true }).click();
    assert.ok(
      await settings.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS reflow, saved geometry, folder sizes, search, keyboard, theme and narrow dialogs',
  );
} finally {
  await context.close();
}

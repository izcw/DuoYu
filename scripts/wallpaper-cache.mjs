import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
await mkdir('work', { recursive: true });
const profile = await mkdtemp(path.resolve('work/wallpaper-tests-'));
const extension = path.resolve('.output/chrome-mv3');
const image = await readFile('public/images/duoyu.png');
let payload = image;
let requests = 0;
let mode = 'image';
let releaseDownload;
let context;
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    channel: process.env.TEST_BROWSER_CHANNEL || 'chromium',
    headless: true,
    timezoneId: 'Asia/Shanghai',
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  await context.route('**/api/v1/guest-template',r=>r.fulfill({json:{configured:false,revision:'',entities:[]}}));
  await context.route('https://api.bimg.cc/**', async (r) => {
    requests++;
    if (mode === 'offline') return r.abort();
    if (mode === 'corrupt')
      return r.fulfill({ contentType: 'image/png', body: 'broken' });
    if (mode === 'delayed')
      await new Promise((resolve) => {
        releaseDownload = resolve;
      });
    return r.fulfill({ contentType: 'image/png', body: payload });
  });
}
async function record(page, action = 'read') {
  return page.evaluate(
    (action) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('duoyu-guest-template-v1');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('syncMeta', 'readwrite');
          const table = tx.objectStore('syncMeta');
          let value;
          const get = table.get('dailyImageCache');
          get.onsuccess = () => {
            value = get.result?.value;
            if (action === 'stale' && value) {
              value.sourceUrl = 'yesterday';
              table.put({id:'dailyImageCache',value});
            }
            if (action === 'clear') table.delete('dailyImageCache');
            if (action === 'corrupt' && value) {
              value.blob = new Blob(['bad'], { type: 'image/png' });
              table.put({id:'dailyImageCache',value});
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve(
              value
                ? {
                    sourceUrl: value.sourceUrl,
                    size: value.blob.size,
                    savedAt: value.savedAt,
                  }
                : null,
            );
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    action,
  );
}
async function loaded(page, width = 700) {
  await expect(page.locator('.wallpaper img.loaded')).toBeVisible();
  assert.equal(
    await page.locator('.wallpaper img').evaluate((el) => el.naturalWidth),
    width,
  );
  await expect(page.locator('.wallpaper-status')).toHaveCount(0);
}
try {
  await launch();
  let page = await context.newPage();
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    window.wallpaperDecodes = [];
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this);
      if (this.src.startsWith('blob:') && this.naturalWidth === 700)
        window.wallpaperDecodes.push(this.src);
    };
  });
  const expectSingleDecode = async () => {
    const imageURL = await page.locator('.wallpaper img').getAttribute('src');
    assert.deepEqual(await page.evaluate(() => window.wallpaperDecodes), [imageURL]);
  };
  await page.goto('chrome://newtab');
  await loaded(page);
  await expectSingleDecode();
  assert.equal((await record(page)).size, image.length);
  assert.equal(requests, 1);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('guest-template:duoyu:wallpaper-preview')),
    )
    .toBeTruthy();
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('#app')) return;
      window.__previewBeforeApp =
        document.documentElement.dataset.wallpaperPreview === 'ready';
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await loaded(page);
  await expectSingleDecode();
  assert.equal(requests, 1);
  assert.equal(await page.evaluate(() => window.__previewBeforeApp), true);
  await expect(page.locator('.wallpaper img')).toHaveCSS(
    'transition-duration',
    '0s',
  );
  await expect(page.locator('.wallpaper')).toHaveCSS(
    'background-image',
    'none',
  );
  console.log(
    'PASS startup preview exists before app mount; cached image has no fade through fallback',
  );
  await page.evaluate(() =>
    localStorage.setItem('guest-template:duoyu:wallpaper-preview', '{broken'),
  );
  await page.reload();
  await loaded(page);
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage
          .getItem('guest-template:duoyu:wallpaper-preview')
          ?.startsWith('{"version":'),
      ),
    )
    .toBe(true);
  assert.equal(requests, 1);
  console.log(
    'PASS malformed preview recovers without re-downloading wallpaper',
  );
  console.log('PASS persisted Blob and same-day cache hit');
  mode = 'offline';
  await context.close();
  await launch();
  page = await context.newPage();
  await page.goto('chrome://newtab');
  await loaded(page);
  assert.equal(requests, 1);
  console.log('PASS browser restart offline');
  await record(page, 'stale');
  await page.reload();
  await loaded(page);
  await expect.poll(() => requests).toBe(2);
  assert.equal((await record(page)).sourceUrl, 'yesterday');
  console.log('PASS stale cache survives offline update');
  mode = 'corrupt';
  await page.reload();
  await loaded(page);
  await expect.poll(() => requests).toBe(3);
  await page.waitForTimeout(200);
  assert.equal((await record(page)).sourceUrl, 'yesterday');
  console.log('PASS corrupt download cannot replace good cache');
  mode = 'image';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect
    .poll(async () => (await record(page)).sourceUrl)
    .not.toBe('yesterday');
  console.log('PASS reconnect updates cache');
  await record(page, 'clear');
  mode = 'offline';
  await page.evaluate(() => localStorage.removeItem('guest-template:duoyu:wallpaper-preview'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await expect(page.locator('.wallpaper-status')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute(
    'data-fallback-theme',
    'light',
  );
  await expect(page.locator('.wallpaper')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(page.locator('.wallpaper-shade')).toHaveCSS('opacity', '0');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute(
    'data-fallback-theme',
    'dark',
  );
  await expect(page.locator('.wallpaper')).toHaveCSS(
    'background-color',
    'rgb(0, 0, 0)',
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.wallpaper')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  console.log(
    'PASS offline fallback follows system light/dark changes without colored shade',
  );
  const timed = await context.newPage();
  await timed.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      original(
        query.includes('prefers-color-scheme')
          ? '(unknown-color-scheme: unavailable)'
          : query,
      );
  });
  // Keep the initial assertion on the night side of the boundary even when
  // extension startup takes more than one second.
  await timed.clock.install({ time: new Date('2026-10-21T06:59:00+08:00') });
  await timed.clock.pauseAt(new Date('2026-10-21T06:59:59+08:00'));
  await timed.goto('chrome://newtab');
  await expect(timed.locator('html')).toHaveAttribute(
    'data-fallback-theme',
    'dark',
  );
  await timed.clock.fastForward(2000);
  await expect(timed.locator('html')).toHaveAttribute(
    'data-fallback-theme',
    'light',
  );
  await timed.clock.fastForward(12 * 60 * 60 * 1000);
  await expect(timed.locator('html')).toHaveAttribute(
    'data-fallback-theme',
    'dark',
  );
  // Playwright's clock belongs to the context, including tabs opened below.
  await timed.clock.resume();
  await timed.close();
  console.log(
    'PASS unsupported system preference switches by local time at 07:00 and 19:00',
  );
  mode = 'image';
  requests = 0;
  const second = await context.newPage();
  await Promise.all([page.reload(), second.goto('chrome://newtab')]);
  await Promise.all([loaded(page), loaded(second)]);
  assert.equal(requests, 1);
  console.log('PASS concurrent tabs share one download');
  await second.close();
  await record(page, 'corrupt');
  await page.reload();
  await loaded(page);
  assert.equal((await record(page)).size, image.length);
  console.log('PASS corrupt stored image recovers');
  await record(page, 'stale');
  await page.evaluate(() => {
    const key = 'guest-template:duoyu:wallpaper-preview';
    const preview = JSON.parse(localStorage.getItem(key));
    preview.sourceUrl =
      'https://api.bimg.cc/today?uhd=true&mkt=zh-CN&date=2000-1-1';
    preview.version = `${preview.sourceUrl}:1`;
    localStorage.setItem(key, JSON.stringify(preview));
  });
  mode = 'delayed';
  payload = await readFile('public/images/google.png');
  const newWidth = 128;
  await page.reload();
  await expect.poll(() => typeof releaseDownload).toBe('function');
  await expect(page.locator('.clock-time')).toBeVisible();
  await loaded(page);
  await expect(page.locator('html')).toHaveAttribute(
    'data-wallpaper-preview',
    'ready',
  );
  releaseDownload();
  await expect
    .poll(() =>
      page.locator('.wallpaper img').evaluate((img) => img.naturalWidth),
    )
    .toBe(newWidth);
  await loaded(page, newWidth);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('guest-template:duoyu:wallpaper-preview')).sourceUrl,
      ),
    )
    .not.toContain('2000-1-1');
  mode = 'image';
  const count = requests;
  await page.reload();
  await loaded(page, newWidth);
  assert.equal(requests, count);
  await expect(page.locator('html')).toHaveAttribute(
    'data-wallpaper-preview',
    'ready',
  );
  console.log(
    'PASS startup uses cached wallpaper regardless of date; changed image updates original and preview before reload',
  );
} finally {
  await context?.close();
}

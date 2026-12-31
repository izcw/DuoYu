// Usage: node scripts/newtab-performance.mjs LABEL [msedge|chrome]
// Set TEST_EXTENSION_PATH to compare the same fixture against a previous build.
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
import { mkdir, writeFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';

const label = process.argv[2] ?? 'perf-react',
  channel = process.argv[3] ?? process.env.TEST_BROWSER_CHANNEL ?? 'msedge';
if (!/^[a-z0-9-]+$/i.test(label)) throw Error('Invalid evidence name');
const extension = path.resolve(
  process.env.TEST_EXTENSION_PATH ?? '.output/chrome-mv3',
);
const folder = path.resolve('work/visual-parity', label);
await mkdir(folder, { recursive: true });
const samples = Number(process.env.TEST_PERF_SAMPLES ?? 7);
const ctx = await launchExtension('', {
  channel,
  headless: true,
  viewport: { width: 1440, height: 900 },
  extension,
});
const report = {
  channel,
  label,
  version: ctx.browser()?.version(),
  samples: [],
  settings: [],
  errors: [],
};
const round = (v) => Math.round(v * 10) / 10;
async function record() {
  await writeFile(
    path.join(folder, 'timings.json'),
    JSON.stringify(report, null, 2),
  );
}
try {
  const files = await readdir(extension, { recursive: true });
  report.bytes = 0;
  for (const file of files) {
    const st = await stat(path.join(extension, file));
    if (st.isFile()) report.bytes += st.size;
  }
  await ctx.route(/^https?:/, (route) => route.abort());
  ctx.on('weberror', (e) => report.errors.push(e.error().message));
  await prepareEditableDesktop(ctx);
  const url =
    'chrome-extension://' +
    new URL(ctx.serviceWorkers()[0].url()).host +
    '/newtab.html';
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(150000);
  await page.addInitScript(() => {
    const state = (window.measurements = {
      tasks: [],
      ready: null,
      firstGlass: null,
      firstGlassFrame: null,
    });
    new PerformanceObserver((list) => {
      state.tasks.push(
        ...list.getEntries().map((e) => [e.startTime, e.duration]),
      );
    }).observe({ type: 'longtask', buffered: true });
    const observer = new MutationObserver(() => {
      if (
        !state.ready &&
        document.querySelector('.clock-time') &&
        document.querySelector('[data-library-id="home-widget-1"]') &&
        document.querySelector('#search-input')
      ) {
        state.ready = performance.now();
      }
      if (!state.firstGlass && document.querySelector('[data-glass-host]'))
        state.firstGlass = performance.now();
      if (
        !state.firstGlassFrame &&
        document.querySelector('[data-glass-ready]')
      )
        state.firstGlassFrame = performance.now();
    });
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-glass-ready', 'data-library-id'],
    });
  });
  const home = page.locator('[data-library-id="home-widget-1"]');
  const waitHome = async () => {
    await home.waitFor();
    await page.waitForFunction(() => window.measurements.ready !== null);
  };
  const roundtrip = async () => {
    const start = performance.now();
    await page.goto(url);
    await waitHome();
    const uiMs = round(performance.now() - start);
    await page.waitForTimeout(360);
    const data = await page.evaluate(() => {
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      const js = performance
        .getEntriesByType('resource')
        .filter((e) => e.name.endsWith('.js'));
      const entries = js.map((e) => e.name.split('/').at(-1));
      return {
        ready: Math.round(window.measurements.ready),
        fcp: fcp?.startTime ?? null,
        load: Math.round(
          performance.getEntriesByType('navigation')[0].loadEventEnd,
        ),
        blocking: Math.round(
          window.measurements.tasks.reduce(
            (s, e) => s + Math.max(0, e[1] - 50),
            0,
          ),
        ),
        scripts: entries,
        dom: document.querySelectorAll('*').length,
      };
    });
    if (!data.scripts.length) {
      // Chromium can hide extension URLs from the resource timing API.
      // Enumerate executed scripts after the timing sample has finished.
      const session = await ctx.newCDPSession(page);
      const names = new Set();
      session.on('Debugger.scriptParsed', ({ url }) => {
        if (url.startsWith('chrome-extension://') && url.endsWith('.js'))
          names.add(url.split('/').at(-1));
      });
      await session.send('Debugger.enable');
      await session.send('Debugger.disable');
      await session.detach();
      data.scripts = [...names];
    }
    let bytes = 0;
    if (!data.scripts.length) throw Error('No script timing evidence');
    for (const script of data.scripts) {
      const f = files.find((f) => path.basename(f) === script);
      if (f) bytes += (await stat(path.join(extension, f))).size;
    }
    report.loadedScripts = data.scripts;
    delete data.scripts;
    report.samples.push({ ...data, uiMs, jsBytes: bytes });
    await record();
  };
  for (let i = 0; i < samples; i++) await roundtrip();
  console.log(
    'Measured home',
    report.samples.map((s) => s.ready),
  );
  for (let i = 0; i < Number(process.env.TEST_PERF_SETTINGS ?? 2); i++) {
    const before = await page.evaluate(() => performance.now());
    const start = performance.now();
    await page.locator('.account-entry').click();
    const settings = page.getByRole('dialog', { name: '设置', exact: true });
    await settings.waitFor();
    const general = settings
      .getByRole('radio', { name: '常规设置' })
      .or(settings.getByRole('button', { name: '常规设置' }));
    await general.waitFor();
    const openMs = round(performance.now() - start);
    await general.click();
    await expect(
      settings.getByText('玻璃效果', { exact: true }).first(),
    ).toBeVisible();
    const firstActionMs = round(performance.now() - start);
    await page.waitForTimeout(700);
    const glass = await page.evaluate(
      (before) => ({
        mount: window.measurements.firstGlass
          ? Math.round(window.measurements.firstGlass - before)
          : null,
        frame: window.measurements.firstGlassFrame
          ? Math.round(window.measurements.firstGlassFrame - before)
          : null,
        blocking: Math.round(
          window.measurements.tasks
            .filter((t) => t[0] >= before)
            .reduce((s, t) => s + Math.max(0, t[1] - 50), 0),
        ),
        controls: document.querySelectorAll('[data-glass-host]').length,
        ready: document.querySelectorAll('[data-glass-ready]').length,
      }),
      before,
    );
    await page.screenshot({
      path: path.join(folder, 'settings-' + (i + 1) + '.png'),
    });
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    const r = { openMs, firstActionMs, glass };
    report.settings.push(r);
    await record();
    console.log('Before reload', r);
    const reload = performance.now();
    await page.reload();
    await waitHome();
    r.reloadMs = round(performance.now() - reload);
    await record();
    console.log('Reload', r.reloadMs);
  }
  expect(report.errors).toEqual([]);
} finally {
  await record();
  await ctx.close();
}

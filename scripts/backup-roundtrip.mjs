// Exercise an actual JSON download and re-import in separate, offline browser
// profiles. The optional --observe flag records the historical build unchanged.
import assert from 'node:assert/strict';
import { checkDialogContrast } from './fixtures/dialog-contrast.mjs';
import { expect } from '@playwright/test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { offlineBackup } from './fixtures/offline-backup.mjs';

const observe = process.argv.includes('--observe');
const label =
  process.env.TEST_EVIDENCE ??
  (observe ? 'original-roundtrip' : 'react-roundtrip');
if (!/^[a-z0-9-]+$/i.test(label)) throw Error('Invalid label');
const root = path.resolve('work/visual-parity', label);
await mkdir(root, { recursive: true });
// Set TEST_UPGRADE_FROM to an unpacked Vue build to also exercise in-place
// extension updates without clearing or reseeding an existing IndexedDB.
const current = path.resolve(
  process.env.TEST_EXTENSION_PATH ?? '.output/chrome-mv3',
);
const legacy =
  process.env.TEST_UPGRADE_FROM && path.resolve(process.env.TEST_UPGRADE_FROM);
const reuse = legacy ? await mkdtemp(path.resolve('work/upgrade-')) : '';
let previous;
let previousId;
const checks = {};
const file = path.join(root, 'test-backup.json');
const { shot, button, profile, settings } = offlineBackup({
  root,
  current,
  legacy,
  reuse,
});
async function read(page) {
  return page.evaluate(async () => {
    const owner = localStorage.getItem('duoyu-sync-account');
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('duoyu-account-' + owner);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const names = [
        'libraryItems',
        'libraryPages',
        'shortcuts',
        'preferences',
        'syncAssets',
        'memos',
        'memoPages',
        'syncOutbox',
      ];
      const tx = db.transaction(names);
      const entries = await Promise.all(
        names.map(
          (name) =>
            new Promise((resolve, reject) => {
              const get = tx.objectStore(name).getAll();
              get.onsuccess = () => resolve([name, get.result]);
              get.onerror = () => reject(get.error);
            }),
        ),
      );
      const storage = Object.fromEntries(
        Object.entries(localStorage)
          .filter(([key]) => key.startsWith('account:' + owner + ':'))
          .map(([key, v]) => [key.slice(owner.length + 9), v]),
      );
      return {
        ...Object.fromEntries(entries),
        storage,
        theme: localStorage.getItem('duoyu-theme'),
        glass: document.documentElement.dataset.glassMode,
      };
    } finally {
      db.close();
    }
  });
}

await profile('source', async (page) => {
  await page.evaluate(async () => {
    const owner = localStorage.getItem('duoyu-sync-account'),
      scoped = 'account:' + owner + ':';
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 165, 84);
    sky.addColorStop(0, '#13274c');
    sky.addColorStop(0.68, '#307592');
    sky.addColorStop(1, '#e79a89');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 160, 96);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    const hash = [
      ...new Uint8Array(
        await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
      ),
    ]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('');
    const asset = 'duoyu-asset:' + hash;
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('duoyu-account-' + owner);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(
        [
          'libraryItems',
          'libraryPages',
          'preferences',
          'shortcuts',
          'syncAssets',
          'memos',
          'memoPages',
        ],
        'readwrite',
      );
      const store = (table, row) => tx.objectStore(table).put(row);
      const link = {
        icon: '/images/bing.svg',
        kind: 'link',
        parent: '',
        width: 1,
        height: 1,
        order: 0,
        url: 'https://example.invalid/test',
        updatedAt: 1,
      };
      store('libraryPages', {
        id: 'from-source',
        order: 2,
        name: '恢复校验页',
        icon: 'Bookmark',
      });
      store('libraryItems', {
        ...link,
        id: 'carry-link',
        name: '恢复位置',
        pageId: 'from-source',
        gridX: 11,
        gridY: 5,
      });
      store('libraryItems', {
        ...link,
        id: 'carry-widget',
        kind: 'widget',
        url: '',
        icon: '',
        widget: 'note',
        name: '备忘',
        text: '重启后也保留',
        pageId: 'from-source',
        order: 1,
        gridX: 4,
        gridY: 2,
        width: 3,
        height: 2,
        widgetSize: {
          minWidth: 2,
          minHeight: 2,
          maxWidth: 5,
          maxHeight: 4,
          width: 3,
          height: 2,
        },
      });
      store('libraryItems', {
        ...link,
        id: 'carry-dock',
        name: '恢复快捷方式',
        pageId: '__dock',
      });
      store('shortcuts', {
        id: 'wallpaper',
        items: [
          {
            id: 'carry-wheel',
            name: '轮盘入口',
            url: link.url,
            icon: link.icon,
          },
        ],
      });
      store('shortcuts', {
        id: 'engines',
        items: [
          { id: 'google', name: 'Google', icon: '/images/google.png' },
          { id: 'bing', name: 'Bing', icon: link.icon },
        ],
      });
      store('memoPages', {
        id: 'memo-source',
        name: '资料页',
        icon: 'Notes',
        order: 0,
      });
      store('memos', {
        id: 'memo-note',
        title: '核对清单',
        body: '**检查正文**',
        pageId: 'memo-source',
        color: 'sky',
        x: 12,
        y: 44,
        width: 272,
        height: 206,
        layer: 1,
        archiveOrder: 0,
        createdAt: 1,
        updatedAt: 2,
        archivedAt: null,
      });
      store('syncAssets', { id: hash, blob, createdAt: Date.now() });
      const prefs = {
        glassMode: 'soft',
        searchEngine: 'google',
        'layout:from-source': 'auto',
        dockOrder: [
          'duoyu-home',
          'duoyu-workspace',
          'duoyu-memo',
          'carry-dock',
          'duoyu-translate',
        ],
        'wallpaperDesktop:default': {
          id: 'default',
          created: 1,
          selection: 'upload',
          asset,
        },
        'savedWallpaper:upload': {
          selection: 'upload',
          blob: asset,
          contentHash: hash,
        },
        wallpaperResumeDesktop: 'default',
        hypotheticalPrivateToken: 'test-only-private-marker',
      };
      for (const [id, value] of Object.entries(prefs))
        store('preferences', { id, value });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      localStorage.setItem('duoyu-theme', 'dark');
      localStorage.setItem(scoped + 'duoyu-workspace-view', 'list');
      localStorage.setItem(scoped + 'duoyu-library-page', 'from-source');
      localStorage.setItem(scoped + 'duoyu-layout-from-source', 'auto');
      localStorage.setItem(
        'account:unrelated:duoyu-layout-test',
        'test-only-foreign-account',
      );
    } finally {
      db.close();
    }
  });
  await settings(page);
  const download = page.waitForEvent('download');
  await button(page, '导出备份').click();
  await (await download).saveAs(file);
  await shot(page, 'export');
  if (legacy) {
    await page.keyboard.press('Escape');
    // A pending write and a local image must outlive the extension update.
    await page.evaluate(async () => {
      const owner = localStorage.getItem('duoyu-sync-account');
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('duoyu-account-' + owner);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        const tx = db.transaction(['libraryItems', 'syncOutbox'], 'readwrite');
        const get = tx.objectStore('libraryItems').get('carry-link');
        get.onsuccess = () =>
          tx.objectStore('syncOutbox').put({
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            rows: {
              'libraryItems:carry-link': {
                table: 'libraryItems',
                id: 'carry-link',
                base: null,
                value: get.result,
              },
            },
          });
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    });
    previous = await read(page);
    previousId = new URL(page.url()).hostname;
  }
});
const content = await readFile(file, 'utf8'),
  backup = JSON.parse(content);
assert.equal(backup.format, 'duoyu-backup');
if (!legacy)
  checks.noUnknownPreference = !content.includes('test-only-private-marker');
checks.noOtherAccount = !content.includes('test-only-foreign-account');
checks.noSyncInternals = !Object.keys(backup.tables).some((name) =>
  name.startsWith('sync'),
);
if (!legacy)
  checks.hasDeviceTheme = backup.preferences['duoyu-theme'] === 'dark';
if (legacy)
  await profile('upgrade', async (page) => {
    await expect(page.getByRole('button', { name: '我的账号' })).toBeVisible();
    const now = await read(page);
    checks.sameExtensionId = new URL(page.url()).hostname === previousId;
    for (const name of [
      'libraryItems',
      'libraryPages',
      'shortcuts',
      'memos',
      'memoPages',
      'syncOutbox',
    ]) {
      assert.ok(previous[name].length);
      assert.deepEqual(
        now[name],
        previous[name],
        name + ' changed during upgrade',
      );
      checks['preserved:' + name] = true;
    }
    checks.upgradeDisplay =
      now.theme === 'dark' &&
      now.glass === 'soft' &&
      now.storage['duoyu-workspace-view'] === 'list';
    const bytes = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open(
          'duoyu-account-' + localStorage.getItem('duoyu-sync-account'),
        );
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        const asset = await new Promise((resolve, reject) => {
          const get = db
            .transaction('syncAssets')
            .objectStore('syncAssets')
            .getAll();
          get.onsuccess = () => resolve(get.result[0]);
          get.onerror = () => reject(get.error);
        });
        return [
          ...new Uint8Array(
            await crypto.subtle.digest(
              'SHA-256',
              await asset.blob.arrayBuffer(),
            ),
          ),
        ]
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      } finally {
        db.close();
      }
    });
    checks.preservedImage = bytes === previous.syncAssets[0].id;
    await page.mouse.move(3, 420);
    await button(page, '恢复校验页').click();
    await expect(
      page.locator('.cell-link[aria-label="打开收藏 恢复位置"]'),
    ).toBeVisible();
    await shot(page, 'in-place');
  });
checks.oneAsset = backup.assets.length === 1;
async function loadFile(page, includeSettings) {
  await settings(page);
  await button(page, '导入备份').click();
  const dialog = page.getByRole('dialog', { name: '导入JSON文件' });
  if (includeSettings) await dialog.getByRole('checkbox').check();
  await dialog.locator('input[type=file]').setInputFiles(file);
  const submit = button(dialog, '导入数据');
  await expect(submit).toBeEnabled();
  await shot(page, includeSettings ? 'preview' : 'content-only');
  await submit.click();
  await expect(
    dialog.getByRole('status').filter({ hasText: '导入已保存' }),
  ).toBeVisible();
  await shot(page, includeSettings ? 'committed' : 'content-only-confirm');
  await button(dialog, '完成').click();
  await page.keyboard.press('Escape');
}
await profile('target', async (page) => {
  const initialTheme = (await read(page)).theme;
  await loadFile(page, true);
  const before = await read(page);
  checks.appliedOffline = before.glass === 'soft';
  await page.reload({ timeout: 120000 });
  await page.locator('.clock-time').waitFor();
  const result = await read(page);
  const item = (name) => result.libraryItems.find((i) => i.name === name);
  const link = item('恢复位置'),
    widget = item('备忘'),
    dock = item('恢复快捷方式');
  const settings = Object.fromEntries(
    result.preferences.map((r) => [r.id, r.value]),
  );
  checks.keptExisting = result.libraryPages.some(
    (p) => p.id === 'library-demo',
  );
  checks.placement =
    link?.gridX === 11 &&
    link.gridY === 5 &&
    widget?.gridX === 4 &&
    widget.gridY === 2;
  checks.widgetBounds =
    widget?.widgetSize?.maxHeight === 4 && widget.widgetSize.minWidth === 2;
  checks.remappedPage =
    link.pageId !== 'from-source' &&
    result.libraryPages.some(
      (p) => p.id === link.pageId && p.name === '恢复校验页',
    );
  checks.layout =
    settings['layout:' + link.pageId] === 'auto' &&
    !settings['layout:from-source'] &&
    result.storage['duoyu-layout-' + link.pageId] === 'auto';
  checks.dock =
    dock?.pageId === '__dock' &&
    settings.dockOrder?.includes(dock.id) &&
    !settings.dockOrder.includes('carry-dock');
  checks.wheel = result.shortcuts.some(
    (g) => g.id === 'wallpaper' && g.items.some((i) => i.name === '轮盘入口'),
  );
  checks.engines =
    result.shortcuts.some(
      (g) => g.id === 'engines' && g.items[0].id === 'google',
    ) && settings.searchEngine === 'google';
  const theme = legacy
    ? (backup.preferences['duoyu-theme'] ?? initialTheme)
    : 'dark';
  checks.theme =
    result.theme === theme && result.storage['duoyu-workspace-view'] === 'list';
  if (legacy) {
    checks.filteredUnknownPreference =
      content.includes('test-only-private-marker') &&
      !JSON.stringify(result).includes('test-only-private-marker');
    checks.preservedUnspecifiedTheme =
      theme === initialTheme && initialTheme === result.theme;
  }
  checks.wallpaper =
    settings['savedWallpaper:upload']?.blob ===
    'duoyu-asset:' + result.syncAssets[0]?.id;
  checks.memos = result.memos.some(
    (m) =>
      m.body === '**检查正文**' &&
      result.memoPages.some((p) => p.id === m.pageId && p.name === '资料页'),
  );
  checks.queued = result.syncOutbox.length > 0;
  await shot(page, 'after-reload');
  await page.mouse.move(3, 420);
  await button(page, '恢复校验页').click();
  await page.waitForTimeout(460);
  await shot(page, 'restored');
});
await profile('content', async (page) => {
  const original = await read(page);
  await loadFile(page, false);
  const result = await read(page);
  checks.optOut =
    JSON.stringify(original.preferences) ===
      JSON.stringify(result.preferences) &&
    !result.shortcuts.length &&
    !result.libraryItems.some((i) => i.pageId === '__dock') &&
    result.theme === original.theme;
  checks.unusedImagesSkipped =
    result.syncAssets.length === original.syncAssets.length;

  // The same bytes must not silently append another set of pages and memos
  // when the user changes only the import options on the next attempt.
  await page.reload({ timeout: 120000 });
  await button(page, '展开 常用工具').waitFor();
  await settings(page);
  await button(page, '导入备份').click();
  const dialog = page.getByRole('dialog', { name: '导入JSON文件' });
  const settingsBox = dialog.getByRole('checkbox', { name: /同时导入设置/ });
  await settingsBox.check();
  await dialog.locator('input[type=file]').setInputFiles(file);
  const submit = button(dialog, '导入数据');
  await expect(submit).toBeEnabled();
  await submit.click();
  const warning = dialog
    .getByRole('alert')
    .filter({ hasText: '这个文件已经导入过了' });
  const success = dialog.getByRole('status').filter({ hasText: '导入已保存' });
  await expect(warning.or(success)).toBeVisible();
  const after = await read(page);
  const count = (state) => [
    state.libraryPages.length,
    state.libraryItems.length,
    state.memos.length,
  ];
  console.log(
    'Repeated import (pages, items, memos)',
    count(result),
    '->',
    count(after),
  );
  checks.toggleDedup =
    (await warning.isVisible()) &&
    JSON.stringify(count(result)) === JSON.stringify(count(after)) &&
    !after.shortcuts.length;
  await shot(page, 'repeat');
  if (!observe) {
    await expect(warning).toBeVisible();
    await expect(submit).toBeDisabled();
    const repeat = dialog.getByRole('checkbox', { name: /确认再次导入/ });
    await repeat.check();
    await expect(submit).toBeEnabled();
    await settingsBox.uncheck();
    await expect(repeat).toHaveCount(0);
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(warning).toBeVisible();
    await expect(repeat).not.toBeChecked();
    await expect(submit).toBeDisabled();
    checks.repeatRequiresNewConsent = true;
    // The second extension page sees the same database and receipt. Both
    // users confirm before either submits. A stale confirmation must reset.
    const peer = await page.context().newPage();
    peer.setDefaultTimeout(12000);
    await peer.emulateMedia({ colorScheme: 'dark' });
    await peer.setViewportSize({ width: 1080, height: 798 });
    await peer.goto(page.url());
    await button(peer, '展开 常用工具').waitFor();
    await settings(peer);
    await button(peer, '导入备份').click();
    const other = peer.getByRole('dialog', { name: '导入JSON文件' });
    await other.locator('input[type=file]').setInputFiles(file);
    const peerSubmit = button(other, '导入数据');
    const peerCheck = other.getByRole('checkbox', { name: /确认再次导入/ });
    await peerSubmit.click();
    await expect(peerCheck).toBeVisible();
    await expect(peer.locator('html')).toHaveAttribute(
      'data-fallback-theme',
      'dark',
    );
    const textSurfaces =
      '.intro, .file-picker strong, .file-picker span, .settings-option, .import-summary strong, .import-summary span, .error';
    await checkDialogContrast(dialog, textSurfaces);
    await checkDialogContrast(other, textSurfaces);
    await shot(peer, 'repeat-dark');
    await peerCheck.check();
    await repeat.check();
    await Promise.all([
      submit.evaluate((b) => b.click()),
      peerSubmit.evaluate((b) => b.click()),
    ]);
    await expect
      .poll(
        async () =>
          (await success.count()) +
          (await other
            .getByRole('status')
            .filter({ hasText: '导入已保存' })
            .count()),
      )
      .toBe(1);
    const lost = (await success.count()) ? other : dialog;
    await expect(
      lost.getByRole('checkbox', { name: /确认再次导入/ }),
    ).not.toBeChecked();
    await expect(button(lost, '导入数据')).toBeDisabled();
    checks.twoTabsOneRepeat = true;
    await peer.close();
    const confirmed = await read(page);
    checks.explicitRepeat =
      confirmed.memos.length ===
        2 * result.memos.length - original.memos.length &&
      confirmed.libraryItems.length ===
        2 * result.libraryItems.length - original.libraryItems.length;
  }
});
await writeFile(
  path.join(root, 'checks.json'),
  JSON.stringify(checks, null, 2),
);
console.log(
  'JSON roundtrip',
  Object.values(checks).filter(Boolean).length,
  '/',
  Object.keys(checks).length,
);
for (const [key, ok] of Object.entries(checks))
  if (!ok) console.log('FAIL', key);
if (!observe) assert.ok(Object.values(checks).every(Boolean));

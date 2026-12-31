import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { mkdir, stat, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { offlineBackup } from './fixtures/offline-backup.mjs';

const observe = process.argv.includes('--observe');
const tag = process.env.TEST_EVIDENCE ?? 'backup-media';
if (!/^[a-z0-9-]+$/i.test(tag)) throw Error('Invalid label');
const root = path.resolve('work/visual-parity', tag);
await mkdir(root, { recursive: true });
const current = path.resolve(
  process.env.TEST_EXTENSION_PATH ?? '.output/chrome-mv3',
);
const { profile, settings, shot, button } = offlineBackup({ root, current });
const file = path.join(root, 'wallpapers-' + randomUUID() + '.json');
const MiB = 1024 * 1024;
const report = {};
try {
  await profile('media-source', async (page) => {
    await settings(page);
    const exportButton = button(page, '导出备份');
    let downloads = 0;
    page.on('download', () => downloads++);
    const hashes = await page.evaluate(async () => {
      const owner = localStorage.getItem('duoyu-sync-account');
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('duoyu-account-' + owner);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const images = [];
      // Pad actual test PNGs with trailing zeroes to exercise same-size byte
      // budgets on every machine, independent of the PNG compression ratio.
      for (const mb of [20, 17, 1]) {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = ['#34768b', '#204483', '#ba717e'][images.length];
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        const blob = new Blob(
          [png, new Uint8Array(mb * 1024 * 1024 - png.size)],
          { type: 'image/png' },
        );
        const id = [
          ...new Uint8Array(
            await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
          ),
        ]
          .map((x) => x.toString(16).padStart(2, '0'))
          .join('');
        images.push({ id, blob });
      }
      const read = FileReader.prototype.readAsDataURL;
      FileReader.prototype.readAsDataURL = function (blob) {
        if (blob.size >= 1024 * 1024) window.__encodes++;
        return read.call(this, blob);
      };
      window.__mediaCase = async (scenario) => {
        const tx = db.transaction(['syncAssets', 'preferences'], 'readwrite');
        const prefs = tx.objectStore('preferences');
        for (const [i, image] of images.entries()) {
          tx.objectStore('syncAssets').put({
            id: image.id,
            blob:
              i === 0 && scenario === 'mismatch' ? images[2].blob : image.blob,
            createdAt: Date.now(),
          });
          const id = [
            'savedWallpaper:upload',
            'savedWallpaper:store',
            'wallpaperDesktop:default',
          ][i];
          const ref = 'duoyu-asset:' + image.id;
          if (i === 2 && scenario !== 'oversize') prefs.delete(id);
          else
            prefs.put({
              id,
              value:
                i === 2
                  ? {
                      id: 'default',
                      selection: 'upload',
                      asset: ref,
                      created: 1,
                    }
                  : {
                      selection: i === 0 ? 'upload' : 'bing:1000',
                      blob: ref,
                      contentHash: image.id,
                    },
            });
        }
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        window.__encodes = 0;
      };
      return images.slice(0, 2).map((i) => i.id);
    });
    report.hashes = hashes;
    for (const scenario of ['oversize', 'mismatch', 'valid']) {
      await expect(exportButton).toBeEnabled({ timeout: 8000 });
      await page.evaluate((s) => window.__mediaCase(s), scenario);
      const started = performance.now();
      const before = downloads;
      if (observe || scenario === 'valid') {
        const download = page.waitForEvent('download', { timeout: 45000 });
        await exportButton.click();
        const result = await download;
        assert.equal(await result.failure(), null);
        report[scenario + 'Bytes'] = (await stat(await result.path())).size;
        if (scenario === 'valid') await result.saveAs(file);
      } else {
        await exportButton.click();
        await expect(page.getByRole('alert')).toContainText(
          scenario === 'oversize' ? '超过 50 MB' : '图片校验失败',
        );
      }
      report[scenario] = {
        ms: Math.round(performance.now() - started),
        downloads: downloads - before,
        readers: await page.evaluate(() => window.__encodes),
      };
      await shot(page, scenario);
      console.log(scenario, report[scenario]);
      if (!observe) {
        assert.equal(report[scenario].downloads, scenario === 'valid' ? 1 : 0);
        if (scenario !== 'valid') assert.equal(report[scenario].readers, 0);
        if (scenario === 'valid')
          assert.ok(
            report.validBytes > 49 * MiB && report.validBytes < 50 * MiB,
          );
      }
    }
  });
  await profile('media-target', async (page) => {
    await settings(page);
    await button(page, '导入备份').click();
    const dialog = page.getByRole('dialog', { name: '导入JSON文件' });
    await dialog.getByRole('checkbox').check();
    const start = performance.now();
    await dialog.locator('input[type=file]').setInputFiles(file);
    const submit = button(dialog, '导入数据');
    await expect(submit).toBeEnabled({ timeout: 45000 });
    report.previewMs = Math.round(performance.now() - start);
    await shot(page, 'preview');
    await submit.click();
    await expect(
      dialog.getByRole('status').filter({ hasText: '导入已保存' }),
    ).toBeVisible({ timeout: 30000 });
    await shot(page, 'committed');
    const stored = await page.evaluate(async () => {
      const owner = localStorage.getItem('duoyu-sync-account');
      const req = (r) =>
        new Promise((resolve, reject) => {
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
      const db = await req(indexedDB.open('duoyu-account-' + owner));
      try {
        const tx = db.transaction(['preferences', 'syncAssets']);
        const [assets, settings] = await Promise.all([
          req(tx.objectStore('syncAssets').getAll()),
          req(tx.objectStore('preferences').getAll()),
        ]);
        const hashes = [];
        for (const { blob } of assets)
          hashes.push(
            [
              ...new Uint8Array(
                await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
              ),
            ]
              .map((x) => x.toString(16).padStart(2, '0'))
              .join(''),
          );
        return {
          hashes: hashes.sort(),
          refs: settings
            .filter((p) => p.id.startsWith('savedWallpaper:'))
            .map((p) => p.value.blob)
            .sort(),
        };
      } finally {
        db.close();
      }
    });
    report.imagesMatch =
      JSON.stringify(stored.hashes) === JSON.stringify(report.hashes.sort());
    report.settingsMatch =
      JSON.stringify(stored.refs) ===
      JSON.stringify(report.hashes.map((x) => 'duoyu-asset:' + x));
    assert.ok(report.imagesMatch);
    if (!observe) assert.ok(report.settingsMatch);
  });
  await writeFile(
    path.join(root, 'result.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(
    'PASS actual large backup file and isolated read-back',
    report.validBytes,
    report.previewMs,
    report.imagesMatch,
    report.settingsMatch,
  );
} finally {
  await unlink(file).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
}

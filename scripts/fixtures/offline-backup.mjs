import assert from 'node:assert/strict';
import { launchExtension } from './test-renderer.mjs';
import path from 'node:path';
import {
  mockEditableSession,
  prepareEditableDesktop,
} from './editable-desktop.mjs';

export function offlineBackup({ root, current, legacy, reuse = '' }) {
  const shot = async (page, name) => {
    await page.waitForTimeout(440);
    await page.screenshot({
      path: path.join(root, name + '.png'),
      animations: 'disabled',
    });
  };
  const button = (page, name) =>
    page.getByRole('button', { name, exact: true });
  async function profile(name, run) {
    const extension = legacy && name === 'source' ? legacy : current;
    const dataDir = name === 'source' || name === 'upgrade' ? reuse : '';
    const context = await launchExtension(dataDir, {
      headless: true,
      viewport: { width: 1440, height: 920 },
      colorScheme: 'light',
      extension,
      args: [...(process.env.TEST_NO_WEBGL ? ['--disable-webgl'] : [])],
    });
    const errors = [];
    context.on('weberror', (e) => errors.push(e.error().message));
    await context.route(/^https?:/, (route) => route.abort());
    let page;
    try {
      if (name === 'upgrade') await mockEditableSession(context, false);
      else await prepareEditableDesktop(context);
      page = await context.newPage();
      page.setDefaultTimeout(12000);
      await page.goto(
        'chrome-extension://' +
          new URL(context.serviceWorkers()[0].url()).host +
          '/newtab.html',
      );
      await button(page, '展开 常用工具').waitFor();
      await run(page);
      assert.deepEqual(errors, []);
    } catch (error) {
      await page
        ?.screenshot({
          path: path.join(root, name + '-failure.png'),
          timeout: 4000,
        })
        .catch(() => {});
      throw error;
    } finally {
      await context.close();
    }
  }
  async function settings(page) {
    await page.locator('.account-entry').click();
    await button(page, '备份与恢复')
      .or(page.getByRole('radio', { name: '备份与恢复' }))
      .click();
    await button(page, '导出备份').waitFor();
  }
  return { shot, button, profile, settings };
}

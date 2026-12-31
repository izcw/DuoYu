// Keep launch flags in disposable Playwright profiles, outside the release.
import { chromium } from '@playwright/test';
import path from 'node:path';

const modes = {
  default: [],
  fallback: ['--disable-webgl'],
  software: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
};

export async function launchExtension(
  profile,
  {
    extension,
    channel = process.env.TEST_BROWSER_CHANNEL || 'msedge',
    args = [],
    ...options
  },
) {
  const mode = process.env.TEST_RENDERER || 'default';
  if (!Object.hasOwn(modes, mode)) throw Error('Unknown TEST_RENDERER');
  const root = path.resolve(extension);
  const flags =
    channel === 'chrome'
      ? ['--enable-unsafe-extension-debugging']
      : ['--load-extension=' + root, '--disable-extensions-except=' + root];
  const context = await chromium.launchPersistentContext(profile, {
    ...options,
    channel,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [...new Set([...flags, ...args, ...modes[mode]])],
  });
  if (channel !== 'chrome') return context;

  // Installed Chrome no longer accepts --load-extension. Load via the
  // debugging pipe and wait for this particular worker before seeding data.
  try {
    const session = await context.browser().newBrowserCDPSession();
    try {
      const version = await session.send('Browser.getVersion');
      if (
        !version.product.startsWith('Chrome/') ||
        version.userAgent.includes('Edg/')
      )
        throw Error('Expected the installed Chrome browser');
      const { id } = await session.send('Extensions.loadUnpacked', {
        path: root,
      });
      if (!id) throw Error('The unpacked Chrome extension was not loaded');
      const matches = (worker) => new URL(worker.url()).host === id;
      if (!context.serviceWorkers().some(matches))
        await context.waitForEvent('serviceworker', { predicate: matches });
      console.log('Browser', version.product);
    } finally {
      await session.detach();
    }
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

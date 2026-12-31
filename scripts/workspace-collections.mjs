import { createServer } from 'node:http';
import { prepareEditableDesktop } from './fixtures/editable-desktop.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { launchExtension } from './fixtures/test-renderer.mjs';
await mkdir('work', { recursive: true });
const ext = path.resolve('.output/chrome-mv3');
const context = await launchExtension(
  await mkdtemp(path.resolve('work/collections-')),
  {
    headless: true,
    viewport: { width: 1440, height: 900 },
    extension: ext,
    args: ['--enable-unsafe-swiftshader'],
  },
);
const fixtureServer = createServer((req, res) => {
  const name = /^\/workspace-fixture\/([A-Za-z0-9]+)$/.exec(req.url)?.[1];
  res.writeHead(name ? 200 : 404, {
    'Content-Type': 'text/html; charset=utf-8',
  });
  res.end(name ? '<title>' + name + '</title><p>Fixture</p>' : '');
});
await new Promise((resolve, reject) =>
  fixtureServer.once('error', reject).listen(0, '127.0.0.1', resolve),
);
const fixtures =
  'http://127.0.0.1:' + fixtureServer.address().port + '/workspace-fixture';
try {
  await prepareEditableDesktop(context);
  await context.route('https://api.bimg.cc/**', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#33495d"/><stop offset="1" stop-color="#796461"/></linearGradient></defs><path fill="url(#a)" d="M0 0h1920v1080H0z"/></svg>',
    }),
  );
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.landingChecks = [];
    let origin, released;
    document.addEventListener(
      'dragstart',
      (e) => {
        const source = e.target.closest(
          '.workspace-saved-tab, .workspace-open-tab, .workspace-browser-group, .workspace-collection',
        );
        if (source) {
          const r = source.getBoundingClientRect();
          origin = { x: e.clientX - r.left, y: e.clientY - r.top };
        }
      },
      true,
    );
    document.addEventListener(
      'drop',
      (e) => {
        released = { x: e.clientX, y: e.clientY };
      },
      true,
    );
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (
        this.classList.contains('drag-landing-preview') &&
        origin &&
        released
      ) {
        const r = this.getBoundingClientRect();
        window.landingChecks.push({
          x: Math.abs(r.left - (released.x - origin.x)),
          y: Math.abs(r.top - (released.y - origin.y)),
        });
      }
      return animate.apply(this, args);
    };
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('chrome://newtab');
  await page.locator('.clock-time').waitFor();
  const owner = await page.evaluate(() => chrome.tabs.getCurrent());
  const tabs = [];
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    const fixture = await context.newPage();
    const url = `${fixtures}/${name}`;
    await fixture.goto(url);
    tabs.push(
      await page.evaluate(
        async (url) => (await chrome.tabs.query({ url }))[0],
        url,
      ),
    );
  }
  await page.bringToFront();
  await page
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  const board = page.locator('.workspace-board');
  const namedGroup = (name) =>
    board.locator('.workspace-collection').filter({
      has: page.locator('.workspace-collection-name').filter({ hasText: name }),
    });
  async function groupAction(name, action) {
    const group = namedGroup(name);
    await group
      .getByRole('button', { name: '更多集合操作', exact: true })
      .click();
    await group.getByRole('button', { name: action, exact: true }).click();
  }
  await expect(board).toBeVisible();
  await expect(
    board.getByRole('complementary', { name: '浏览器打开的标签页' }),
  ).toBeVisible();
  await expect(board.locator('.workspace-save-controls')).toHaveCount(0);
  const alphaTab = board.locator(`[data-browser-tab-id="${tabs[0].id}"]`);
  await expect(alphaTab.locator('strong')).toHaveText('Alpha');
  await expect
    .poll(() =>
      alphaTab
        .locator('.workspace-favicon img')
        .evaluateAll(
          (images) =>
            images.length === 1 &&
            images[0].complete &&
            images[0].naturalWidth > 0,
        ),
    )
    .toBe(true);
  const alphaPage = context.pages().find((p) => p.url().endsWith('/Alpha'));
  await alphaPage.evaluate(() => {
    document.title = 'Updated title';
  });
  await expect(alphaTab.locator('strong')).toHaveText('Updated title');
  await alphaPage.evaluate(() => {
    document.title = 'Alpha';
  });
  await expect(alphaTab.locator('strong')).toHaveText('Alpha');
  for (const name of ['集合01', '集合02']) {
    await board.getByRole('button', { name: '新建集合', exact: true }).click();
    await expect(
      board.getByRole('button', { name: `${name}`, exact: true }),
    ).toBeVisible();
  }
  await expect(
    board.getByRole('textbox', { name: '集合名称', exact: true }),
  ).toHaveCount(0);
  for (const name of ['集合01', '集合02']) {
    await groupAction(name, '删除集合');
    await board.getByRole('button', { name: '确认删除', exact: true }).click();
    await expect(
      board.getByRole('button', { name: `${name}`, exact: true }),
    ).toHaveCount(0);
  }
  const create = async (name) => {
    await board.getByRole('button', { name: '新建集合', exact: true }).click();
    const fresh = namedGroup('集合01');
    await expect(fresh).toBeVisible();
    const group = board.locator(
      `[data-collection-id="${await fresh.getAttribute('data-collection-id')}"]`,
    );
    await expect(group.locator('.workspace-collection-name')).toContainText(
      '集合01',
    );
    await groupAction('集合01', '重命名');
    await group
      .getByRole('textbox', { name: '重命名集合', exact: true })
      .fill(name);
    await group.getByRole('textbox', { name: '重命名集合' }).press('Enter');
    await expect(group.locator('.workspace-collection-name')).toContainText(
      name,
    );
  };
  await create('项目资料');
  const first = page.locator('.workspace-collection').filter({
    has: page.getByRole('button', { name: '项目资料', exact: true }),
  });
  await expect(first).toBeVisible();
  async function waitForCardLayout() {
    // A move renders an optimistic layout and then a persisted one. There
    // can be a frame with no running animation between the two. Starting
    // Playwright dragTo then can retry pointerdown at a stale position.
    await expect
      .poll(() =>
        board.evaluate(async (el) => {
          const frame = () =>
            new Promise((resolve) => requestAnimationFrame(resolve));
          const positions = () =>
            [...el.querySelectorAll('[data-saved-id]')]
              .map((node) => {
                const r = node.getBoundingClientRect();
                return [
                  node.dataset.savedId,
                  r.left,
                  r.top,
                  r.width,
                  r.height,
                ].join(':');
              })
              .join('|');
          const before = positions();
          await frame();
          await frame();
          return (
            before === positions() &&
            el
              .getAnimations({ subtree: true })
              .every((a) => !a.pending && a.playState !== 'running')
          );
        }),
      )
      .toBe(true);
  }
  // Clearing search animates the card list. A pointer above the previous
  // position leaves the checkbox behind the link even when it is in view.
  async function hoverSavedCard(title) {
    await waitForCardLayout();
    const card = first
      .locator('.workspace-saved-tab')
      .filter({ hasText: title });
    await expect
      .poll(async () => {
        await card.hover();
        return card.evaluate(async (el) => {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const checkbox = el.querySelector('input[type="checkbox"]');
          if (!checkbox || !el.matches(':hover')) return false;
          const bounds = checkbox.getBoundingClientRect();
          return (
            document.elementFromPoint(
              bounds.left + bounds.width / 2,
              bounds.top + bounds.height / 2,
            ) === checkbox
          );
        });
      })
      .toBe(true);
  }
  const firstId = await first.getAttribute('data-collection-id');
  await alphaTab.dragTo(first);
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => window.landingChecks.length))
    .toBeGreaterThan(0);
  const landingCheck = await page.evaluate(() => window.landingChecks.at(-1));
  assert.ok(
    landingCheck.x < 2 && landingCheck.y < 2,
    `Drop must start at pointer grab offset: ${JSON.stringify(landingCheck)}`,
  );
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);

  await page.locator(`[data-browser-tab-id="${tabs[1].id}"]`).dragTo(first);
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(2);
  await expect(alphaTab).toHaveCount(0);
  const duplicate = await page.evaluate(
    (url) => chrome.tabs.create({ url, active: false }),
    tabs[0].url,
  );
  const duplicateRow = board.locator(`[data-browser-tab-id="${duplicate.id}"]`);
  await duplicateRow.dragTo(first);
  await expect(duplicateRow).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(2);
  await create('稍后阅读');
  const second = page.locator('.workspace-collection').filter({
    has: page.getByRole('button', { name: '稍后阅读', exact: true }),
  });
  const secondId = await second.getAttribute('data-collection-id');
  const alphaCard = first
    .locator('.workspace-saved-tab')
    .filter({ hasText: 'Alpha' });
  // 首次点击应在后台打开；圆点出现后再点击，应激活同一标签。
  const alphaDot = alphaCard.getByRole('img', { name: '此链接已打开' });
  const findAlphaTabs = () =>
    page.evaluate((url) => chrome.tabs.query({ url }), tabs[0].url);
  await expect(alphaDot).toHaveCount(0);
  await alphaCard.click();
  await expect(alphaDot).toBeVisible();
  const [localAlpha] = await findAlphaTabs();
  assert.equal(localAlpha.active, false);
  const otherWindow = await page.evaluate(
    (url) => chrome.windows.create({ url, focused: false }),
    tabs[0].url,
  );
  await alphaCard.click();
  await expect
    .poll(
      async () =>
        (await findAlphaTabs()).find((tab) => tab.id === localAlpha.id)?.active,
    )
    .toBe(true);
  assert.equal((await findAlphaTabs()).length, 2);

  // 两个窗口都有同一网址时优先当前窗口；只剩另一个窗口时，卡片也能将其置前。
  await page.evaluate(
    async ({ owner, localAlpha, otherWindow }) => {
      await chrome.tabs.remove(localAlpha.id);
      await chrome.tabs.create({
        windowId: otherWindow.id,
        url: 'about:blank',
        active: true,
      });
      await chrome.tabs.update(owner.id, { active: true });
      await chrome.windows.update(owner.windowId, { focused: true });
    },
    { owner, localAlpha, otherWindow },
  );
  await alphaCard.click();
  await expect
    .poll(async () =>
      (await findAlphaTabs()).map((tab) => [tab.windowId, tab.active]),
    )
    .toEqual([[otherWindow.id, true]]);
  await expect
    .poll(() =>
      page.evaluate(async () => (await chrome.windows.getLastFocused()).id),
    )
    .toBe(otherWindow.id);
  await page.evaluate((id) => chrome.windows.remove(id), otherWindow.id);
  await page.bringToFront();
  await expect(alphaDot).toHaveCount(0);
  await alphaCard.click({ button: 'right' });
  await expect(
    alphaCard.getByRole('button', { name: '修改', exact: true }),
  ).toBeVisible();
  await expect(alphaCard.getByRole('combobox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await alphaCard.dragTo(second.locator('.workspace-collection-heading'));
  await expect(second.locator('.workspace-saved-tab')).toHaveCount(1);
  await waitForCardLayout();
  await second
    .locator('.workspace-saved-tab')
    .dragTo(first.locator('.workspace-saved-tab').first());
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab strong')).toHaveText([
    'Alpha',
    'Beta',
  ]);
  await waitForCardLayout();
  await first
    .locator('.workspace-saved-tab')
    .nth(1)
    .dragTo(first.locator('.workspace-saved-tab').first());
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab strong')).toHaveText([
    'Beta',
    'Alpha',
  ]);
  await second
    .getByRole('button', { name: '拖动集合 稍后阅读', exact: true })
    .dragTo(first.locator('.workspace-collection-heading'), {
      targetPosition: { x: 12, y: 4 },
    });
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(page.locator('.workspace-collection').first()).toHaveAttribute(
    'data-collection-id',
    secondId,
  );
  await groupAction('稍后阅读', '重命名');
  await board
    .getByRole('textbox', { name: '重命名集合', exact: true })
    .fill('灵感收藏');
  await board
    .getByRole('textbox', { name: '重命名集合', exact: true })
    .press('Enter');
  await expect(
    board.getByRole('button', { name: '灵感收藏', exact: true }),
  ).toBeVisible();
  await board.getByRole('searchbox', { name: '搜索工作区' }).fill('Alpha');
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(1);
  await expect(board.locator('.workspace-open-tab')).toHaveCount(0);
  await board.getByRole('button', { name: '清空工作区搜索' }).click();
  await hoverSavedCard('Alpha');
  await first.getByRole('button', { name: '更多 Alpha', exact: true }).click();
  await first
    .getByRole('button', { name: '移除收藏 Alpha', exact: true })
    .click();
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(1);
  await board.getByRole('button', { name: '撤销删除', exact: true }).click();
  await expect(first.locator('.workspace-saved-tab strong')).toHaveText([
    'Beta',
    'Alpha',
  ]);
  await groupAction('灵感收藏', '删除集合');
  await board.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(board.locator('.workspace-collection')).toHaveCount(1);
  await board.getByRole('button', { name: '撤销删除', exact: true }).click();
  await expect(board.locator('.workspace-collection')).toHaveCount(2);
  await board.locator(`[data-browser-tab-id="${tabs[2].id}"]`).dragTo(first);
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(3);
  await page.evaluate(() => {
    window.copiedLinks = '';
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async (text) => {
        window.copiedLinks = text;
      },
    });
  });
  await hoverSavedCard('Alpha');
  await first.getByRole('checkbox', { name: '选择标签页 Alpha' }).check();
  await hoverSavedCard('Beta');
  await first.getByRole('checkbox', { name: '选择标签页 Beta' }).check();
  await expect(board.locator('.workspace-selection')).toContainText(
    '选择 2 项',
  );
  await board
    .getByRole('button', { name: '复制所选链接', exact: true })
    .click();
  assert.equal(
    (await page.evaluate(() => window.copiedLinks)).split('\n').length,
    2,
  );
  await board.getByRole('searchbox', { name: '搜索工作区' }).fill('Alpha');
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(1);
  await board
    .getByRole('button', { name: '复制所选链接', exact: true })
    .click();
  await page.screenshot({
    path:
      'work/visual-parity/dialogs-' +
      (process.env.TEST_RENDERER || 'default') +
      '/selection.png',
    animations: 'disabled',
  });
  assert.equal(
    await page.evaluate(() => window.copiedLinks),
    fixtures + '/Alpha',
    'Only copy visible selected cards',
  );
  await expect(board.locator('.workspace-selection')).toContainText(
    '选择 1 项',
  );
  await board.getByRole('button', { name: '清空工作区搜索' }).click();
  await expect(board.locator('.workspace-selection')).toContainText(
    '选择 1 项',
  );
  await hoverSavedCard('Beta');
  await first.getByRole('checkbox', { name: '选择标签页 Beta' }).check();
  await expect(board.locator('.workspace-selection')).toContainText(
    '选择 2 项',
  );
  await board.getByRole('button', { name: '标记所选', exact: true }).click();
  await expect(
    first.getByRole('button', { name: '标记收藏 Alpha', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    first.getByRole('button', { name: '标记收藏 Beta', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await board.getByRole('button', { name: '取消选择', exact: true }).click();
  await expect(board.locator('.workspace-selection')).toHaveCount(0);
  await hoverSavedCard('Alpha');
  await first
    .getByRole('button', { name: '复制链接 Alpha', exact: true })
    .click();
  assert.equal(
    await page.evaluate(() => window.copiedLinks),
    fixtures + '/Alpha',
  );
  await hoverSavedCard('Alpha');
  await first.getByRole('button', { name: '更多 Alpha', exact: true }).click();
  await first.getByRole('button', { name: '修改', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '修改标签页' });
  await editor.getByLabel('网址', { exact: true }).fill('javascript:alert(1)');
  await expect(editor.locator('button[data-glass-host]')).toHaveCount(2);
  await editor.screenshot({
    path:
      'work/visual-parity/dialogs-' +
      (process.env.TEST_RENDERER || 'default') +
      '/tab.png',
    animations: 'disabled',
  });
  await editor.getByRole('button', { name: '保存修改' }).click();
  await expect(editor.getByRole('alert')).toContainText('http');
  await editor.screenshot({
    path:
      'work/visual-parity/dialogs-' +
      (process.env.TEST_RENDERER || 'default') +
      '/invalid-url.png',
    animations: 'disabled',
  });
  await editor.getByLabel('名称', { exact: true }).fill('Alpha edited');
  await editor
    .getByLabel('网址', { exact: true })
    .fill('https://example.com/edited');
  await editor.getByRole('button', { name: '保存修改' }).click();
  await expect(
    first.getByRole('button', { name: '更多 Alpha edited', exact: true }),
  ).toBeVisible();
  await hoverSavedCard('Alpha edited');
  await first
    .getByRole('button', { name: '更多 Alpha edited', exact: true })
    .click();
  await first.getByRole('button', { name: '修改', exact: true }).click();
  await editor.getByLabel('名称', { exact: true }).fill('Alpha');
  await editor.getByLabel('网址', { exact: true }).fill(fixtures + '/Alpha');
  await editor.getByRole('button', { name: '保存修改' }).click();
  await expect(editor).toHaveCount(0);

  await board.getByRole('button', { name: '列表', exact: true }).click();
  await expect(board).toHaveClass(/is-list-view/);
  await board.getByRole('button', { name: '收起全部', exact: true }).click();
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(0);
  await board.getByRole('button', { name: '展开全部', exact: true }).click();
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(3);
  await board.getByRole('button', { name: '网格', exact: true }).click();
  await expect(board).not.toHaveClass(/is-list-view/);
  await expect(
    board.getByText('保存一组标签，随时继续', { exact: true }),
  ).toHaveCount(0);
  await expect(board.locator('.workspace-tabs-footer')).toHaveCount(0);
  await page.screenshot({ path: 'work/workspace-collections-desktop.png' });
  await expect(
    page.locator(`[data-browser-tab-id="${tabs[1].id}"]`),
  ).toHaveCount(0);
  await expect(first.locator('.workspace-saved-tab')).toHaveCount(3);
  const before = (await page.evaluate(() => chrome.tabs.query({}))).length;
  await board
    .getByRole('button', {
      name: '打开集合 项目资料 的全部标签页',
      exact: true,
    })
    .click();
  await expect
    .poll(async () => (await page.evaluate(() => chrome.tabs.query({}))).length)
    .toBe(before + 3);
  for (const index of [0, 2]) {
    [tabs[index]] = await page.evaluate(
      async (url) =>
        (await chrome.tabs.query({})).filter(
          (tab) => (tab.pendingUrl || tab.url) === url,
        ),
      tabs[index].url,
    );
  }
  await page.reload();
  await page.locator('.clock-time').waitFor();
  await page
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  await expect(first.locator('.workspace-saved-tab strong')).toHaveText([
    'Beta',
    'Alpha',
    'Gamma',
  ]);
  await expect(page.locator('.workspace-collection').first()).toHaveAttribute(
    'data-collection-id',
    secondId,
  );
  await expect(
    first.getByRole('button', { name: '标记收藏 Alpha', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  // A second new-tab page must see the same persisted collections and live edits.
  const peer = await context.newPage();
  await peer.goto(page.url());
  await peer.locator('.clock-time').waitFor();
  await peer
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  await expect(peer.locator('.workspace-saved-tab')).toHaveCount(3);
  await create('跨页同步');
  await expect(
    peer.getByRole('button', { name: '跨页同步', exact: true }),
  ).toBeVisible();
  await peer.close();
  // External browser events update the visible list without reopening the workspace.
  const otherPage = await context.newPage();
  await otherPage.goto(fixtures + '/OtherWindow');
  const remote = await page.evaluate(async (fixtures) => {
    const [tab] = await chrome.tabs.query({
      url: fixtures + '/OtherWindow',
    });
    return chrome.windows.create({ tabId: tab.id, focused: false });
  }, fixtures);
  await page.bringToFront();
  const scope = board.locator('.workspace-tab-scope');
  await expect(scope.locator('button')).toHaveCount(2);
  await scope.getByRole('button', { name: '窗口 2', exact: true }).click();
  await expect(board.locator('.workspace-open-tab strong')).toHaveText([
    'OtherWindow',
  ]);
  const third = await page.evaluate(() =>
    chrome.windows.create({ url: 'about:blank', focused: false }),
  );
  await expect(scope.locator('button')).toHaveCount(3);
  await scope.getByRole('button', { name: '窗口 3', exact: true }).click();
  await page.evaluate((id) => chrome.windows.remove(id), third.id);
  await expect(scope.locator('button')).toHaveCount(2);
  await expect(
    scope.getByRole('button', { name: '窗口 1（当前）' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await scope.getByRole('button', { name: '窗口 2', exact: true }).click();
  await page.evaluate((id) => chrome.windows.remove(id), remote.id);
  await expect(scope.locator('button')).toHaveCount(1);
  const nativeGroup = await page.evaluate(
    async (ids) => {
      const id = await chrome.tabs.group({ tabIds: ids });
      await chrome.tabGroups.update(id, { title: '项目调研', color: 'blue' });
      return id;
    },
    [tabs[0].id, tabs[2].id],
  );
  const grouped = board.locator(`[data-group-id="${nativeGroup}"]`);
  await expect(grouped.locator('.workspace-open-tab')).toHaveCount(2);
  const beforeMemberOrder = await page.evaluate(
    async (id) =>
      (await chrome.tabs.query({ groupId: id }))
        .sort((a, b) => a.index - b.index)
        .map((tab) => tab.id),
    nativeGroup,
  );
  const memberSource = grouped.locator(
    `[data-browser-tab-id="${beforeMemberOrder[0]}"]`,
  );
  const memberTarget = grouped.locator(
    `[data-browser-tab-id="${beforeMemberOrder[1]}"]`,
  );
  const memberBounds = await memberSource.boundingBox();
  await page.mouse.move(
    memberBounds.x + 60,
    memberBounds.y + memberBounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    memberBounds.x + 75,
    memberBounds.y + memberBounds.height / 2,
    { steps: 5 },
  );
  await expect(memberSource).toHaveClass(/is-drag-source/);
  await expect(grouped).not.toHaveClass(/is-drag-source/);
  await page.waitForTimeout(220);
  const memberTargetBounds = await memberTarget.boundingBox();
  await page.mouse.move(
    memberTargetBounds.x + 60,
    memberTargetBounds.y + memberTargetBounds.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(board.locator('.drag-landing-preview')).toHaveCount(0);

  await expect
    .poll(() =>
      page.evaluate(
        async (id) =>
          (await chrome.tabs.query({ groupId: id }))
            .sort((a, b) => a.index - b.index)
            .map((tab) => tab.id),
        nativeGroup,
      ),
    )
    .toEqual([...beforeMemberOrder].reverse());
  const sortingPage = await context.newPage();
  await sortingPage.goto(fixtures + '/SortGroup');
  const sortingGroup = await page.evaluate(async (fixtures) => {
    const [tab] = await chrome.tabs.query({
      url: fixtures + '/SortGroup',
    });
    const id = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(id, { title: '排序测试', color: 'red' });
    return id;
  }, fixtures);
  await page.bringToFront();
  const sortingSection = board.locator(`[data-group-id="${sortingGroup}"]`);
  await sortingSection
    .getByRole('button', { name: '拖动群组 排序测试' })
    .dragTo(grouped, { targetPosition: { x: 40, y: 5 } });
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        async ([a, b]) => {
          const first = await chrome.tabs.query({ groupId: a });
          const second = await chrome.tabs.query({ groupId: b });
          return (
            Math.max(...first.map((t) => t.index)) <
            Math.min(...second.map((t) => t.index))
          );
        },
        [sortingGroup, nativeGroup],
      ),
    )
    .toBe(true);
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await page.waitForTimeout(250);
  const targetHeight = (await grouped.boundingBox()).height;
  await sortingSection
    .getByRole('button', { name: '拖动群组 排序测试' })
    .dragTo(grouped, { targetPosition: { x: 40, y: targetHeight - 4 } });
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        async ([a, b]) => {
          const first = await chrome.tabs.query({ groupId: a });
          const second = await chrome.tabs.query({ groupId: b });
          return (
            Math.min(...first.map((t) => t.index)) >
            Math.max(...second.map((t) => t.index))
          );
        },
        [sortingGroup, nativeGroup],
      ),
    )
    .toBe(true);
  const loosePages = [];
  for (const name of ['LooseA', 'LooseB']) {
    const fixture = await context.newPage();
    await fixture.goto(`${fixtures}/${name}`);
    loosePages.push(fixture);
  }
  await page.bringToFront();
  const looseTabs = await page.evaluate(async () => {
    const all = await chrome.tabs.query({});
    return ['LooseA', 'LooseB'].map((name) =>
      all.find((t) => t.url?.endsWith('/' + name)),
    );
  });
  const looseRow = board.locator(`[data-browser-tab-id="${looseTabs[0].id}"]`);
  await expect(looseRow).toBeVisible();
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await page.waitForTimeout(250);
  async function dropAfterLoose(row) {
    const handle = sortingSection.getByRole('button', {
      name: '拖动群组 排序测试',
    });
    await handle.scrollIntoViewIfNeeded();
    const start = await handle.boundingBox();
    const x = start.x + start.width / 2,
      y = start.y + start.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 7, y);
    await expect(sortingSection).toHaveAttribute('data-drag-folded', '');
    await row.scrollIntoViewIfNeeded();
    const end = await row.boundingBox();
    await page.mouse.move(end.x + 40, end.y + end.height - 4);
    await page.mouse.up();
  }
  await dropAfterLoose(looseRow);
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        async ([groupId, a, b]) => {
          const group = await chrome.tabs.query({ groupId });
          const left = await chrome.tabs.get(a),
            right = await chrome.tabs.get(b);
          return (
            left.index < group[0].index && group.at(-1).index < right.index
          );
        },
        [sortingGroup, looseTabs[0].id, looseTabs[1].id],
      ),
    )
    .toBe(true);
  const visualOrder = await board
    .locator('.workspace-open-tab')
    .evaluateAll((els) => els.map((el) => Number(el.dataset.browserTabId)));
  assert.ok(
    visualOrder.indexOf(looseTabs[0].id) < visualOrder.indexOf(looseTabs[1].id),
  );
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await page.waitForTimeout(250);
  const lastLooseRow = board.locator(
    `[data-browser-tab-id="${looseTabs[1].id}"]`,
  );
  await dropAfterLoose(lastLooseRow);
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        async ([groupId, id]) => {
          const group = await chrome.tabs.query({ groupId });
          return group[0].index > (await chrome.tabs.get(id)).index;
        },
        [sortingGroup, looseTabs[1].id],
      ),
    )
    .toBe(true);
  for (const fixture of loosePages) await fixture.close();
  await sortingPage.close();
  await expect(sortingSection).toHaveCount(0);

  await expect(grouped).toHaveAttribute('data-group-color', 'blue');
  await expect(grouped.locator('.workspace-window-label')).toContainText(
    '项目调研',
  );
  await expect(grouped.locator('.workspace-open-tab')).toHaveCount(2);
  await grouped
    .getByRole('button', { name: '折叠群组 项目调研', exact: true })
    .click();
  await expect(grouped.locator('.workspace-open-tab')).toHaveCount(0);
  assert.equal(
    (await page.evaluate((id) => chrome.tabGroups.get(id), nativeGroup))
      .collapsed,
    true,
  );
  await page.evaluate(
    (id) => chrome.tabGroups.update(id, { collapsed: false }),
    nativeGroup,
  );
  await expect(grouped.locator('.workspace-open-tab')).toHaveCount(2);
  await page.evaluate(
    (id) => chrome.tabGroups.update(id, { collapsed: true }),
    nativeGroup,
  );
  await expect(grouped.locator('.workspace-open-tab')).toHaveCount(0);
  await grouped
    .getByRole('button', { name: '保存群组 项目调研 为集合', exact: true })
    .click();
  const savedNativeGroup = board.locator('.workspace-collection').filter({
    has: page.getByRole('button', { name: '项目调研', exact: true }),
  });
  await expect(
    savedNativeGroup.locator('.workspace-saved-tab strong'),
  ).toHaveText(['Gamma', 'Alpha']);
  await expect(grouped).toHaveCount(0);
  const originalIds = [tabs[0].id, tabs[2].id];
  assert.equal(
    await page.evaluate(
      async (ids) =>
        (await chrome.tabs.query({})).some((tab) => ids.includes(tab.id)),
      originalIds,
    ),
    false,
  );
  await savedNativeGroup
    .getByRole('button', { name: '打开集合 项目调研 的全部标签页' })
    .click();
  const reopened = board.locator(
    '.workspace-browser-group[aria-label="项目调研"]',
  );
  await expect(reopened.locator('.workspace-open-tab')).toHaveCount(2);
  const restoredId = Number(await reopened.getAttribute('data-group-id'));
  const restored = board.locator(`[data-group-id="${restoredId}"]`);
  await expect(restored).toHaveAttribute('data-group-color', 'blue');
  [tabs[2], tabs[0]] = await page.evaluate(
    (id) => chrome.tabs.query({ groupId: id }),
    restoredId,
  );
  await groupAction('项目调研', '删除集合');
  await board.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(savedNativeGroup).toHaveCount(0);
  await page.evaluate(
    (id) => chrome.tabGroups.update(id, { title: '参考资料', color: 'green' }),
    restoredId,
  );
  await expect(restored).toHaveAttribute('data-group-color', 'green');
  await expect(restored.locator('.workspace-window-label')).toContainText(
    '参考资料',
  );
  await page.evaluate(
    (ids) => chrome.tabs.ungroup(ids),
    [tabs[0].id, tabs[2].id],
  );
  await expect(restored).toHaveCount(0);
  const checkAlpha = board.getByRole('checkbox', {
    name: '选择打开的标签页 Alpha',
    exact: true,
  });
  const checkGamma = board.getByRole('checkbox', {
    name: '选择打开的标签页 Gamma',
    exact: true,
  });
  await board.locator(`[data-browser-tab-id="${tabs[0].id}"]`).hover();
  await checkAlpha.check();
  await board.locator(`[data-browser-tab-id="${tabs[2].id}"]`).hover();
  await checkGamma.check();
  const batch = board.getByLabel('所选浏览器标签页操作');
  await expect(batch).toContainText('已选择 2 项');
  await batch.getByRole('button', { name: '新建群组', exact: true }).click();
  await expect(batch).toHaveCount(0);
  await expect(
    board.locator('.workspace-window-label').filter({ hasText: '群组01' }),
  ).toBeVisible();
  const actualGrouped = await page.evaluate(
    (ids) => Promise.all(ids.map((id) => chrome.tabs.get(id))),
    [tabs[0].id, tabs[2].id],
  );
  assert.equal(actualGrouped[0].groupId, actualGrouped[1].groupId);
  assert.notEqual(actualGrouped[0].groupId, -1);
  // Native grouping has completed before the exit animation necessarily does.
  // Wait for the old ungrouped cards to leave before addressing each unique tab.
  await expect(
    board.locator(`[data-browser-tab-id="${tabs[0].id}"]`),
  ).toHaveCount(1);
  await expect(
    board.locator(`[data-browser-tab-id="${tabs[2].id}"]`),
  ).toHaveCount(1);
  await board.locator(`[data-browser-tab-id="${tabs[0].id}"]`).hover();
  await checkAlpha.check();
  await board.locator(`[data-browser-tab-id="${tabs[2].id}"]`).hover();
  await checkGamma.check();
  await batch.getByRole('button', { name: '取消群组', exact: true }).click();
  await expect(
    board.locator('.workspace-window-label').filter({ hasText: '群组01' }),
  ).toHaveCount(0);
  const closing = [];
  for (const name of ['CloseOne', 'CloseTwo']) {
    const fixture = await context.newPage();
    await fixture.goto(`${fixtures}/${name}`);
    closing.push(fixture);
  }
  await page.bringToFront();
  await board
    .locator('.workspace-open-tab')
    .filter({ hasText: 'CloseOne' })
    .hover();
  await board
    .getByRole('checkbox', { name: '选择打开的标签页 CloseOne', exact: true })
    .check();
  await board
    .locator('.workspace-open-tab')
    .filter({ hasText: 'CloseTwo' })
    .hover();
  await board
    .getByRole('checkbox', { name: '选择打开的标签页 CloseTwo', exact: true })
    .check();
  await batch.getByRole('button', { name: '删除所选', exact: true }).click();
  await expect.poll(() => closing.every((p) => p.isClosed())).toBe(true);
  await expect(batch).toHaveCount(0);
  await expect(checkAlpha).toBeVisible();
  await page
    .locator(`[data-browser-tab-id="${tabs[0].id}"] .workspace-link`)
    .click();
  assert.equal(
    (await page.evaluate((id) => chrome.tabs.get(id), tabs[0].id)).active,
    true,
  );
  await page.evaluate(
    (id) => chrome.tabs.update(id, { active: true }),
    owner.id,
  );
  await board.getByRole('button', { name: '新建空间', exact: true }).click();
  const spaceEditor = page.getByRole('dialog');
  await spaceEditor
    .getByRole('textbox', { name: '空间名称', exact: true })
    .fill('工作项目');
  await spaceEditor.getByRole('button', { name: '添加', exact: true }).click();
  await expect(board.locator('h1')).toHaveText('工作项目');
  await expect(board.locator('.workspace-collection')).toHaveCount(0);
  await create('项目会话');
  await board
    .locator(`[data-browser-tab-id="${tabs[0].id}"]`)
    .dragTo(board.locator('.workspace-collection').first());
  await expect(page.locator('.drag-landing-preview')).toHaveCount(0);
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(1);
  await board
    .locator('.workspace-space')
    .filter({ hasText: '工作项目' })
    .click({ button: 'right' });
  await board
    .getByRole('menuitem', { name: '重命名空间', exact: true })
    .click();
  await spaceEditor
    .getByRole('textbox', { name: '空间名称', exact: true })
    .fill('开发空间');
  await spaceEditor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(board.locator('h1')).toHaveText('开发空间');
  await page.reload();
  await page.locator('.clock-time').waitFor();
  await page
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  await expect(board.locator('h1')).toHaveText('个人空间');
  await board.getByRole('button', { name: '开发空间', exact: true }).click();
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(1);
  await board
    .locator('.workspace-space')
    .filter({ hasText: '个人空间' })
    .click();
  await expect(
    board.getByRole('button', { name: '项目资料', exact: true }),
  ).toBeVisible();
  await expect(
    board.getByRole('button', { name: '项目会话', exact: true }),
  ).toHaveCount(0);
  await board
    .locator('.workspace-space')
    .filter({ hasText: '开发空间' })
    .click();
  await board
    .locator('.workspace-saved-tab')
    .filter({ hasText: 'Alpha' })
    .hover();
  await board
    .getByRole('button', { name: '标记收藏 Alpha', exact: true })
    .click();
  await expect(
    board.getByRole('button', { name: '标记收藏 Alpha', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await board.locator('.workspace-space').filter({ hasText: '标记' }).click();
  await expect(board.locator('h1')).toHaveText('标记');
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(3);
  await expect(board.locator('.workspace-collection-name')).toContainText([
    '开发空间 / 项目会话',
    '个人空间 / 项目资料',
  ]);
  await expect(
    board.getByRole('button', { name: '删除空间', exact: true }),
  ).toHaveCount(0);
  await expect(
    board.getByRole('button', { name: '新建集合', exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await page.locator('.clock-time').waitFor();
  await page
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  await expect(board.locator('h1')).toHaveText('个人空间');
  await board.getByRole('button', { name: '标记', exact: true }).click();
  await expect(board.locator('h1')).toHaveText('标记');
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(3);
  const markedProject = board
    .locator('.workspace-collection')
    .filter({ hasText: '开发空间 / 项目会话' });
  await markedProject.locator('.workspace-saved-tab').hover();
  await markedProject
    .getByRole('button', { name: '标记收藏 Alpha', exact: true })
    .click();
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(2);
  await board
    .locator('.workspace-space')
    .filter({ hasText: '开发空间' })
    .click();
  await expect(board.locator('.workspace-saved-tab')).toHaveCount(1);
  await expect(
    board.getByRole('button', { name: '标记收藏 Alpha', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await board
    .locator('.workspace-space')
    .filter({ hasText: '开发空间' })
    .click({ button: 'right' });
  await board.getByRole('menuitem', { name: '删除空间', exact: true }).click();
  await page
    .getByRole('dialog', { name: '删除空间', exact: true })
    .getByRole('button', { name: '确认删除空间', exact: true })
    .click();
  await expect(board.locator('h1')).toHaveText('个人空间');
  await expect(
    board.getByRole('button', { name: '项目会话', exact: true }),
  ).toBeVisible();
  await board
    .locator('.workspace-space')
    .filter({ hasText: '个人空间' })
    .click({ button: 'right' });
  await expect(
    board.getByRole('menuitem', { name: '删除空间', exact: true }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  const dockGrid = page.getByRole('navigation', {
    name: '快捷 Dock',
    exact: true,
  });
  const docks = dockGrid.locator('[data-dock-id]');
  await expect(docks).toHaveCount(4);
  for (const id of ['duoyu-home', 'duoyu-workspace', 'duoyu-memo']) {
    await expect(
      dockGrid.locator(`[data-dock-id="${id}"]`),
    ).not.toHaveAttribute('data-drag-handle');
  }
  await expect(dockGrid.locator('[data-dock-id="duoyu-canvas"]')).toHaveCount(
    0,
  );
  await page.keyboard.press('ArrowRight');
  await expect(board).toHaveCount(0);
  await expect(
    dockGrid.getByRole('button', { name: '便签', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ArrowLeft');
  await expect(board).toBeVisible();
  await page.reload();
  await page.locator('.clock-time').waitFor();
  await page
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  await expect
    .poll(() =>
      dockGrid
        .locator('[data-dock-id]')
        .evaluateAll((items) => items.map((item) => item.dataset.dockId)),
    )
    .toEqual([
      'duoyu-home',
      'duoyu-workspace',
      'duoyu-memo',
      'duoyu-translate',
    ]);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await expect(page.locator('.newtab')).toHaveCSS('visibility', 'hidden');
  await expect(page.locator('.workspace-overlay')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: 'work/workspace-collections-mobile.png' });
  const dock = dockGrid;
  await context.route('https://fanyi.baidu.com/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<title>Translation fixture</title>',
    }),
  );
  await page.evaluate(() => {
    window.createdDestinations = [];
    chrome.tabs.onCreated.addListener((tab) =>
      window.createdDestinations.push(tab.pendingUrl || tab.url),
    );
  });
  const translationPage = context.waitForEvent('page');
  await dock.getByRole('button', { name: '翻译', exact: true }).click();
  const translated = await translationPage;
  await expect
    .poll(() => page.evaluate(() => window.createdDestinations))
    .toContain('https://fanyi.baidu.com/');
  await translated.close();
  await page.bringToFront();
  await expect(
    dock.getByRole('button', { name: '便签', exact: true }),
  ).toBeVisible();
  await expect(
    dock.getByRole('button', { name: '画布', exact: true }),
  ).toHaveCount(0);
  await dock.getByRole('button', { name: '首页', exact: true }).click();
  await expect(page.locator('.workspace-overlay')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole('navigation', { name: '快捷 Dock', exact: true })
    .getByRole('button', { name: '标签工作区', exact: true })
    .click();
  await dock.getByRole('button', { name: '首页', exact: true }).click();
  await expect(page.locator('.library-board')).toBeVisible();
  await expect(board).toHaveCount(0);
  await expect(page.locator('.workspace-overlay')).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS real browser tabs, drag save/dedup, cross-collection move/order, collection reorder/rename/delete/undo, search, multi-selection, favorite persistence, copy, edit validation, open all, reload persistence, live cross-page updates, windows, activate, responsive layout',
  );
} finally {
  await context.close();
  await new Promise((resolve) => fixtureServer.close(resolve));
}

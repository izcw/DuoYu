import assert from 'node:assert/strict';
import { mountController } from './fixtures/react-mount.mjs';
async function scenario(mode) {
  let rows = [{ id: 'one', createdAt: 1 }],
    applied = 0,
    refreshes = 0;
  const scope = {
    liveQuery: () => ({ subscribe: () => ({ unsubscribe() {} }) }),
    database: {
      syncShadow: { toArray: async () => [] },
      syncConflicts: {
        orderBy: () => ({ reverse: () => ({ toArray: async () => rows }) }),
        toArray: async () => rows,
      },
      syncOutbox: { toArray: async () => [] },
    },
    groupPreviewMenus: (r) =>
      r.length
        ? [
            {
              id: mode === 'changed' && refreshes ? 'changed' : 'page:home',
              records: r,
              changes: [],
              menus: [],
              name: '首页',
            },
          ]
        : [],
    conflictChanges: () => [],
    prepareLocalPreview: () => ({
      entities: [],
      overflow: mode === 'overflow' && refreshes > 0,
    }),
    previewResolutionChanges: () => [],
    retryConflict: async () => {
      applied++;
    },
    previewVersion: () => [],
    previewConflictViews: () => [],
    refreshConflictPreview: async () => {
      refreshes++;
      if (mode === 'error') throw Error('连接失败');
      if (mode === 'resolved') rows = [];
    },
    discardConflicts: async () => {
      applied++;
      rows = [];
    },
  };
  const app = mountController(
    'src/features/sync/ConflictCenter.tsx',
    'apply,records,selected,busy,error,message,latestReady',
    { open: false, onOpenChange() {} },
    scope,
  );
  const api = app.current;
  api.records.value = rows;
  api.selected.value = 'page:home';
  await api.apply(mode === 'overflow' ? 'local' : 'cloud');
  assert.equal(api.busy.value, false);
  if (mode === 'ok') {
    assert.equal(applied, 1);
    assert.equal(api.error.value, '');
    assert.equal(api.latestReady.value, true);
  }
  if (mode === 'error') {
    assert.match(api.error.value, /连接失败/);
    assert.equal(applied, 0);
  }
  if (mode === 'changed') {
    assert.match(api.error.value, /分组已变化/);
    assert.equal(applied, 0);
  }
  if (mode === 'resolved') {
    assert.equal(applied, 0);
    assert.equal(api.records.value.length, 0);
    assert(api.message.value);
  }
  if (mode === 'overflow') {
    assert.equal(
      applied,
      0,
      'refresh made the local layout overflow; it must not be uploaded',
    );
    assert.match(api.error.value, /放不下|空间不足/);
  }
  app.unmount();
}
for (const mode of ['ok', 'error', 'changed', 'resolved', 'overflow'])
  await scenario(mode);
console.log(
  'PASS refresh then apply in one click, refresh error, regrouping feedback, already-resolved refresh',
);

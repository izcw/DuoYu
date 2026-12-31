import assert from 'node:assert/strict';
import { mountController } from './fixtures/react-mount.mjs';
let finishSave;
const cloudApp = mountController(
  'src/features/desktop/CloudCatalog.tsx',
  'apply,busy,applying,progress,error',
  { kind: 'wallpapers' },
  {
    rpc: async () => ({ items: [] }),
    requireAccount: () => true,
    useWallpaperSelection: () => ({ value: '' }),
    downloadWallpaper: async (_url, progress) => {
      progress({ loaded: 10, total: 10, complete: true });
      return new Blob(['image'], { type: 'image/png' });
    },
    importWallpaper: () =>
      new Promise((resolve) => {
        finishSave = resolve;
      }),
  },
);
await new Promise((resolve) => setImmediate(resolve));
const cloud = cloudApp.current;
const saving = cloud.apply({
  id: 'test',
  payload: { url: 'https://sync.duoyu.link/catalog-assets/' + 'a'.repeat(64) },
});
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(cloud.busy.value, true);
assert.equal(cloud.progress.value.complete, true);
finishSave();
await saving;
assert.equal(cloud.busy.value, false);
assert.equal(cloud.applying.value, undefined);
assert.equal(cloud.progress.value, undefined);
console.log(
  'PASS featured wallpaper saving clears its progress state after local persistence',
);
cloudApp.unmount();
let publish, resolveAsset;
const pendingAsset = new Promise((resolve) => {
  resolveAsset = resolve;
});
const liveUrls = new Set();
const previewApp = mountController(
  'src/features/wallpaper/MyWallpapers.tsx',
  'previews',
  {},
  {
    useWallpaperSelection: () => ({ value: 'daily' }),
    liveQuery: () => ({
      subscribe(fn) {
        publish = fn;
        return { unsubscribe() {} };
      },
    }),

    getAsset: (key) =>
      key === 'slow' ? pendingAsset : Promise.reject(new Error('unavailable')),
    URL: {
      createObjectURL() {
        liveUrls.add('blob:slow');
        return 'blob:slow';
      },
      revokeObjectURL(url) {
        liveUrls.delete(url);
      },
    },
  },
);
const previewState = previewApp.current;
const previewUpdate = publish({
  store: { selection: 'cloud:store', blob: 'missing' },
  upload: { selection: 'upload', blob: 'slow' },
});
await new Promise((resolve) => setTimeout(resolve, 0));
resolveAsset(new Blob(['preview']));
await previewUpdate;
assert.equal(previewState.previews.value.upload, 'blob:slow');
previewApp.unmount();
assert.equal(liveUrls.size, 0);
console.log(
  'PASS one preview failure preserves its sibling and all object URLs are released',
);

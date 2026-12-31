import assert from 'node:assert/strict';
import { mountController } from './fixtures/react-mount.mjs';
const requests = [];
const rpc = (path) =>
  new Promise((resolve, reject) => requests.push({ path, resolve, reject }));
const app = mountController(
  'src/features/desktop/CloudCatalog.tsx',
  'load,apply,rows,busy,error,message,chosen',
  { kind: 'widgets' },
  {
    requireAccount: () => true,
    useWallpaperSelection: () => ({ value: 'daily' }),
    rpc,
    syncNow: async () => {},
    planJsonImport: async () => {},
    commitJsonImport: async () => {},
  },
);
const state = app.current;
const settle = () => new Promise((resolve) => setImmediate(resolve));
app.render({ kind: 'templates' });
requests[1].resolve({ items: [{ id: 'current-template' }] });
await settle();
requests[0].resolve({ items: [{ id: 'stale-widget' }] });
await settle();
assert.deepEqual(
  state.rows.value,
  [{ id: 'current-template' }],
  'Old category response overwrote current rows',
);

app.render({ kind: 'widgets' });
assert.deepEqual(
  state.rows.value,
  [],
  'Previous-category rows must not remain actionable',
);
app.render({ kind: 'templates' });
requests[2].reject(new Error('old request failed'));
await settle();
assert.equal(
  state.busy.value,
  true,
  'Old failure cleared current loading state',
);
assert.equal(state.error.value, '');
requests[3].reject(new Error('current request failed'));
await settle();
assert.equal(state.error.value, 'current request failed');
assert.equal(state.busy.value, false);

const applying = state.apply({
  id: 'template',
  payload: { format: 'duoyu-template' },
});
app.render({ kind: 'widgets' });
requests[4].resolve({});
await applying;
assert.equal(state.busy.value, true, 'Old apply cleared a new category load');
assert.equal(
  state.message.value,
  '',
  'Old apply posted success to another category',
);
requests[5].resolve({ items: [{ id: 'new-widget' }] });
await settle();

const unmounted = state.load();
app.unmount();
requests[6].resolve({ items: [{ id: 'after-unmount' }] });
await unmounted;
assert.deepEqual(
  state.rows.value,
  [],
  'Unmounted request must not publish rows',
);
console.log(
  'PASS catalog out-of-order loads, obsolete errors, apply/category race and unmount isolation',
);

import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import ts from 'typescript';
import { types } from 'node:util';
const { isProxy } = types;
const reactive = (row) =>
  new Proxy({ ...row, nested: new Proxy(row.nested, {}) }, {});
await mkdir('work/conflict-preview-test', { recursive: true });
for (const [name, source] of [
  ['grid-config', 'src/features/library/grid-config.ts'],
  ['grid-layout', 'src/features/library/grid-layout.ts'],
  ['model', 'src/features/sync/model.ts'],
  ['preview', 'src/features/sync/conflict-preview.ts'],
]) {
  let code = ts.transpileModule(await readFile(source, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  }).outputText;
  code = code.replace(
    /(['"])(?:\.\/|\.\.\/library\/)(grid-config|grid-layout|model)\1/g,
    (_, q, file) => q + './' + file + '.mjs' + q,
  );
  await writeFile('work/conflict-preview-test/' + name + '.mjs', code);
}
const {
  prepareLocalPreview,
  previewResolutionChanges,
  previewVersion,
  previewItems,
  previewPages,
  mergePreviewChanges,
  groupPreviewMenus,
} = await import('../work/conflict-preview-test/preview.mjs');
const { snapshotValue } =
  await import('../work/conflict-preview-test/model.mjs');
const item = (id, x) => ({
  table: 'libraryItems',
  id,
  payload: {
    id,
    kind: 'link',
    name: id,
    url: 'https://example.com',
    icon: '',
    parent: '',
    pageId: 'home',
    width: 1,
    height: 1,
    gridX: x,
    gridY: 0,
  },
  deleted: false,
  revision: '1',
});
const shadow = [item('local', 0), item('cloud', 1)],
  original = structuredClone(shadow),
  change = {
    table: 'libraryItems',
    id: 'local',
    base: shadow[0].payload,
    value: { ...shadow[0].payload, gridX: 1, name: '本机' },
    revision: '1',
  };
const prepared = prepareLocalPreview(shadow, [change]);
assert.equal(prepared.overflow, 0);
assert.equal(prepared.entities.find((e) => e.id === 'local').payload.gridX, 1);
assert.equal(prepared.entities.find((e) => e.id === 'cloud').payload.gridX, 0);
assert.deepEqual(shadow, original, 'preview must never mutate cloud state');
const changes = previewResolutionChanges(shadow, [change], prepared.entities);
assert.equal(
  changes.length,
  2,
  'displaced cloud items must be included in the chosen version',
);
assert.equal(changes.find((e) => e.id === 'cloud').revision, '1');
const deleted = previewVersion(shadow, [{ ...change, value: null }], true);
assert.equal(deleted.length, 1);
assert.equal(previewVersion(shadow, [change], false)[0].payload.name, 'local');
const full = Array.from({ length: 80 }, (_, i) => {
  const e = item(String(i), i % 16);
  e.payload.gridY = Math.floor(i / 16);
  return e;
});
const extra = item('extra', 0);
assert.equal(
  prepareLocalPreview(full, [
    { ...change, id: 'extra', base: null, value: extra.payload },
  ]).overflow,
  1,
);
const folder = {
  ...item('folder', 2),
  payload: { ...item('folder', 2).payload, kind: 'folder', name: '文件夹' },
};
const child = {
  ...item('child', 0),
  payload: { ...item('child', 0).payload, parent: 'folder' },
};
assert(previewPages([[folder, child]]).some((p) => p.id === 'folder:folder'));
assert.equal(
  previewItems([folder, child], 'folder:folder').items[0].parent,
  '',
);
const blob = new Blob(['image'], { type: 'image/png' }),
  safe = snapshotValue(reactive({ nested: { name: 'name' }, blob }));
assert(!isProxy(safe.nested));
assert.equal(safe.blob, blob);
structuredClone(safe);
console.log(
  'PASS shared desktop placement, preferred local layout and displaced-item resolution, cloud immutability, deletion, overflow, folder browsing and IndexedDB-safe preview snapshots',
);

const { previewConflictViews } =
  await import('../work/conflict-preview-test/preview.mjs');
assert.deepEqual(
  previewConflictViews(
    [
      {
        table: 'libraryItems',
        id: 'child',
        base: { parent: 'folder-a', pageId: 'home' },
        value: { parent: 'folder-a', pageId: 'home' },
      },
    ],
    [],
  ),
  ['folder:folder-a'],
);
assert.deepEqual(
  previewConflictViews(
    [
      {
        table: 'libraryItems',
        id: 'child',
        base: { parent: 'folder-a', pageId: 'home' },
        value: { parent: 'folder-b', pageId: 'work' },
      },
    ],
    [],
  ),
  ['folder:folder-b', 'folder:folder-a'],
);
assert.deepEqual(
  previewConflictViews(
    [
      {
        table: 'libraryItems',
        id: 'link',
        base: { pageId: 'home' },
        value: { pageId: 'home' },
      },
    ],
    [
      [
        {
          table: 'libraryItems',
          id: 'link',
          payload: { pageId: 'work' },
          revision: '2',
          deleted: false,
        },
      ],
    ],
  ),
  ['page:home', 'page:work'],
);
assert.deepEqual(
  previewConflictViews(
    [
      {
        table: 'libraryItems',
        id: 'deleted',
        base: { parent: 'folder-a' },
        value: null,
      },
    ],
    [],
  ),
  ['folder:folder-a'],
);
console.log(
  'PASS automatic conflict regions: folder-only, cross-folder, cloud relocation and deletion',
);
{
  const baseIcon = {
    id: 'a',
    name: 'original',
    icon: 'old',
    pageId: 'home',
    parent: '',
  };
  const rename = {
    table: 'libraryItems',
    id: 'a',
    base: baseIcon,
    value: { ...baseIcon, name: 'renamed' },
    revision: '1',
  };
  const recolor = { ...rename, value: { ...baseIcon, icon: 'new' } };
  const immutable = JSON.stringify([rename, recolor]);
  const merged = mergePreviewChanges([[rename], [recolor]]);
  assert.equal(merged[0].value.name, 'renamed');
  assert.equal(merged[0].value.icon, 'new');
  assert.equal(JSON.stringify([rename, recolor]), immutable);
  assert.equal(
    mergePreviewChanges([
      [rename],
      [{ ...rename, value: { ...baseIcon, name: 'latest' } }],
    ])[0].value.name,
    'latest',
  );
  assert.equal(
    mergePreviewChanges([[rename], [{ ...rename, value: null }]])[0].value,
    null,
  );
  const record = (id, createdAt, changes) => ({ id, createdAt, changes });
  const folder = {
    ...item('folder', 0),
    payload: { ...item('folder', 0).payload, kind: 'folder', pageId: 'work' },
  };
  const inFolder = {
    ...rename,
    id: 'child',
    base: null,
    value: { ...baseIcon, id: 'child', parent: 'folder', pageId: 'work' },
  };
  const page = {
    table: 'libraryPages',
    id: 'work',
    payload: { id: 'work', name: 'Work' },
    revision: '1',
    deleted: false,
  };
  const menuRecords = [
    record('new', 2, [recolor]),
    record('old', 1, [rename]),
    record('folder-edit', 3, [inFolder]),
  ];
  const menus = groupPreviewMenus(menuRecords, (r) => r.changes, [
    folder,
    page,
  ]);
  assert.equal(menus.length, 2);
  assert.equal(menus.find((g) => g.id === 'page:home').records.length, 2);
  assert.equal(menus.find((g) => g.id === 'page:home').changes.length, 1);
  assert.equal(menus.find((g) => g.id === 'page:work').name, 'Work');
  const moved = { ...rename, value: { ...baseIcon, pageId: 'work' } };
  const linked = groupPreviewMenus(
    [...menuRecords, record('move', 4, [moved])],
    (r) => r.changes,
    [folder, page],
  );
  assert.equal(linked.length, 1);
  assert.equal(linked[0].records.length, 4);
  assert.deepEqual(linked[0].menus, ['page:home', 'page:work']);
  let calls = 0;
  const many = Array.from({ length: 400 }, (_, i) =>
    record('op-' + i, i, [{ ...rename, id: 'item-' + i }]),
  );
  const bulk = groupPreviewMenus(
    many,
    (r) => {
      calls++;
      return r.changes;
    },
    [{ table: 'tabCollections', id: 'old', deleted: true, payload: null }],
  );
  assert.equal(calls, many.length);
  assert.equal(bulk[0].changes.length, 400);
  assert.equal(bulk[0].records.length, 400);
  console.log(
    'PASS menu grouping, folder ownership, atomic cross-menu moves, chronological field merge and deletion',
  );
}

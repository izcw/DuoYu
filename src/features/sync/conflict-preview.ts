import { editedFields, type Entity, type Change, type Row } from './model';
import type { LibraryItem } from '../../shared/storage/database';
import { layoutLibraryItems } from '../library/grid-layout';
import { HOME_GRID_ROWS, LIBRARY_GRID_ROWS } from '../library/grid-config';
export function previewVersion(
  shadow: Entity[],
  changes: Change[],
  local: boolean,
): Entity[] {
  const map = new Map(
    shadow
      .filter((e) => !e.deleted)
      .map((e) => [e.table + ':' + e.id, { ...e, payload: { ...e.payload } }]),
  );
  if (local)
    for (const c of changes) {
      const key = c.table + ':' + c.id;
      if (c.value === null) map.delete(key);
      else
        map.set(key, {
          table: c.table,
          id: c.id,
          payload: { ...c.value },
          deleted: false,
          revision: map.get(key)?.revision ?? '0',
        });
    }
  return [...map.values()];
}
/** Use the desktop's placement rules, with the selected local positions reserved first. */
export function prepareLocalPreview(shadow: Entity[], changes: Change[]) {
  const entities = previewVersion(shadow, changes, true);
  const index = new Map(entities.map((e) => [e.table + ':' + e.id, e]));
  const affected = new Set<string>(),
    priority = new Set(
      changes.filter((c) => c.table === 'libraryItems').map((c) => c.id),
    );
  for (const c of changes) {
    if (c.table === 'libraryItems') {
      if (c.base) affected.add(c.base.pageId || 'home');
      if (c.value) affected.add(c.value.pageId || 'home');
    }
    if (c.table === 'libraryPages') affected.add(c.id);
  }
  const library = previewItems(entities, 'page:home').all;
  let overflow = 0;
  for (const item of library) {
    const e = index.get('libraryItems:' + item.id);
    if (
      e &&
      (e.payload.parent !== item.parent || e.payload.pageId !== item.pageId)
    ) {
      affected.add(e.payload.pageId || 'home');
      affected.add(item.pageId || 'home');
      e.payload = { ...e.payload, parent: item.parent, pageId: item.pageId };
    }
  }
  for (const page of affected) {
    if (page === '__dock') continue;
    const items = library.filter(
      (i) => !i.parent && (i.pageId || 'home') === page,
    );
    const layout = layoutLibraryItems(
      items,
      page === 'home' ? HOME_GRID_ROWS : LIBRARY_GRID_ROWS,
      priority,
    );
    overflow += layout.overflow;
    for (const entry of layout.items) {
      const e = index.get('libraryItems:' + entry.item.id);
      if (e) e.payload = { ...e.payload, gridX: entry.x, gridY: entry.y };
    }
  }
  return { entities, overflow };
}
export function previewResolutionChanges(
  shadow: Entity[],
  original: Change[],
  desired: Entity[],
): Change[] {
  const before = new Map(shadow.map((e) => [e.table + ':' + e.id, e])),
    after = new Map(desired.map((e) => [e.table + ':' + e.id, e]));
  const result = original.map((c) =>
    c.value === null
      ? c
      : { ...c, value: after.get(c.table + ':' + c.id)?.payload ?? c.value },
  );
  const keys = new Set(result.map((c) => c.table + ':' + c.id));
  for (const e of desired) {
    const key = e.table + ':' + e.id,
      old = before.get(key);
    if (e.table !== 'libraryItems' || keys.has(key) || !old || old.deleted)
      continue;
    if (
      ['gridX', 'gridY', 'parent', 'pageId'].some(
        (k) => old.payload[k] !== e.payload[k],
      )
    )
      result.push({
        table: e.table,
        id: e.id,
        base: old.payload,
        value: e.payload,
        revision: old.revision,
      });
  }
  return result;
}
export function previewPages(versions: Entity[][]) {
  const pages = new Map<string, string>([
    ['page:home', '首页'],
    ['page:__dock', 'Dock'],
    ['memo:wall', '便签墙'],
  ]);
  for (const entities of versions) {
    const names = new Map<string, string>();
    for (const e of entities)
      if (
        !e.deleted &&
        (e.table === 'workspaceSpaces' || e.table === 'tabCollections')
      )
        names.set(e.table + ':' + e.id, e.payload.name);
    for (const e of entities) {
      if (e.deleted) continue;
      if (e.table === 'memoPages')
        pages.set('memo:' + e.id, '便签 · ' + e.payload.name);
      if (e.table === 'libraryPages')
        pages.set('page:' + e.id, e.payload.name || '收藏页');
      if (e.table === 'libraryItems' && e.payload.kind === 'folder')
        pages.set(
          'folder:' + e.id,
          '文件夹 · ' + (e.payload.name || '新文件夹'),
        );
      if (
        e.table === 'libraryItems' &&
        e.payload.pageId &&
        !['home', '__dock'].includes(e.payload.pageId) &&
        !pages.has('page:' + e.payload.pageId)
      )
        pages.set('page:' + e.payload.pageId, '收藏页');
      if (e.table === 'workspaceSpaces')
        pages.set('space:' + e.id, '工作区 · ' + (e.payload.name || '空间'));
      if (e.table === 'tabCollections')
        pages.set('tabs:' + e.id, '集合 · ' + (e.payload.name || '标签'));
      if (
        e.table === 'savedTabs' &&
        !pages.has('tabs:' + e.payload.collectionId)
      )
        pages.set(
          'tabs:' + e.payload.collectionId,
          '集合 · ' +
            (names.get('tabCollections:' + e.payload.collectionId) ||
              '待恢复标签'),
        );
      if (e.table === 'tabCollections')
        pages.set(
          'space:' + (e.payload.spaceId || ''),
          '工作区 · ' +
            (names.get('workspaceSpaces:' + e.payload.spaceId) || '空间'),
        );
      if (e.table === 'shortcuts')
        pages.set(
          'shortcuts:' + e.id,
          '快捷方式 · ' + (e.payload.name || e.id),
        );
    }
  }
  return [...pages].map(([id, name]) => ({ id, name }));
}
export function previewItems(entities: Entity[], view: string) {
  const library = entities
    .filter(
      (e) =>
        e.table === 'libraryItems' &&
        ['link', 'folder', 'widget'].includes(e.payload.kind),
    )
    .map((e) => ({ ...e.payload, id: e.id }) as LibraryItem);
  const known = new Set(
    library.filter((i) => i.kind === 'folder').map((i) => i.id),
  );
  const pages = new Set(
    entities.filter((e) => e.table === 'libraryPages').map((e) => e.id),
  );
  for (const item of library) {
    if (item.parent && !known.has(item.parent)) item.parent = '';
    if (
      item.pageId &&
      !['home', '__dock'].includes(item.pageId) &&
      !pages.has(item.pageId)
    )
      item.pageId = 'home';
  }
  if (view.startsWith('folder:')) {
    const id = view.slice(7);
    return {
      all: library,
      items: library
        .filter((i) => i.parent === id)
        .map((i) => ({
          ...i,
          parent: '',
          gridX: undefined,
          gridY: undefined,
          width: 1,
          height: 1,
        })),
    };
  }
  if (view.startsWith('page:')) {
    const page = view.slice(5);
    return {
      all: library,
      items: library.filter((i) => !i.parent && (i.pageId || 'home') === page),
    };
  }
  if (view.startsWith('tabs:') || view.startsWith('shortcuts:')) {
    const tabs = view.startsWith('tabs:');
    const id = view.slice(tabs ? 5 : 10);
    const links = entities
      .filter((e) =>
        tabs
          ? e.table === 'savedTabs' && e.payload.collectionId === id
          : e.table === 'shortcutItems' && e.payload.groupId === id,
      )
      .sort((a, b) => (a.payload.position || 0) - (b.payload.position || 0))
      .map(
        (e) =>
          ({
            id: e.id,
            kind: 'link',
            name: e.payload.title || e.payload.name || '网址',
            url: e.payload.url || '',
            icon: e.payload.icon || '',
            parent: '',
            order: e.payload.position || 0,
            updatedAt: 0,
            width: 1,
            height: 1,
          }) as LibraryItem,
      );
    return { all: links, items: links };
  }
  const items: LibraryItem[] = [],
    all: LibraryItem[] = [];
  const link = (e: Entity, parent: string): LibraryItem => ({
    id: e.id,
    kind: 'link',
    name: e.payload.title || e.payload.name || '网址',
    url: e.payload.url || '',
    icon: e.payload.icon || '',
    parent,
    order: e.payload.position || 0,
    updatedAt: 0,
    width: 1,
    height: 1,
  });
  const groups = entities.filter((e) =>
    view.startsWith('space:')
      ? e.table === 'tabCollections' &&
        (e.payload.spaceId || '') === view.slice(6)
      : e.table === 'shortcuts' && e.id === view.slice(10),
  );
  for (const group of groups) {
    const children = entities
      .filter((e) =>
        view.startsWith('space:')
          ? e.table === 'savedTabs' && e.payload.collectionId === group.id
          : e.table === 'shortcutItems' && e.payload.groupId === group.id,
      )
      .sort((a, b) => (a.payload.position || 0) - (b.payload.position || 0));
    const id = 'preview-group-' + group.id;
    const folder: LibraryItem = {
      id,
      kind: 'folder',
      name: group.payload.name || '快捷方式',
      icon: '',
      url: '',
      parent: '',
      order: 0,
      updatedAt: 0,
      width: Math.max(3, Math.min(5, children.length)),
      height: Math.max(1, Math.min(4, Math.ceil(children.length / 5))),
    };
    items.push(folder);
    all.push(folder, ...children.map((c) => link(c, id)));
  }
  return { all, items };
}
export const previewPreference = (entities: Entity[], id: string) =>
  entities.find((e) => e.table === 'preferences' && e.id === id)?.payload.value;
export function previewDefaultPage(changes: Change[]) {
  for (const c of changes) {
    const p: Row = c.value ?? c.base ?? {};
    if (c.table === 'memos') return 'memo:' + (p.pageId || 'wall');
    if (c.table === 'memoPages') return 'memo:' + c.id;
    if (c.table === 'libraryItems')
      return p.parent ? 'folder:' + p.parent : 'page:' + (p.pageId || 'home');
    if (c.table === 'libraryPages') return 'page:' + c.id;
    if (c.table === 'tabCollections') return 'space:' + (p.spaceId || '');
    if (c.table === 'workspaceSpaces') return 'space:' + c.id;
    if (c.table === 'savedTabs') return 'tabs:' + p.collectionId;
    if (c.table === 'shortcuts' || c.table === 'shortcutItems')
      return 'shortcuts:' + (p.groupId || c.id);
  }
  return 'page:home';
}
/** Include both sides of a move, without showing unrelated desktop pages. */
export function previewConflictViews(changes: Change[], versions: Entity[][]) {
  return viewsForChanges(changes, indexVersions(versions));
}

function indexVersions(versions: Entity[][]) {
  const index = new Map<string, Row[]>();
  for (const version of versions) {
    for (const e of version) {
      if (e.deleted) continue;
      const key = e.table + ':' + e.id;
      const entries = index.get(key);
      if (entries) entries.push(e.payload);
      else index.set(key, [e.payload]);
    }
  }
  return index;
}
function viewsForChanges(changes: Change[], versions: Map<string, Row[]>) {
  const views = new Set<string>();
  const ownersByCollection = new Map<string, Row[]>();
  for (const change of changes) {
    if (change.table === 'tabCollections') {
      const owners = ownersByCollection.get(change.id) ?? [];
      if (change.base) owners.push(change.base);
      if (change.value) owners.push(change.value);
      ownersByCollection.set(change.id, owners);
    }
    const payloads = [
      change.value,
      change.base,
      ...(versions.get(change.table + ':' + change.id) ?? []),
    ];
    for (const payload of payloads) {
      if (payload)
        views.add(previewDefaultPage([{ ...change, value: payload }]));
    }
    if (payloads.every((p) => !p)) views.add(previewDefaultPage([change]));
  }
  // A workspace preview already contains its collections. Resolve tab-level
  // views to their owning spaces on both sides before grouping or rendering.
  for (const view of [...views]) {
    if (!view.startsWith('tabs:')) continue;
    const id = view.slice(5);
    const owners = [
      ...(versions.get('tabCollections:' + id) ?? []),
      ...(ownersByCollection.get(id) ?? []),
    ];
    if (!owners.length) continue;
    views.delete(view);
    for (const owner of owners) views.add('space:' + (owner.spaceId || ''));
  }
  return views.size ? [...views] : ['page:home'];
}
/** Merge chronological edits field by field so a later icon edit cannot erase an earlier rename. */
export function mergePreviewChanges(groups: Change[][]): Change[] {
  const merged = new Map<string, Change>();
  for (const changes of groups)
    for (const change of changes) {
      const key = change.table + ':' + change.id;
      const previous = merged.get(key);
      if (!previous || !previous.value || !change.value) {
        merged.set(key, {
          ...change,
          value: change.value ? { ...change.value } : null,
        });
        continue;
      }
      const value = { ...previous.value };
      for (const field of editedFields(change)) {
        if (field in change.value) value[field] = change.value[field];
        else delete value[field];
      }
      merged.set(key, { ...previous, value });
    }
  return [...merged.values()];
}

/** Keep multi-menu operations together rather than splitting an atomic edit. */
export function groupPreviewMenus<T extends { id: string; createdAt: number }>(
  records: T[],
  getChanges: (record: T) => Change[],
  shadow: Entity[],
) {
  if (!records.length) return [];
  const chronological = (a: T, b: T) =>
    a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const decoded = new Map(
    records.map((record) => [record, getChanges(record)]),
  );
  const changesFor = (record: T) => decoded.get(record)!;
  const allChanges = mergePreviewChanges(
    [...records].sort(chronological).map(changesFor),
  );
  const versions = [previewVersion(shadow, allChanges, true), shadow];
  const index = indexVersions(versions);
  const bases = new Map(
    allChanges
      .filter((c) => c.table === 'libraryItems')
      .map((c) => [c.id, c.base]),
  );
  const menuOf = (view: string): string => {
    if (!view.startsWith('folder:')) return view;
    let id = view.slice(7);
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const payload = index.get('libraryItems:' + id)?.[0] ?? bases.get(id);
      if (!payload) break;
      if (!payload.parent) return 'page:' + (payload.pageId || 'home');
      id = payload.parent;
    }
    return 'page:home';
  };
  // A record may bridge two previously separate menus. Join only touched
  // components, then sort and materialize each final preview once.
  type Component = { menus: Set<string>; records: T[] };
  const active = new Set<Component>();
  const owners = new Map<string, Component>();
  for (const record of records) {
    const menus = new Set(
      viewsForChanges(changesFor(record), index).map(menuOf),
    );
    const matching = new Set<Component>();
    for (const menu of menus) {
      const owner = owners.get(menu);
      if (owner) matching.add(owner);
    }
    let target: Component = { menus: new Set(), records: [] };
    for (const group of matching)
      if (group.records.length > target.records.length) target = group;
    for (const group of matching) {
      active.delete(group);
      if (group === target) continue;
      for (const key of group.menus) menus.add(key);
      target.records.push(...group.records);
    }
    target.records.push(record);
    for (const key of menus) {
      target.menus.add(key);
      owners.set(key, target);
    }
    active.add(target);
  }
  const names = new Map(previewPages(versions).map((p) => [p.id, p.name]));
  const groups = Array.from(active, (group) => {
    const keys = [...group.menus].sort();
    const members = group.records.sort(chronological);
    return {
      id: keys.join('|'),
      menus: keys,
      records: members,
      changes: mergePreviewChanges(members.map(changesFor)),
      name: keys.map((key) => names.get(key) || '桌面菜单').join(' · '),
    };
  });
  return groups.sort(
    (a, b) => b.records.at(-1)!.createdAt - a.records.at(-1)!.createdAt,
  );
}

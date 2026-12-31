export type Row = Record<string, any>;
export interface Entity {
  table: string;
  id: string;
  payload: Row;
  deleted: boolean;
  revision: string;
}
export interface Change {
  table: string;
  id: string;
  base: Row | null;
  value: Row | null;
  revision: string;
  restore?: boolean;
}
export function normalized(table: string, row: Row | null): Row[] {
  if (!row) return [];
  if (table === 'tabCollections') {
    const { tabs = [], ...group } = row;
    return [
      { table, id: row.id, payload: group },
      ...tabs.map((t: Row, i: number) => ({
        table: 'savedTabs',
        id: t.id,
        payload: { ...t, collectionId: row.id, position: i },
      })),
    ];
  }
  if (table === 'shortcuts')
    return [
      { table, id: row.id, payload: { id: row.id } },
      ...(row.items || []).map((v: Row, i: number) => ({
        table: 'shortcutItems',
        id: row.id + ':' + v.id,
        payload: {
          ...v,
          id: row.id + ':' + v.id,
          groupId: row.id,
          position: i,
        },
      })),
    ];
  if (table === 'wallpapers')
    return String(row.sourceUrl).startsWith('local:')
      ? [
          {
            table,
            id: row.id,
            payload: {
              id: row.id,
              asset: row.blob ?? row.asset,
              sourceUrl: row.sourceUrl,
              contentHash: row.contentHash,
              ...(row.selection ? { selection: row.selection } : {}),
            },
          },
        ]
      : [];
  return [{ table, id: row.id, payload: row }];
}
export const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** Plain IndexedDB-safe values from view models, preserving immutable Blob resources. */
export function snapshotValue<T>(value: T): T {
  return sorted(value);
}
function sorted(v: any): any {
  return Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object' && !(v instanceof Blob)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted(v[k])]),
        )
      : v;
}
export function rowChanges(
  rows: Record<string, { table: string; id: string; base: any; value: any }>,
): Change[] {
  const before = new Map<string, Row>(),
    after = new Map<string, Row>();
  for (const r of Object.values(rows)) {
    for (const e of normalized(r.table, r.base))
      before.set(e.table + ':' + e.id, e);
    for (const e of normalized(r.table, r.value))
      after.set(e.table + ':' + e.id, e);
  }
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((k) => {
    const a = before.get(k),
      b = after.get(k);
    return same(a?.payload ?? null, b?.payload ?? null)
      ? []
      : [
          {
            table: (a ?? b)!.table,
            id: (a ?? b)!.id,
            base: a?.payload ?? null,
            value: b?.payload ?? null,
            revision: '0',
          },
        ];
  });
}
export function editedFields(change: Change) {
  const fields = new Set(
    Object.keys({ ...change.base, ...change.value }).filter(
      (key) => !same(change.base?.[key], change.value?.[key]),
    ),
  );
  if (change.table === 'memos') {
    const content = ['title', 'body', 'html'];
    if (content.some((key) => fields.has(key)))
      content.forEach((key) => fields.add(key));
  }
  return fields;
}
/** Timestamps describe a write; they are not an independent user edit. */
export function sameSyncContent(a: Row | null, b: Row | null) {
  if (!a || !b) return a === b;
  return Object.keys({ ...a, ...b }).every(
    (k) => k === 'updatedAt' || same(a[k], b[k]),
  );
}

export function cloudHasChange(change: Change, current: Row | null) {
  if (!current || !change.value || !change.base)
    return sameSyncContent(change.value, current);
  const fields = editedFields(change);
  const location = [
    'x',
    'y',
    'pageId',
    'parent',
    'order',
    'gridX',
    'gridY',
    'width',
    'height',
    'collectionId',
    'position',
    'spaceId',
  ];
  if (location.some((k) => fields.has(k)))
    location.forEach((k) => fields.add(k));
  return [...fields].every(
    (k) => k === 'updatedAt' || same(current[k], change.value?.[k]),
  );
}
export function overlay(remote: Map<string, Entity>, changes: Change[]) {
  for (const c of changes) {
    const k = c.table + ':' + c.id;
    if (c.value === null) {
      remote.delete(k);
      continue;
    }
    const payload = { ...(remote.get(k)?.payload ?? c.base ?? {}) };
    for (const field of editedFields(c)) {
      if (field in c.value) payload[field] = c.value[field];
      else delete payload[field];
    }
    payload.id = c.id;
    remote.set(k, {
      table: c.table,
      id: c.id,
      payload,
      deleted: false,
      revision: '0',
    });
  }
}
/** Project only the still-current edits from this device's unresolved writes.
 * Unrelated cloud fields and superseding edits keep their latest values. */
export function preserveLocalConflict(
  view: Map<string, Entity>,
  changes: Change[],
  current: Map<string, Row>,
) {
  for (const c of changes) {
    if (c.table === 'wallpapers') continue; // Binary hydration has its own guard.
    const key = c.table + ':' + c.id;
    const local = current.get(key);
    if (!c.value) {
      if (!local) view.delete(key);
      continue;
    }
    if (!local) continue;
    const remote = view.get(key);
    if (!remote) {
      view.set(key, {
        table: c.table,
        id: c.id,
        payload: { ...local },
        deleted: false,
        revision: '0',
      });
      continue;
    }
    const payload = { ...remote.payload };
    for (const field of editedFields(c)) {
      if (!same(local[field], c.value[field])) continue;
      if (field in local) payload[field] = local[field];
      else delete payload[field];
    }
    view.set(key, { ...remote, payload });
  }
}
export function pendingDesktopChanges(
  records: { resolvedAt?: number; changes: Change[] }[],
) {
  return records
    .filter((record) => !record.resolvedAt)
    .flatMap((record) =>
      record.changes.filter(
        (change) =>
          change.table === 'preferences' &&
          change.id.startsWith('wallpaperDesktop:'),
      ),
    );
}
// A rejected creation moves from the outbox to the conflict store. Keep its
// local projection until resolution, without recording it as cloud data.
export function pendingCollectionCreates(
  shadow: Map<string, Entity>,
  conflicts: { resolvedAt?: number; changes: Change[] }[],
): Change[] {
  const changes = conflicts
    .filter((record) => !record.resolvedAt)
    .flatMap((record) => record.changes);
  const ids = new Set(
    changes
      .filter(
        (c) =>
          c.table === 'tabCollections' &&
          c.base === null &&
          c.value &&
          !shadow.has('tabCollections:' + c.id),
      )
      .map((c) => c.id),
  );
  const spaces = new Set(
    changes
      .filter((c) => c.table === 'tabCollections' && ids.has(c.id))
      .map((c) => c.value?.spaceId || 'default'),
  );
  return changes.filter(
    (c) =>
      (c.table === 'tabCollections' && ids.has(c.id)) ||
      (c.table === 'savedTabs' &&
        ids.has(c.value?.collectionId ?? c.base?.collectionId)) ||
      (c.table === 'workspaceSpaces' &&
        spaces.has(c.id) &&
        !shadow.has('workspaceSpaces:' + c.id)),
  );
}
export function denormalized(entities: Entity[]): Record<string, Row[]> {
  const tables: Record<string, Row[]> = {
    libraryPages: [],
    libraryItems: [],
    workspaceSpaces: [],
    tabCollections: [],
    shortcuts: [],
    preferences: [],
    wallpapers: [],
    memoPages: [],
    memos: [],
  };
  const live = entities.filter((e) => !e.deleted);
  const tabsByCollection = new Map<string, Entity[]>();
  const itemsByGroup = new Map<string, Entity[]>();
  for (const entity of live) {
    if (entity.table !== 'savedTabs' && entity.table !== 'shortcutItems')
      continue;
    const isTab = entity.table === 'savedTabs';
    const groups = isTab ? tabsByCollection : itemsByGroup;
    const parent = isTab ? entity.payload.collectionId : entity.payload.groupId;
    const children = groups.get(parent);
    if (children) children.push(entity);
    else groups.set(parent, [entity]);
  }
  for (const e of live) {
    if (e.table === 'savedTabs' || e.table === 'shortcutItems') continue;
    const p = { ...e.payload };
    if (e.table === 'tabCollections')
      p.tabs = (tabsByCollection.get(e.id) ?? [])
        .sort((a, b) => a.payload.position - b.payload.position)
        .map((t) => {
          const { collectionId, position, ...tab } = t.payload;
          return tab;
        });
    if (e.table === 'shortcuts')
      p.items = (itemsByGroup.get(e.id) ?? [])
        .sort((a, b) => a.payload.position - b.payload.position)
        .map((t) => {
          const { groupId, position, ...item } = t.payload;
          item.id = item.id.slice(groupId.length + 1);
          return item;
        });
    if (e.table === 'wallpapers') {
      p.blob = p.asset;
      delete p.asset;
      p.savedAt = Date.now();
    }
    tables[e.table]?.push(p);
  }
  return tables;
}

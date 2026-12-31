import { restoreDesktop } from '../wallpaper/desktops';
import { signal } from '@preact/signals-react';
import Dexie from 'dexie';
import { browser } from 'wxt/browser';
import { database } from '../../shared/storage/database';
import {
  ACCOUNT_STORAGE_KEY,
  accountKey,
  activeAccountKey,
  assertCurrentPageAccount,
  pageAccountKey,
  scopedKey,
} from '../../shared/storage/account';
import { AUTH_SESSION_KEY, type Account } from '../auth/config';
import { syncResponse, syncTransportError } from './response';
import { SYNC_TABLES, type CapturedOperation } from './capture';
import {
  pruneAssetCache,
  collectAssets,
  uploadAsset,
  connectAssetTransport,
  encodeChanges,
  getAsset,
  ASSET_PREFIX,
} from './assets';
import { fetchRemoteConflicts } from './conflicts';
import {
  cloudHasChange,
  denormalized,
  sameSyncContent,
  overlay,
  rowChanges,
  same,
  type Entity,
  type Row,
  type Change,
} from './model';
export { accountKey };
export const syncState = signal({
  status: '未登录',
  pending: 0,
  conflicts: 0,
  error: '',
  needsReload: false,
  lastSyncedAt: 0,
  assetError: '',
});
function updateSync(patch: Partial<typeof syncState.value>) {
  syncState.value = { ...syncState.peek(), ...patch };
}
let detachCloud: (() => void) | undefined;
let initialization: Promise<boolean> | undefined;
let lastPrune = 0;
let writingBackup: Promise<void> | undefined;
export function stopCloud() {
  detachCloud?.();
  detachCloud = undefined;
  initialization = undefined;
  writingBackup = undefined;
  retry = retryAfter = 0;
  accountSelection++;
  generation++;
  account = null;
  clearTimeout(timer);
}
let account: Account | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let retry = 0;
let writeDuringSync = false;
let retryAfter = 0;
let generation = 0;
let accountSelection = 0;
let running: Promise<unknown> | undefined;
let passive = false;
const pollMs = 30000;
function requireSession(owner: string, expectedGeneration: number) {
  if (
    !account ||
    owner !== activeAccountKey() ||
    switched() ||
    generation !== expectedGeneration
  )
    throw Error('账号已切换，请在当前账号重新操作');
}
function switched() {
  return activeAccountKey() !== pageAccountKey;
}
export async function rpc(
  path: string,
  method = 'GET',
  body?: unknown,
  binary = false,
  mediaType?: string,
): Promise<any> {
  const current = account,
    g = generation;
  if (!current) throw Error('请先登录');
  assertCurrentPageAccount();
  const r = await browser.runtime
    .sendMessage({
      type: 'duoyu-auth',
      action: 'sync',
      account: { issuer: current.issuer, sub: current.sub },
      path,
      method,
      body,
      binary,
      mediaType,
    })
    .catch((error: unknown) => {
      throw syncTransportError(error);
    });
  if (g !== generation || account?.sub !== current.sub || switched())
    throw Error('账号已切换');
  retryAfter = Math.max(0, Math.min(300, Number(r?.retryAfter) || 0)) * 1000;
  return syncResponse(r);
}
export async function remoteTransaction(fn: () => Promise<void>) {
  await database.transaction('rw', database.tables, async () => {
    (
      Dexie.currentTransaction!.idbtrans as IDBTransaction & {
        syncRemote: boolean;
      }
    ).syncRemote = true;
    await fn();
  });
}
async function waitForInteraction() {
  while (
    document.querySelector?.(
      '.ui-draggable-dragging,.ui-resizable-resizing,.grid-selection-dragging,.desktop-transfer-preview,html.mouse-sorting',
    )
  )
    await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 0));
}
export async function applyRemote(
  updates: Entity[],
  revision: string,
  full = false,
  ack?: string,
  conflict?: string,
  epoch?: string,
) {
  if (!pageAccountKey || switched()) throw Error('账号已切换');
  await waitForInteraction();
  assertCurrentPageAccount();
  const refreshAll =
    full ||
    !updates.length ||
    !(await database.syncMeta.get('cloudProjectionVersion'))?.value;
  // A flat entity is itself the complete new record. Collections and wheels
  // also need their unchanged children, so read those two families together.
  const touched = new Map<string, Set<string>>();
  const ownerTable = (table: string) =>
    table === 'savedTabs'
      ? 'tabCollections'
      : table === 'shortcutItems'
        ? 'shortcuts'
        : table;
  const touch = (table: string, id: string) => {
    const parent = ownerTable(table);
    if (!touched.has(parent)) touched.set(parent, new Set());
    touched.get(parent)!.add(id);
  };
  for (const entity of updates) touch(entity.table, entity.id);
  const families = new Map([
    ['tabCollections', ['tabCollections', 'savedTabs']],
    ['shortcuts', ['shortcuts', 'shortcutItems']],
    ['wallpapers', ['wallpapers']],
  ]);
  // Acknowledged changes that the server treated as no-ops also need their
  // confirmed value. Otherwise a speculative edit could survive locally.
  const confirmed = ack ? await database.syncOutbox.get(ack) : undefined;
  if (confirmed)
    for (const row of Object.values(confirmed.rows)) touch(row.table, row.id);
  const next = new Map<string, Entity>();
  if (!full) {
    const keys: string[] = [];
    const prefixes: string[] = [];
    for (const [table, ids] of touched) {
      const family = families.get(table);
      if (family) prefixes.push(...family.map((name) => name + ':'));
      else if (confirmed)
        for (const id of ids)
          if (confirmed.rows[table + ':' + id]) keys.push(table + ':' + id);
    }
    const stored = refreshAll
      ? await database.syncShadow.toArray()
      : [
          ...(keys.length ? await database.syncShadow.bulkGet(keys) : []),
          ...(prefixes.length
            ? await database.syncShadow
                .where(':id')
                .startsWithAnyOf(prefixes)
                .toArray()
            : []),
        ];
    for (const row of stored)
      if (row)
        next.set(row.id, {
          table: row.table,
          id: row.entityId,
          payload: row.payload as Row,
          deleted: row.deleted,
          revision: row.revision,
        });
  }
  for (const e of updates) next.set(e.table + ':' + e.id, e);
  const refreshesSettings = (table: string) =>
    table === 'preferences' ||
    table === 'shortcuts' ||
    table === 'shortcutItems';
  let preferencesAffected =
    full || updates.some((e) => refreshesSettings(e.table));
  await remoteTransaction(async () => {
    const previousEpoch = (await database.syncMeta.get('epoch'))?.value;
    if (previousEpoch && epoch && previousEpoch !== epoch) {
      for (const op of await database.syncOutbox.toArray()) {
        await database.syncConflicts.put({
          id: op.id,
          operation: op,
          reason: 'epoch_changed',
          state: 'blocked',
          createdAt: Date.now(),
        });
        if (op.resolutionOf)
          await database.syncConflicts.update(op.resolutionOf, {
            resolvedAt: Date.now(),
          });
      }
      await database.syncOutbox.clear();
    }
    if (full) await database.syncShadow.clear();
    if (updates.length)
      await database.syncShadow.bulkPut(
        updates.map((e) => ({
          id: e.table + ':' + e.id,
          table: e.table,
          entityId: e.id,
          payload: e.payload,
          deleted: e.deleted,
          revision: e.revision,
        })),
      );
    if (ack) {
      const op = await database.syncOutbox.get(ack);
      if (
        Object.values(op?.rows ?? {}).some((row) =>
          refreshesSettings(row.table),
        )
      )
        preferencesAffected = true;
      if (conflict && op)
        await database.syncConflicts.put({
          id: ack,
          operation: op,
          reason: conflict,
          state: 'conflict',
          server: true,
          createdAt: Date.now(),
        });
      if (op?.resolutionOf)
        await database.syncConflicts.update(op.resolutionOf, {
          resolvedAt: Date.now(),
        });
      await database.syncOutbox.delete(ack);
    }
    const view = new Map([...next].filter(([, e]) => !e.deleted));
    for (const op of await database.syncOutbox.orderBy('createdAt').toArray()) {
      const rows = refreshAll
        ? op.rows
        : Object.fromEntries(
            Object.entries(op.rows).filter(([, row]) => {
              const parent = ownerTable(row.table);
              const ids = touched.get(parent);
              return ids && (families.has(parent) || ids.has(row.id));
            }),
          );
      overlay(view, rowChanges(rows));
    }
    const tables = denormalized([...view.values()]);
    for (const table of SYNC_TABLES) {
      const targets = touched.get(table);
      if (!refreshAll && !targets) continue;
      const rows = tables[table] ?? [];
      if (table === 'wallpapers') {
        const expected = new Set(rows.map((row) => row.id));
        const current = new Map(
          (await database.wallpapers.toArray()).map((row) => [row.id, row]),
        );
        for (const local of current.values())
          if (local.sourceUrl.startsWith('local:') && !expected.has(local.id))
            await database.wallpapers.delete(local.id);
        for (const row of rows) {
          const local = current.get(row.id);
          const ref = row.blob;
          if (
            local?.contentHash &&
            ref === ASSET_PREFIX + local.contentHash &&
            row.contentHash === local.contentHash &&
            row.sourceUrl === local.sourceUrl &&
            row.selection === local.selection &&
            local.blob instanceof Blob
          )
            continue;
          const blob =
            ref instanceof Blob
              ? ref
              : typeof ref === 'string' && ref.startsWith(ASSET_PREFIX)
                ? (
                    await database.syncAssets.get(
                      ref.slice(ASSET_PREFIX.length),
                    )
                  )?.blob
                : undefined;
          if (blob) await database.wallpapers.put({ ...row, blob } as any);
        }
        continue;
      }
      const local =
        refreshAll || families.has(table)
          ? await database.table(table).toArray()
          : (await database.table(table).bulkGet([...targets!])).filter(
              Boolean,
            );
      const incoming = new Map(rows.map((r) => [r.id, r]));
      const removed = local.filter((r) => !incoming.has(r.id)).map((r) => r.id);
      if (removed.length) await database.table(table).bulkDelete(removed);
      const old = new Map(local.map((r) => [r.id, r]));
      const changed = rows.filter((r) => !same(old.get(r.id), r));
      if (refreshesSettings(table) && (removed.length || changed.length))
        preferencesAffected = true;
      if (changed.length) await database.table(table).bulkPut(changed);
    }
    await database.syncMeta.put({ id: 'cursor', value: revision });
    await database.syncMeta.put({ id: 'initialized', value: true });
    await database.syncMeta.put({ id: 'cloudProjectionVersion', value: 1 });
    if (epoch) await database.syncMeta.put({ id: 'epoch', value: epoch });
  });
  if (preferencesAffected) await projectPreferences(true);
  void hydrateWallpaper();
  window.dispatchEvent(new Event('duoyu-assets-retry'));
}
async function hydrateWallpaper() {
  try {
    const profile = (await database.preferences.get('wallpaperDesktop:default'))
      ?.value as { selection?: string } | undefined;
    if (profile && profile.selection !== 'legacy') return;
    const shadow = await database.syncShadow.get('wallpapers:daily');
    const ref = (shadow?.payload as Row)?.asset;
    if (
      shadow?.deleted ||
      typeof ref !== 'string' ||
      !ref.startsWith(ASSET_PREFIX)
    )
      return;
    const blob = await getAsset(ref);
    if (switched()) return;
    await remoteTransaction(async () => {
      const current = await database.syncShadow.get('wallpapers:daily');
      const pending = (await database.syncOutbox.toArray()).some(
        (op) => 'wallpapers:daily' in op.rows,
      );
      if (
        pending ||
        (current?.payload as Row)?.asset !== ref ||
        current?.deleted
      )
        return;
      const p = current!.payload as Row;
      const selected = (await database.preferences.get('wallpaperSelection'))
        ?.value;
      if (
        typeof selected === 'string' &&
        (selected === 'daily' || p.selection !== selected)
      )
        return;
      const saved = (
        await database.preferences.get(
          selected === 'upload'
            ? 'savedWallpaper:upload'
            : 'savedWallpaper:store',
        )
      )?.value as Row | undefined;
      if (
        saved &&
        saved.selection === selected &&
        saved.contentHash &&
        p.contentHash !== saved.contentHash
      )
        return;
      const existing = await database.wallpapers.get('daily');
      if (existing?.contentHash !== p.contentHash)
        await database.wallpapers.put({
          id: 'daily',
          sourceUrl: p.sourceUrl,
          selection: p.selection,
          contentHash: p.contentHash,
          blob,
          savedAt: Date.now(),
        });
    });
    updateSync({ assetError: '' });
    window.dispatchEvent(new Event('duoyu-wallpaper-change'));
  } catch {
    updateSync({ assetError: '壁纸下载暂未完成，联网后会自动重试' });
  }
}
export async function refreshSnapshot(
  ack?: string,
  reason?: string,
  minimum?: { epoch: string; revision: string },
) {
  const r = await rpc('/api/v1/sync/snapshot');
  if (r?.schemaVersion !== 1) throw Error('云端同步版本不兼容');
  if (
    !validRevision(r.revision) ||
    !validEpoch(r.epoch) ||
    !validEntities(r.entities)
  )
    throw Error('云端快照不完整，本地数据已保留');
  const [epoch, cursor] = await database.syncMeta.bulkGet(['epoch', 'cursor']);
  if (
    (minimum &&
      minimum.epoch === r.epoch &&
      BigInt(r.revision) < BigInt(minimum.revision)) ||
    (epoch?.value === r.epoch &&
      validRevision(cursor?.value) &&
      BigInt(r.revision) < BigInt(cursor.value))
  )
    throw Error('云端快照版本落后，本地数据已保留');
  if (
    r.entities.some(
      (entity: Entity) => BigInt(entity.revision) > BigInt(r.revision),
    )
  )
    throw Error('云端快照版本不一致，本地数据已保留');
  await applyRemote(r.entities, r.revision, true, ack, reason, r.epoch);
}
async function prepare(op: CapturedOperation) {
  if (op.prepared) {
    // An unfinished upload can outlive the server's staging lease while offline.
    // Renew only images explicitly changed by this request, never historical bases.
    const prepared = op.prepared as { changes: Change[] };
    if (!Array.isArray(prepared?.changes)) return op.prepared;
    const epoch = String((await database.syncMeta.get('epoch'))?.value ?? '');
    const changed = prepared.changes
      .filter(
        (c) =>
          c &&
          typeof c === 'object' &&
          c.table !== 'memos' &&
          c.table !== 'memoPages',
      )
      .flatMap((c) =>
        c.value
          ? Object.entries(c.value)
              .filter(([key, value]) => !same(c.base?.[key], value))
              .map(([, value]) => value)
          : [],
      );
    for (const ref of collectAssets(changed)) await uploadAsset(ref, epoch);
    return op.prepared;
  }
  const epoch = String((await database.syncMeta.get('epoch'))?.value ?? '');
  const captured = rowChanges(op.rows);
  const stored = await database.syncShadow.bulkGet(
    captured.map((c) => c.table + ':' + c.id),
  );
  const shadows = new Map(
    stored.filter((row) => row !== undefined).map((row) => [row.id, row]),
  );
  const encoded = await encodeChanges(captured, epoch, shadows);
  const changes: Change[] = [];
  for (const c of encoded) {
    const shadow = shadows.get(c.table + ':' + c.id);
    const current = shadow && !shadow.deleted ? (shadow.payload as Row) : null;
    if (cloudHasChange(c, current)) continue;
    // Undo may reinsert a tab at a clamped position or a collection in the default space.
    // Compare the original location with the tombstone before requesting a restore.
    const undo = op.workspaceUndo;
    if (undo && shadow?.deleted && c.base === null && c.value) {
      let original: Row | undefined;
      if ('collection' in undo) {
        if (c.table === 'tabCollections' && c.id === undo.collection)
          original = { ...c.value, spaceId: undo.spaceId };
        if (c.table === 'savedTabs' && c.value.collectionId === undo.collection)
          original = c.value;
      } else if (c.table === 'savedTabs' && c.id === undo.tab) {
        original = { ...c.value, position: undo.position };
      }
      if (original && sameSyncContent(shadow.payload as Row, original)) {
        c.restore = true;
        c.base = shadow.payload as Row;
        c.revision = shadow.revision;
      }
    }
    if (current && shadow && sameSyncContent(current, c.base)) {
      c.base = current;
      c.revision = shadow.revision;
    }
    changes.push(c);
  }
  const device = await deviceId();
  const prepared = {
    id: op.id,
    deviceId: device,
    changes,
    epoch: epoch || undefined,
    ...(op.resolutionOf ? { resolutionOf: op.resolutionOf } : {}),
  };
  await database.syncOutbox.update(op.id, { prepared });
  return prepared;
}
async function deviceId() {
  const saved = (await database.syncMeta.get('device'))?.value;
  if (typeof saved === 'string' && saved) return saved;
  const id = crypto.randomUUID();
  await database.syncMeta.put({ id: 'device', value: id });
  return id;
}

function validRevision(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value);
}
function validEpoch(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
}
function validEntities(rows: unknown, revision?: string): rows is Entity[] {
  if (!Array.isArray(rows)) return false;
  const seen = new Set<string>();
  for (const e of rows) {
    if (
      !e ||
      !(
        SYNC_TABLES.includes(e.table) ||
        e.table === 'savedTabs' ||
        e.table === 'shortcutItems'
      ) ||
      typeof e.id !== 'string' ||
      !e.id ||
      !validRevision(e.revision) ||
      (revision !== undefined && e.revision !== revision) ||
      typeof e.deleted !== 'boolean' ||
      (!e.deleted &&
        (!e.payload ||
          e.payload.id !== e.id ||
          typeof e.payload !== 'object' ||
          Array.isArray(e.payload)))
    )
      return false;
    const key = e.table + ':' + e.id;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

// A transport-level 2xx is not an acknowledgement. An invalid body must
// leave the idempotent local write queued, even if a snapshot is available.
function validReceipt(result: any, sent?: readonly Change[]) {
  if (!validRevision(result?.revision) || !validEpoch(result?.epoch))
    return false;
  if (result.status === 'conflict')
    return typeof result.code === 'string' && !!result.code;
  if (
    result.status !== 'applied' ||
    !validEntities(result.changes, result.revision)
  )
    return false;
  if (!sent) return true;
  // Merges can omit no-ops, but a receipt must never replace another record
  // or turn an update into a deletion.
  const expected = new Map(
    sent.map((change) => [
      change.table + ':' + change.id,
      change.value === null,
    ]),
  );
  return result.changes.every(
    (entity: Entity) =>
      expected.get(entity.table + ':' + entity.id) === entity.deleted,
  );
}

async function pull() {
  let cursor = String((await database.syncMeta.get('cursor'))?.value ?? '0');
  while (true) {
    let r;
    const epoch = String((await database.syncMeta.get('epoch'))?.value ?? '');
    try {
      r = await rpc(
        '/api/v1/sync/changes?after=' +
          cursor +
          (epoch ? '&epoch=' + epoch : ''),
      );
    } catch (e) {
      if ((e as Error & { status: number }).status !== 410) throw e;
      await refreshSnapshot();
      return;
    }
    // Do not advance a cursor across missing revisions or keep fetching a stalled page.
    if (
      r?.schemaVersion !== 1 ||
      !validRevision(r.revision) ||
      !validRevision(r.head) ||
      !validEpoch(r.epoch) ||
      !Array.isArray(r.operations)
    )
      throw Error('云端增量响应不完整');
    if (epoch && epoch !== r.epoch) {
      await refreshSnapshot();
      return;
    }
    const changes: Entity[] = [];
    let next = BigInt(cursor);
    const head = BigInt(r.head);
    if (
      head < next ||
      BigInt(r.revision) > head ||
      (!r.operations.length && r.head !== cursor)
    )
      throw Error('云端同步进度异常，请重新同步');
    for (const operation of r.operations) {
      if (
        !validRevision(operation?.revision) ||
        !validEntities(operation.changes, operation.revision) ||
        BigInt(operation.revision) > head
      )
        throw Error('云端增量记录不完整，本地数据已保留');
      next += 1n;
      if (BigInt(operation.revision) !== next) {
        // Older servers sorted the text version of a revision before paging.
        // Sorting one response can't recover omitted rows. Fetch a verified
        // snapshot at least as recent as this head before advancing the cursor.
        await refreshSnapshot(undefined, undefined, {
          epoch: r.epoch,
          revision: r.head,
        });
        return;
      }
      changes.push(...operation.changes);
    }
    if (next !== BigInt(r.revision))
      throw Error('云端同步进度异常，请重新同步');
    if (
      changes.length ||
      r.epoch !== epoch ||
      !(await database.syncMeta.get('cloudProjectionVersion'))?.value
    ) {
      await applyRemote(
        changes,
        r.revision,
        false,
        undefined,
        undefined,
        r.epoch,
      );
    } else if (r.revision !== cursor) {
      // A manual backup advances the history without changing any records.
      await database.syncMeta.put({ id: 'cursor', value: r.revision });
    }
    cursor = r.revision;
    if (cursor === r.head) break;
  }
}
async function quarantine(op: CapturedOperation, reason: string) {
  await remoteTransaction(async () => {
    await database.syncConflicts.put({
      id: op.id,
      operation: op,
      reason,
      state: 'blocked',
      createdAt: Date.now(),
    });
    await database.syncOutbox.delete(op.id);
    if (op.resolutionOf)
      await database.syncConflicts.update(op.resolutionOf, {
        resolvedAt: Date.now(),
      });
  });
}
export async function refreshConflictPreview() {
  await navigator.locks.request(
    'duoyu:sync:' + activeAccountKey(),
    async () => {
      if (!account || switched()) throw Error('请先登录当前同步账号');
      if (!(await database.syncMeta.get('initialized'))?.value)
        await refreshSnapshot();
      else await pull();
      await fetchRemoteConflicts(rpc);
      // Old clients could leave a resolving flag after its queued operation disappeared.
      await remoteTransaction(async () => {
        const pending = new Set(
          (await database.syncOutbox.toArray()).map((op) => op.resolutionOf),
        );
        for (const record of await database.syncConflicts.toArray())
          if (
            !record.resolvedAt &&
            record.state === 'resolving' &&
            !pending.has(record.id)
          )
            await database.syncConflicts.update(record.id, {
              state: 'conflict',
            });
      });
    },
  );
}
// Keep each keystroke durable locally. Under the account sync lock, fold only
// consecutive, unsent edits of one note before issuing HTTP requests.
async function pendingUploads() {
  const queue = database.syncOutbox;
  return database.transaction('rw', queue, async () => {
    const pending: CapturedOperation[] = [];
    const merged = new Set<CapturedOperation>();
    const removed: string[] = [];
    let previous: CapturedOperation['rows'][string] | undefined;
    for (const op of await queue.orderBy('createdAt').toArray()) {
      const rows = Object.values(op.rows);
      const row =
        !op.prepared && !op.resolutionOf && rows.length === 1
          ? rows[0]
          : undefined;
      const edit =
        row?.table === 'memos' && row.base && row.value ? row : undefined;
      if (edit && previous?.id === edit.id && same(previous.value, edit.base)) {
        previous.value = edit.value;
        merged.add(pending[pending.length - 1]!);
        removed.push(op.id);
      } else {
        pending.push(op);
        previous = edit;
      }
    }
    if (removed.length) {
      await queue.bulkPut([...merged]);
      await queue.bulkDelete(removed);
    }
    return pending;
  });
}
async function updateSyncSummary(error?: unknown) {
  const [pending, conflicts] = await Promise.all([
    database.syncOutbox.count(),
    database.syncConflicts.filter((row) => !row.resolvedAt).count(),
  ]);
  const lastSyncedAt = error ? syncState.peek().lastSyncedAt : Date.now();
  if (!error)
    await database.syncMeta.put({ id: 'lastSyncedAt', value: lastSyncedAt });
  updateSync({
    pending,
    conflicts,
    lastSyncedAt,
    status: pending
      ? '待同步'
      : conflicts
        ? '有更改待处理'
        : error
          ? '连接异常'
          : '已同步',
    error: error ? (error instanceof Error ? error.message : '同步失败') : '',
    needsReload: (error as { status?: number } | undefined)?.status === 426,
  });
}

// Other extension tabs share this account's database and the sync lock.
// Only automatic polls may reuse a recent successful round. Never skip an
// upload, retry, manual refresh, or a user's explicit backup/restore.
async function sharedPoll(after: number) {
  if (!after || retry || syncState.peek().error || syncState.peek().assetError)
    return;
  const [last, projection] = await database.syncMeta.bulkGet([
    'lastSyncedAt',
    'cloudProjectionVersion',
  ]);
  const at = Number(last?.value);
  const age = Date.now() - at;
  if (!projection?.value || !Number.isFinite(age) || age < 0 || at <= after)
    return;
  if (await database.syncOutbox.count()) return;
  const conflicts = await database.syncConflicts
    .filter((row) => !row.resolvedAt)
    .count();
  return { at, age, conflicts };
}

export async function syncNow() {
  // A fresh request can arrive while a passive tab is waiting for the lock.
  if (running && passive) await running;
  return syncRound(0);
}

async function syncRound(after: number) {
  if (!account || switched()) return;
  if (running) return running;
  passive = after > 0;
  let nextPoll = pollMs;
  writeDuringSync = false;
  clearTimeout(timer);
  const owner = activeAccountKey(),
    session = generation;
  running = navigator.locks.request('duoyu:sync:' + owner, async () => {
    if (session !== generation || switched() || !account) return;
    const recent = await sharedPoll(after);
    if (session !== generation || switched() || !account) return;
    if (recent && !writeDuringSync) {
      nextPoll = Math.max(1000, pollMs - recent.age);
      updateSync({
        status: recent.conflicts ? '有更改待处理' : '已同步',
        pending: 0,
        conflicts: recent.conflicts,
        lastSyncedAt: recent.at,
        error: '',
      });
      return;
    }
    let uploadError: unknown, downloadError: unknown;
    let attemptedUpload = false;
    updateSync({ status: '正在同步', error: '', needsReload: false });
    try {
      const uploads = await pendingUploads();
      if (!(await database.syncMeta.get('initialized'))?.value)
        await refreshSnapshot();
      // Check the dataset generation before replaying any offline operations.
      await pull();
      await fetchRemoteConflicts(rpc);
      for (const original of uploads) {
        const op = await database.syncOutbox.get(original.id);
        if (!op) continue;
        attemptedUpload = true;
        try {
          const prepared = (await prepare(op)) as { changes: Change[] };
          if (!prepared.changes.length) {
            await applyRemote(
              [],
              String((await database.syncMeta.get('cursor'))?.value ?? '0'),
              false,
              op.id,
            );
            continue;
          }
          const result = await rpc('/api/v1/sync/operations', 'POST', prepared);
          const cursor = String(
            (await database.syncMeta.get('cursor'))?.value ?? '0',
          );
          const epoch = (await database.syncMeta.get('epoch'))?.value;
          if (!validReceipt(result, prepared.changes))
            throw Error('云端同步回执不完整，已保留本机修改并等待重试');
          if (result.epoch !== epoch) throw Error('epoch_mismatch');
          if (
            result.status === 'applied' &&
            BigInt(result.revision) <= BigInt(cursor)
          ) {
            // A previous request succeeded but its response was lost. pull() already saw it.
            await applyRemote([], cursor, false, op.id);
          } else if (
            result.status === 'applied' &&
            result.changes.length &&
            BigInt(result.revision) === BigInt(cursor) + 1n
          ) {
            await applyRemote(result.changes, result.revision, false, op.id);
          } else {
            await refreshSnapshot(
              op.id,
              result.status === 'conflict' ? result.code : undefined,
              result,
            );
          }
        } catch (error) {
          const status = (error as { status?: number }).status,
            code = error instanceof Error ? error.message : '';
          if (code === 'epoch_mismatch') {
            await refreshSnapshot();
            break;
          }
          if (status && [400, 409, 413, 415, 422].includes(status)) {
            await quarantine(op, code);
            await refreshSnapshot();
            continue;
          }
          uploadError = error;
          break;
        }
      }
    } catch (error) {
      uploadError = error;
    }
    // A peer may have written while we uploaded. On an idle poll the
    // initial pull and conflict check already cover the complete round.
    if (attemptedUpload && session === generation && !switched()) {
      try {
        await pull();
        await fetchRemoteConflicts(rpc);
      } catch (error) {
        downloadError = error;
      }
    }
    if (session !== generation || switched()) return;
    const error = uploadError || downloadError;
    retry = error ? Math.min(retry + 1, 7) : 0;
    await updateSyncSummary(error);
    if (Date.now() - lastPrune > 30 * 60 * 1000) {
      lastPrune = Date.now();
      if (await database.syncAssets.count())
        await pruneAssetCache().catch(() => {});
    }
    void hydrateWallpaper();
    window.dispatchEvent(new Event('duoyu-assets-retry'));
  });
  try {
    await running;
  } finally {
    running = undefined;
    passive = false;
    if (session === generation) {
      if (retry)
        schedule(
          Math.max(retryAfter, Math.min(120000, 1000 * 2 ** retry)) +
            Math.random() * 1000,
        );
      else if (syncState.peek().pending || writeDuringSync) schedule(120);
      else schedule(nextPoll, 'idle');
    }
  }
}
function schedule(delay: number, reason: 'idle' | 'focus' | 'force' = 'force') {
  if (!account || syncState.value.needsReload) return;
  clearTimeout(timer);
  const requestedAt = Date.now();
  timer = setTimeout(() => {
    const after =
      reason === 'idle'
        ? Date.now() - (pollMs - 5000)
        : reason === 'focus'
          ? requestedAt
          : 0;
    void syncRound(after).catch((error: unknown) => {
      if (!account || switched()) return;
      updateSync({
        status: '连接异常',
        error: error instanceof Error ? error.message : '同步失败',
      });
      schedule(30000);
    });
  }, delay);
}
export function reloadSyncExtension() {
  browser.runtime.reload();
}
async function chooseAccount(next: Account | null) {
  const selection = ++accountSelection;
  const key = next ? await accountKey(next) : '';
  if (selection !== accountSelection) return false;
  if (key !== activeAccountKey() || key !== pageAccountKey) {
    generation++;
    account = null;
    localStorage.setItem(ACCOUNT_STORAGE_KEY, key);
    location.reload();
    return false;
  }
  account = next;
  return true;
}
export function initializeCloud() {
  return (initialization ??= startCloud().catch((error) => {
    stopCloud();
    throw error;
  }));
}
async function startCloud() {
  // A previous session's success, even one millisecond ago, says nothing
  // about remote edits made after it. Reuse only overlapping startup pulls.
  const requestedAt = Date.now();
  connectAssetTransport(rpc);
  const lifecycle = new AbortController();
  const options = { signal: lifecycle.signal };
  // Account changes must be observed even while startup authentication or the
  // first sync is waiting on the network. Otherwise logout can leave the old
  // account database visible until a manual reload.
  const initialGeneration = generation;
  let sessionChange: Promise<boolean> | undefined;
  const onSession: Parameters<
    typeof browser.storage.session.onChanged.addListener
  >[0] = (changes) => {
    if (AUTH_SESSION_KEY in changes) {
      const next = (changes[AUTH_SESSION_KEY].newValue as any)?.account ?? null;
      sessionChange = chooseAccount(next);
      void sessionChange.then((ok) => {
        if (ok) schedule(0);
      });
    }
  };
  browser.storage.session.onChanged.addListener(onSession);
  detachCloud = () => {
    lifecycle.abort();
    browser.storage.session.onChanged.removeListener?.(onSession);
  };
  window.addEventListener(
    'storage',
    (e) => {
      if (e.key === ACCOUNT_STORAGE_KEY && switched()) {
        stopCloud();
        location.reload();
      }
    },
    options,
  );
  let firstWrite = 0;
  window.addEventListener(
    'duoyu-local-write',
    () => {
      if (running) writeDuringSync = true;
      else if (!retry) {
        const now = Date.now();
        if (!firstWrite || firstWrite + 1000 < now) firstWrite = now;
        schedule(Math.min(150, firstWrite + 1000 - now));
      }
    },
    options,
  );
  window.addEventListener('online', () => schedule(0), options);
  window.addEventListener('focus', () => schedule(0, 'focus'), options);
  window.addEventListener(
    'duoyu-preference-change',
    (e) => {
      const { key, value } = (e as CustomEvent).detail;
      const id =
        key === 'duoyu-dock-order'
          ? 'dockOrder'
          : key.startsWith('duoyu-layout-')
            ? 'layout:' + key.slice(13)
            : undefined;
      if (account && id && !switched())
        void database.preferences.put({ id, value }).catch(() => {});
    },
    options,
  );
  updateSync({
    lastSyncedAt: Number(
      (await database.syncMeta.get('lastSyncedAt'))?.value || 0,
    ),
  });
  try {
    const response = await browser.runtime.sendMessage({
      type: 'duoyu-auth',
      action: 'status',
    });
    if (generation !== initialGeneration) return false;
    // Session events received during startup take priority over the status
    // request, which may have captured an earlier login.
    const selected =
      sessionChange ?? (response?.view && chooseAccount(response.view.account));
    if (selected && !(await selected)) return false;
    if (account && generation === initialGeneration) {
      await syncRound(requestedAt);
      await projectPreferences();
    }
  } catch {
    if (generation === initialGeneration) updateSync({ status: '离线' });
  }
  return true;
}
export async function projectPreferences(receivedCloudState = false) {
  if (!pageAccountKey || switched()) return;
  const modeKey = scopedKey('duoyu-wallpaper-mode');
  const oldWallpaperMode = localStorage.getItem(modeKey);
  const preferences = await database.preferences.toArray();
  if (switched()) return;
  if (receivedCloudState) restoreDesktop(preferences);
  for (const p of preferences) {
    const key =
      p.id === 'dockOrder'
        ? 'duoyu-dock-order'
        : p.id === 'wallpaperMode'
          ? 'duoyu-wallpaper-mode'
          : p.id.startsWith('layout:')
            ? 'duoyu-layout-' + p.id.slice(7)
            : '';
    if (key) {
      if (p.value == null) localStorage.removeItem(scopedKey(key));
      else
        localStorage.setItem(
          scopedKey(key),
          typeof p.value === 'string' ? p.value : JSON.stringify(p.value),
        );
    }
    if (p.id === 'glassMode')
      document.documentElement.dataset.glassMode = String(p.value);
  }
  // Explicit selection is authoritative; a legacy mode can arrive independently.
  const selection = preferences.find(
    (row) => row.id === 'wallpaperSelection',
  )?.value;
  if (typeof selection === 'string') {
    if (selection === 'daily') localStorage.removeItem(modeKey);
    else localStorage.setItem(modeKey, 'custom');
  }
  window.dispatchEvent(new Event('duoyu-sync-preferences'));
  if (oldWallpaperMode !== localStorage.getItem(modeKey)) {
    localStorage.removeItem(scopedKey('duoyu:wallpaper-preview'));
    window.dispatchEvent(new Event('duoyu-wallpaper-change'));
  }
}
export function formatSyncTime(time: number) {
  if (!time) return '';
  const date = new Date(time),
    pad = (v: number) => String(v).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export type CloudBackup = {
  id: string;
  created_at: string;
  entity_count: number;
  revision: string;
};

export async function listCloudBackups(): Promise<CloudBackup[]> {
  const data = await rpc('/api/v1/sync/backups');
  const seen = new Set<string>();
  if (!Array.isArray(data?.backups))
    throw Error('云端备份列表格式错误，请刷新重试');
  for (const row of data.backups) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !row.id ||
      seen.has(row.id) ||
      !validRevision(row.revision) ||
      !Number.isSafeInteger(row.entity_count) ||
      row.entity_count < 0 ||
      typeof row.created_at !== 'string' ||
      !Number.isFinite(Date.parse(row.created_at))
    )
      throw Error('云端备份列表格式错误，请刷新重试');
    seen.add(row.id);
  }
  return data.backups;
}

export async function restoreHead() {
  // Earlier servers ignore the query and return a full v1 snapshot.
  const data = await rpc('/api/v1/sync/snapshot?head=1');
  if (
    data?.schemaVersion !== 1 ||
    !validEpoch(data.epoch) ||
    !validRevision(data?.revision)
  )
    throw Error('云端版本信息不完整，请刷新后重试');
  return { epoch: data.epoch, revision: data.revision };
}

async function verifyBackupOwner(message: string) {
  if (!account && pageAccountKey && !switched()) await initializeCloud();
  if (!account || switched()) throw Error(message);
  return { owner: activeAccountKey(), session: generation };
}

export async function restoreCloudBackup(
  id: string,
  expected: { epoch: string; revision: string },
  requestId: string,
) {
  const { owner, session } = await verifyBackupOwner('请先登录账号');
  await syncNow();
  requireSession(owner, session);
  if (syncState.peek().error) throw Error(syncState.peek().error);
  await navigator.locks.request('duoyu:sync:' + owner, async () => {
    requireSession(owner, session);
    if (await database.syncOutbox.count())
      throw Error('还有未同步的修改，请先完成同步');
    if (await database.syncConflicts.filter((r) => !r.resolvedAt).count())
      throw Error('请先处理同步更改，再恢复备份');
    const device = await deviceId();
    requireSession(owner, session);
    const result = await rpc(
      '/api/v1/sync/backups/' + encodeURIComponent(id) + '/restore',
      'POST',
      { id: requestId, deviceId: device, ...expected },
    );
    if (
      result?.status !== 'applied' ||
      !validReceipt(result) ||
      result.epoch !== expected.epoch ||
      BigInt(result.revision) < BigInt(expected.revision)
    )
      throw Error('无法确认备份是否已恢复，请刷新后重试');
    try {
      await refreshSnapshot(undefined, undefined, result);
      await fetchRemoteConflicts(rpc);
      await updateSyncSummary();
    } catch (error) {
      requireSession(owner, session);
      const message = '云端已恢复，本机尚未更新，联网后请重新同步';
      updateSync({ status: '待同步', error: message });
      schedule(3000);
      throw Error(message, { cause: error });
    }
  });
}

// A settings dialog may close and reopen while the first request is pending.
// All concurrent clicks in this tab share a single snapshot, later clicks
// deliberately create new versions even when there have been no edits.
export function backupCloudNow() {
  if (writingBackup) return writingBackup;
  const task = createCloudBackup().finally(() => {
    if (writingBackup === task) writingBackup = undefined;
  });
  writingBackup = task;
  return task;
}

async function createCloudBackup() {
  const { owner, session } =
    await verifyBackupOwner('请先登录账号再创建云端备份');
  const inFlight = running;
  const boundary =
    (await database.syncOutbox.orderBy('createdAt').last())?.createdAt ?? 0;
  // Even if a background pull is about to finish, do a fresh round after it.
  if (inFlight) await inFlight;
  let remaining = Infinity;
  for (;;) {
    requireSession(owner, session);
    await syncNow();
    requireSession(owner, session);
    if (syncState.peek().error) throw Error(syncState.peek().error);
    const count = await database.syncOutbox
      .where('createdAt')
      .belowOrEqual(boundary)
      .count();
    if (!count) break;
    if (count >= remaining)
      throw Error('部分修改尚未上传，已暂停备份，请稍后重试');
    remaining = count;
  }
  await navigator.locks.request('duoyu:sync:' + owner, async () => {
    requireSession(owner, session);
    if (
      await database.syncOutbox
        .where('createdAt')
        .belowOrEqual(boundary)
        .count()
    )
      throw Error('尚有更改未上传，请先完成同步');
    // Keep the intent in this account's private metadata, including when the
    // tab closes or loses the HTTP response just after the server commits.
    const key = 'manualBackupRequest';
    const [dataset, progress, outstanding] = await database.syncMeta.bulkGet([
      'epoch',
      'cursor',
      key,
    ]);
    const epoch = dataset?.value;
    const cursor = progress?.value;
    if (!validEpoch(epoch) || !validRevision(cursor))
      throw Error('云端版本信息不完整，请先完成同步');
    const previous = outstanding?.value as
      { requestId?: unknown; epoch?: unknown } | undefined;
    let retryId =
      previous?.epoch === epoch &&
      typeof previous.requestId === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(previous.requestId)
        ? previous.requestId
        : undefined;
    for (;;) {
      const requestId = retryId || crypto.randomUUID();
      const body = { requestId, epoch };
      if (!retryId) await database.syncMeta.put({ id: key, value: body });
      requireSession(owner, session);
      const response = await rpc('/api/v1/sync/backups', 'POST', body);
      if (
        !response ||
        typeof response.id !== 'string' ||
        !response.id ||
        !validRevision(response.revision) ||
        (response.requestId !== undefined && response.requestId !== requestId)
      )
        throw Error('无法确认云端备份是否已创建，请先刷新备份列表');
      if (BigInt(response.revision) < BigInt(cursor)) {
        // A prior attempt succeeded, then another edit arrived. Take a fresh
        // snapshot of that edit instead of reporting a stale backup as current.
        if (retryId && response.requestId === retryId) {
          retryId = undefined;
          continue;
        }
        throw Error('云端备份版本落后，请稍后重试');
      }
      requireSession(owner, session);
      await database.syncMeta.delete(key);
      return;
    }
  });
}

import {
  DESKTOP_GRID_COLUMNS,
  LIBRARY_GRID_ROWS,
} from '../library/grid-config';
import { decodeBase64 } from '../../shared/base64';
import { normalizeSize, sizeLimits } from '../library/grid-layout';
import { portableSettings, MAX_BACKUP_BYTES } from './portable-settings';
import { projectPreferences } from './client';
import { switchDesktop } from '../wallpaper/desktops';
import { cleanMemoHtml } from '../memo/markup';
import { collectionColor } from '../../shared/collection-colors';
import {
  database,
  isCurrentDatabaseAccount,
} from '../../shared/storage/database';
import { activeAccountKey, scopedKey } from '../../shared/storage/account';
import {
  prepareAsset,
  storePreparedAsset,
  collectAssets,
  ASSET_PREFIX,
  type PreparedAsset,
} from './assets';
import { rowChanges, type Row } from './model';
import {
  partitionImport,
  finalizeImportQueue,
  batchMessage,
} from './import-batches';
export interface ImportPlan {
  allowBatches: boolean;
  batches: number;
  account: string;
  tables: Record<string, Row[]>;
  assets: PreparedAsset[];
  digest: string;
  alternateDigest: string;
  counts: Record<string, number>;
  display: Record<string, string>;
}
const object = (v: any) => v && typeof v === 'object' && !Array.isArray(v);
function safeTree(v: any, depth = 0) {
  if (depth > 25) throw Error('JSON层级过深');
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (['__proto__', 'prototype', 'constructor'].includes(k))
        throw Error('JSON包含不允许的字段');
      safeTree(x, depth + 1);
    }
  }
}
function array(value: any) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10000)
    throw Error('备份项目数量或格式不正确');
  return value;
}
function ids(rows: Row[]) {
  const map = new Map<string, string>();
  for (const row of rows) {
    if (
      !object(row) ||
      typeof row.id !== 'string' ||
      !row.id ||
      map.has(row.id)
    )
      throw Error('备份包含无效或重复项目ID');
    map.set(row.id, crypto.randomUUID());
  }
  return map;
}
function text(v: any, max: number, fallback = '') {
  return typeof v === 'string' ? v.slice(0, max) : fallback;
}
function url(v: any) {
  if (!v) return '';
  try {
    const u = new URL(v);
    if (!['http:', 'https:'].includes(u.protocol)) throw Error();
    return u.href;
  } catch {
    throw Error('备份包含无效网址');
  }
}
function image(data: string) {
  if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(data))
    throw Error('备份图片格式不支持');
  const separator = data.indexOf(',');
  const header = data.slice(0, separator);
  const body = data.slice(separator + 1);
  try {
    if (body.length > 4 * Math.ceil((20 * 1024 * 1024) / 3)) throw Error();
    const bytes = decodeBase64(body);
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw Error();
    return new Blob([bytes], { type: header.slice(5).split(';')[0] });
  } catch {
    throw Error('备份图片无效或超过20MB');
  }
}
const finite = (v: any, fallback = 0) => (Number.isFinite(v) ? v : fallback);
function requireImportTarget(account: string) {
  if (!isCurrentDatabaseAccount(account))
    throw Error('账号已切换，请在当前账号重新预览备份');
}
type ImportGrid = { id: string; occupied: Set<number> };
function placeAt(item: Row, grid: ImportGrid, x: number, y: number) {
  const { width, height } = item;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    x + width > DESKTOP_GRID_COLUMNS ||
    y + height > LIBRARY_GRID_ROWS
  )
    return false;
  for (let dy = 0; dy < height; dy++)
    for (let dx = 0; dx < width; dx++)
      if (grid.occupied.has((y + dy) * DESKTOP_GRID_COLUMNS + x + dx))
        return false;
  Object.assign(item, { pageId: grid.id, gridX: x, gridY: y });
  for (let dy = 0; dy < height; dy++)
    for (let dx = 0; dx < width; dx++)
      grid.occupied.add((y + dy) * DESKTOP_GRID_COLUMNS + x + dx);
  return true;
}

function placeOnPage(item: Row, grid: ImportGrid) {
  const { width, height } = item;
  if (
    DESKTOP_GRID_COLUMNS * LIBRARY_GRID_ROWS - grid.occupied.size <
    width * height
  )
    return false;
  for (let y = 0; y <= LIBRARY_GRID_ROWS - height; y++)
    for (let x = 0; x <= DESKTOP_GRID_COLUMNS - width; x++)
      if (placeAt(item, grid, x, y)) return true;
  return false;
}

function importedShortcuts(input: unknown) {
  const groups = array(input);
  ids(groups);
  return groups
    .filter((group) => ['wallpaper', 'engines'].includes(group.id))
    .map((group) => {
      const items = array(group.items);
      ids(items);
      return {
        id: group.id,
        items: items.map((item) => ({
          id: item.id,
          name: text(item.name, 200),
          icon: text(item.icon, 4 * 1024 * 1024),
          ...(item.url ? { url: url(item.url) } : {}),
        })),
      };
    });
}

// v1 included the settings toggle in the receipt. Check both old keys so
// an extension upgrade or changing import options cannot bypass deduplication.
// Reuse the UTF-8 buffer and hash sequentially for backups near the size cap.
async function importDigests(content: string) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(content + '\0false');
  const hash = async (input: Uint8Array<ArrayBuffer>) =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', input))]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
  const digest = await hash(bytes);
  bytes.set(encoder.encode('true'), bytes.length - 5);
  const alternateDigest = await hash(bytes.subarray(0, -1));
  return { digest, alternateDigest };
}

export async function planJsonImport(
  content: string,
  includeSettings = false,
  account = activeAccountKey(),
  allowBatches = false,
): Promise<ImportPlan> {
  requireImportTarget(account);
  // A UTF-16 code unit can contribute up to three UTF-8 bytes. Avoid an
  // extra copy for small files; never accept an oversized multi-byte file.
  if (
    content.length > MAX_BACKUP_BYTES ||
    (content.length > MAX_BACKUP_BYTES / 3 &&
      new Blob([content]).size > MAX_BACKUP_BYTES)
  )
    throw Error('JSON文件不能超过50MB');
  let source;
  try {
    source = JSON.parse(content);
  } catch {
    throw Error('文件不是有效JSON');
  }
  safeTree(source);
  if (
    !object(source) ||
    source.format !== 'duoyu-backup' ||
    source.version !== 1 ||
    !object(source.tables)
  )
    throw Error('请选择多鱼导出的JSON备份文件');
  let display: Record<string, string> = {};
  const raw = source.tables,
    tables: Record<string, Row[]> = {
      libraryPages: [],
      libraryItems: [],
      workspaceSpaces: [],
      tabCollections: [],
      shortcuts: [],
      preferences: [],
      wallpapers: [],
    },
    assets: PreparedAsset[] = [];
  const pages = array(raw.libraryPages),
    items = array(raw.libraryItems),
    spaces = array(raw.workspaceSpaces),
    groups = array(raw.tabCollections);
  const pageIds = ids(pages),
    itemIds = ids(items),
    spaceIds = ids(spaces),
    groupIds = ids(groups);
  for (const p of pages)
    tables.libraryPages!.push({
      id: pageIds.get(p.id),
      name: text(p.name, 60, '导入的收藏'),
      icon: text(p.icon, 80, 'Bookmark'),
      order: finite(p.order, tables.libraryPages!.length),
    });
  function importedPage(old: string) {
    if (includeSettings && old === '__dock') return '__dock';
    let id = pageIds.get(old);
    if (!id) {
      id = crypto.randomUUID();
      pageIds.set(old, id);
      tables.libraryPages!.push({
        id,
        name:
          old === 'home'
            ? '导入的首页'
            : old === '__dock'
              ? '导入的Dock'
              : '导入的收藏',
        order: tables.libraryPages!.length,
      });
    }
    return id;
  }
  const dock = new Map<string, string>();
  const sourceKinds = new Map(items.map((item) => [item.id, item.kind]));
  for (const original of items) {
    if (!['link', 'folder', 'widget'].includes(original.kind))
      throw Error('备份项目类型不支持');
    if (
      original.parent &&
      (!itemIds.has(original.parent) ||
        sourceKinds.get(original.parent) !== 'folder' ||
        original.kind !== 'link')
    )
      throw Error('备份文件夹关系不正确');
    const value: Row = {
      id: itemIds.get(original.id),
      kind: original.kind,
      pageId: importedPage(original.pageId || 'default'),
      parent: original.parent ? itemIds.get(original.parent) : '',
      name: text(original.name, 200, '导入的项目'),
      url: url(original.url),
      icon: text(original.icon, 4 * 1024 * 1024),
      order: finite(original.order, tables.libraryItems!.length),
      updatedAt: Date.now(),
    };
    if (original.widgetSize && object(original.widgetSize)) {
      const limits = sizeLimits(original.kind, original.widgetSize);
      limits.maxHeight = Math.min(limits.maxHeight, LIBRARY_GRID_ROWS);
      limits.minHeight = Math.min(limits.minHeight, limits.maxHeight);
      const bounded = (value: unknown, min: number, max: number) =>
        Math.max(min, Math.min(max, Math.round(finite(value, min))));
      value.widgetSize = {
        ...limits,
        width: bounded(
          original.widgetSize.width,
          limits.minWidth,
          limits.maxWidth,
        ),
        height: bounded(
          original.widgetSize.height,
          limits.minHeight,
          limits.maxHeight,
        ),
      };
    }
    const size = normalizeSize(
      finite(original.width, original.kind === 'link' ? 1 : 3),
      finite(original.height, 1),
      original.kind,
      value.widgetSize,
    );
    value.width = size.width;
    value.height = Math.min(LIBRARY_GRID_ROWS, size.height);
    if (value.pageId === '__dock') {
      if (!value.parent) dock.set(original.id, value.id);
    } else if (!value.parent) {
      value.gridX = finite(original.gridX, -1);
      value.gridY = finite(original.gridY, -1);
    }
    if (original.kind === 'widget') {
      if (!['calendar', 'weather', 'note'].includes(original.widget))
        throw Error('备份组件类型不支持');
      value.widget = original.widget;
      value.text = text(original.text, 200000);
    }
    tables.libraryItems!.push(value);
  }
  // Additive import gets dedicated pages and bounded positions, leaving existing
  // cloud items untouched. Overflow creates another imported page.
  const gridsBySource = new Map<string, ImportGrid[]>();
  const importedItems = tables.libraryItems!;
  // Reserve valid cells before packing legacy or colliding positions, even
  // when an unpositioned item appeared first in IndexedDB key order.
  const unplaced = [];
  for (const item of importedItems) {
    if (item.parent || item.pageId === '__dock') continue;
    const sourcePage = item.pageId;
    let grids = gridsBySource.get(sourcePage);
    if (!grids) {
      grids = [{ id: sourcePage, occupied: new Set() }];
      gridsBySource.set(sourcePage, grids);
    }
    if (!placeAt(item, grids[0]!, item.gridX, item.gridY)) unplaced.push(item);
  }
  for (const item of unplaced) {
    const grids = gridsBySource.get(item.pageId)!;
    if (grids.some((grid) => placeOnPage(item, grid))) continue;
    const next = { id: crypto.randomUUID(), occupied: new Set<number>() };
    tables.libraryPages!.push({
      id: next.id,
      name: '导入的收藏（续）',
      order: tables.libraryPages!.length,
    });
    grids.push(next);
    // Dimensions were bounded above, so the item fits an empty page.
    placeOnPage(item, next);
  }
  const byId = new Map(importedItems.map((item) => [item.id, item]));
  for (const item of importedItems) {
    if (item.parent) item.pageId = byId.get(item.parent)!.pageId;
  }
  for (const s of spaces)
    tables.workspaceSpaces!.push({
      id: spaceIds.get(s.id),
      name: text(s.name, 80, '导入的空间'),
      order: finite(s.order, tables.workspaceSpaces!.length),
      ...(s.icon ? { icon: text(s.icon, 80) } : {}),
    });
  function importedSpace(old: string) {
    let id = spaceIds.get(old);
    if (!id) {
      id = crypto.randomUUID();
      spaceIds.set(old, id);
      tables.workspaceSpaces!.push({
        id,
        name: '导入的空间',
        order: tables.workspaceSpaces!.length,
      });
    }
    return id;
  }
  for (const g of groups) {
    const seen = new Set<string>();
    const tabs = array(g.tabs).map((tab: Row, index: number) => {
      if (!object(tab) || typeof tab.id !== 'string' || seen.has(tab.id))
        throw Error('备份标签格式不正确');
      seen.add(tab.id);
      return {
        id: crypto.randomUUID(),
        title: text(tab.title, 500),
        url: url(tab.url),
        icon: text(tab.icon, 4 * 1024 * 1024),
        savedAt: finite(tab.savedAt, Date.now()),
        ...(tab.starred ? { starred: true } : {}),
      };
    });
    tables.tabCollections!.push({
      id: groupIds.get(g.id),
      spaceId: importedSpace(g.spaceId || 'default'),
      ...(g.color ? { color: collectionColor(g.color) } : {}),
      name: text(g.name, 200, '导入的集合'),
      order: finite(g.order, tables.tabCollections!.length),
      updatedAt: Date.now(),
      tabs,
    });
  }
  for (const entry of array(source.assets)) {
    if (!object(entry) || typeof entry.data !== 'string')
      throw Error('备份图片资源格式不正确');
    const asset = await prepareAsset(image(entry.data));
    if (entry.id !== asset.id) throw Error('备份图片校验失败');
    assets.push(asset);
  }
  if (includeSettings) {
    tables.shortcuts = importedShortcuts(raw.shortcuts);
    const settings = portableSettings(
      array(raw.preferences),
      object(source.storage) ? source.storage : {},
      object(source.preferences) ? source.preferences : {},
      pageIds,
      dock,
    );
    tables.preferences = settings.rows;
    display = settings.local;
    for (const w of array(raw.wallpapers)) {
      if (w.id !== 'daily' || !String(w.sourceUrl).startsWith('local:'))
        continue;
      const blob =
        typeof w.blob === 'string' && w.blob.startsWith('data:')
          ? image(w.blob)
          : undefined;
      if (blob) {
        tables.wallpapers!.push({
          id: 'daily',
          sourceUrl: w.sourceUrl,
          blob,
          contentHash: (await prepareAsset(blob)).id,
          ...(typeof w.selection === 'string'
            ? { selection: w.selection }
            : {}),
          savedAt: Date.now(),
        });
        if (!tables.preferences.some((p) => p.id === 'wallpaperMode'))
          tables.preferences.push({ id: 'wallpaperMode', value: 'custom' });
      }
    }
  }
  const required = new Set(collectAssets(tables));
  const included = assets.filter((asset) =>
    required.has(ASSET_PREFIX + asset.id),
  );
  const known = new Set(included.map((asset) => ASSET_PREFIX + asset.id));
  for (const ref of required)
    if (
      !known.has(ref) &&
      !(await database.syncAssets.get(ref.slice(ASSET_PREFIX.length)))
    )
      throw Error('备份缺少图片文件，请在原设备重新导出完整备份');
  const importedMemoPages = array(raw.memoPages);
  const memoPageIds = ids(importedMemoPages);
  tables.memoPages = importedMemoPages.map((page, index) => ({
    id: memoPageIds.get(page.id)!,
    name: text(page.name, 30).trim() || '便签',
    icon: text(page.icon, 80, 'Notes'),
    order: finite(page.order, index),
  }));
  const importedMemos = array(raw.memos);
  const memoIds = ids(importedMemos);
  tables.memos = importedMemos.map((note) => {
    const date = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(new Date(value).getTime());
    if (
      typeof note.title !== 'string' ||
      typeof note.body !== 'string' ||
      !date(note.createdAt) ||
      !date(note.updatedAt) ||
      (note.archivedAt !== null && !date(note.archivedAt))
    )
      throw Error('备份中的便签格式不正确');
    return {
      id: memoIds.get(note.id)!,
      title: note.title,
      body: note.body,
      pageId: memoPageIds.get(note.pageId) || 'wall',
      ...(typeof note.html === 'string'
        ? { html: cleanMemoHtml(note.html) }
        : {}),
      color: ['sand', 'rose', 'sage', 'sky', 'lilac'].includes(note.color)
        ? note.color
        : 'sand',
      x: finite(note.x),
      y: finite(note.y),
      width: Math.max(180, finite(note.width, 264)),
      height: Math.max(140, finite(note.height, 212)),
      layer: finite(note.layer),
      archiveOrder: finite(note.archiveOrder),
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      archivedAt: note.archivedAt,
    };
  });
  const changes = rowChanges(
    Object.fromEntries(
      Object.entries(tables).flatMap(([table, rows]) =>
        rows.map((value) => [
          table + ':' + value.id,
          { table, id: value.id, base: null, value },
        ]),
      ),
    ),
  );
  if (changes.length > 10000)
    throw Error('备份超过账号的 10000 条数据上限，请拆分文件。');
  const batches = partitionImport(changes).length;
  if (batches > 1 && !allowBatches) {
    const error = Error(batchMessage);
    error.name = 'ImportBatchRequired';
    throw error;
  }
  const digests = await importDigests(content);
  requireImportTarget(account);
  return {
    account,
    allowBatches,
    batches,
    tables,
    assets: included,
    display,
    ...digests,
    counts: {
      页面: tables.libraryPages!.length,
      图标与组件: tables.libraryItems!.length,
      空间: tables.workspaceSpaces!.length,
      集合: tables.tabCollections!.length,
      标签: groups.reduce((n, g) => n + (g.tabs?.length || 0), 0),
      ...(importedMemoPages.length
        ? { 便签菜单: importedMemoPages.length }
        : {}),
      ...(importedMemos.length ? { 便签: importedMemos.length } : {}),
      ...(includeSettings
        ? {
            设置: tables.preferences!.length + Object.keys(display).length,
            快捷项: tables.shortcuts!.reduce(
              (sum, group) => sum + group.items.length,
              0,
            ),
          }
        : {}),
      图片: included.length + tables.wallpapers!.length,
    },
  };
}
export async function commitJsonImport(
  plan: ImportPlan,
  confirmedReceipt?: string,
) {
  if (!activeAccountKey()) throw Error('请先登录再导入账号数据');
  requireImportTarget(plan.account);
  try {
    await database.transaction('rw', database.tables, async (transaction) => {
      const keys = [plan.digest, plan.alternateDigest].map(
        (hash) => 'import:' + hash,
      );
      const previous = await database.syncMeta.bulkGet(keys);
      // Compare inside the same transaction that writes the data. If two tabs
      // confirm the same warning, only the first confirmation is still current.
      if (previous.some(Boolean)) {
        const receipt = JSON.stringify(previous);
        if (receipt !== confirmedReceipt)
          throw Object.assign(
            Error('这个文件已经导入过了。再次导入会重复添加已有内容。'),
            {
              name: 'DuplicateImport',
              receipt,
            },
          );
      }
      for (const asset of plan.assets) await storePreparedAsset(asset);
      for (const [table, rows] of Object.entries(plan.tables)) {
        if (!rows.length) continue;
        if (['memoPages', 'libraryPages', 'workspaceSpaces'].includes(table)) {
          const last = await database.table(table).orderBy('order').last();
          const start = (last?.order ?? -1) + 1;
          const pages = [...rows].sort((a, b) => a.order - b.order);
          await database
            .table(table)
            .bulkPut(pages.map((page, i) => ({ ...page, order: start + i })));
        } else await database.table(table).bulkPut(rows);
      }
      await finalizeImportQueue(transaction.idbtrans!, plan.allowBatches);
      const value = crypto.randomUUID();
      await database.syncMeta.bulkPut(keys.map((id) => ({ id, value })));
      requireImportTarget(plan.account);
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === 'QuotaExceededError')
        throw Error('本机存储空间不足，导入未保存，请释放空间后重试', {
          cause: error,
        });
      if (['AbortError', 'TransactionInactiveError'].includes(error.name))
        throw Error('导入中断，数据未保存，请重试', { cause: error });
    }
    throw error;
  }
  // Device display state is a projection, never part of the cloud operation.
  // Report a projection error separately so a committed import isn't retried.
  if (
    plan.tables.preferences?.length ||
    plan.tables.shortcuts?.length ||
    Object.keys(plan.display).length
  ) {
    try {
      requireImportTarget(plan.account);
      for (const [key, value] of Object.entries(plan.display)) {
        if (key === 'duoyu-theme') {
          localStorage.setItem(key, value);
          window.dispatchEvent(new Event('duoyu-theme-change'));
        } else if (key === 'duoyu-device-desktop') switchDesktop(value);
        else localStorage.setItem(scopedKey(key), value);
      }
      await projectPreferences();
      if (
        plan.tables.preferences?.some(
          (p) =>
            p.id.startsWith('wallpaper') || p.id.startsWith('savedWallpaper:'),
        )
      )
        window.dispatchEvent(new Event('duoyu-wallpaper-change'));
    } catch {
      return '数据已导入，当前设备未能应用全部显示设置，请重新打开新标签页。';
    }
  }
}

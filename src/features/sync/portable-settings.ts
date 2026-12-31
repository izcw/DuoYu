import { isSearchEngineId } from '../search/engines';
import type { Row } from './model';

export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

// A new store or preference must opt in. In particular neither sync metadata
// nor an authentication record may travel in a portable backup.
export const backupTables = new Set([
  'libraryPages',
  'libraryItems',
  'workspaceSpaces',
  'tabCollections',
  'memoPages',
  'memos',
  'shortcuts',
  'preferences',
  'wallpapers',
]);
export const legacySettings = ['glassMode', 'searchEngine'];
const known = new Set([
  ...legacySettings,
  'dockOrder',
  'wallpaperResumeDesktop',
  'wallpaperMode',
  'wallpaperSelection',
  'savedWallpaper:store',
  'savedWallpaper:upload',
]);
const desktopId = /^(default|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const selection = /^(daily|upload|cloud:.+|bing:.+|legacy)$/;
const asset = /^duoyu-asset:[0-9a-f]{64}$/;
const dockTools = new Set([
  'duoyu-home',
  'duoyu-workspace',
  'duoyu-memo',
  'duoyu-translate',
]);

export function portablePreference(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    (known.has(id) ||
      (id.startsWith('layout:') && id.length > 7) ||
      (id.startsWith('wallpaperDesktop:') && desktopId.test(id.slice(17))))
  );
}

function order(data: unknown) {
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(data)) return [];
  return [
    ...new Set(data.filter((id): id is string => typeof id === 'string')),
  ];
}

export function portableSettings(
  rows: Row[],
  storage: Row,
  display: Row,
  pages: Map<string, string>,
  dock: Map<string, string>,
) {
  const values = new Map<string, unknown>();
  const local: Record<string, string> = {};
  const desktops = new Set(['default']);
  function add(id: string, value: unknown) {
    if (!portablePreference(id)) return;
    if (id.startsWith('layout:')) {
      const target = pages.get(id.slice(7));
      if (target && (value === 'auto' || value === 'free'))
        values.set('layout:' + target, value);
    } else if (id === 'dockOrder') {
      const ids = order(value)
        .map((key) => (dockTools.has(key) ? key : dock.get(key)))
        .filter(Boolean);
      if (ids.length) values.set(id, ids);
    } else if (id === 'glassMode') {
      if (value === 'real' || value === 'natural' || value === 'soft')
        values.set(id, value);
    } else if (id === 'searchEngine') {
      if (isSearchEngineId(value)) values.set(id, value);
    } else if (id === 'wallpaperMode') {
      if (value === 'daily' || value === 'custom') values.set(id, value);
    } else if (id === 'wallpaperSelection') {
      if (typeof value === 'string' && selection.test(value))
        values.set(id, value);
    } else if (id === 'wallpaperResumeDesktop') {
      if (typeof value === 'string' && desktopId.test(value))
        values.set(id, value);
    } else {
      const v = value as Row;
      if (!v || typeof v.selection !== 'string' || !selection.test(v.selection))
        throw Error('备份中的壁纸选择无效');
      if (id.startsWith('wallpaperDesktop:')) {
        if (
          id !== 'wallpaperDesktop:' + v.id ||
          !Number.isFinite(v.created) ||
          (v.selection === 'legacy' && v.id !== 'default') ||
          (!['legacy', 'daily'].includes(v.selection) && !asset.test(v.asset))
        )
          throw Error('备份中的壁纸桌面无效');
        desktops.add(v.id);
        values.set(id, {
          id: v.id,
          created: v.created,
          selection: v.selection,
          ...(typeof v.name === 'string' && v.name.trim()
            ? { name: v.name.trim().slice(0, 40) }
            : {}),
          ...(typeof v.asset === 'string' && asset.test(v.asset)
            ? { asset: v.asset }
            : {}),
        });
      } else if (v.selection === 'daily') {
        values.set(id, { selection: 'daily' });
      } else {
        if (typeof v.blob !== 'string' || !asset.test(v.blob))
          throw Error('备份中的壁纸图片无效');
        values.set(id, {
          selection: v.selection,
          blob: v.blob,
          contentHash: v.blob.slice('duoyu-asset:'.length),
        });
      }
    }
  }
  // Legacy local values are fallbacks. The transaction snapshot wins.
  for (const key of legacySettings) add(key, storage[key]);
  for (const [key, value] of Object.entries(display)) {
    if (key.startsWith('duoyu-layout-')) add('layout:' + key.slice(13), value);
    if (key === 'duoyu-dock-order') add('dockOrder', value);
    if (key === 'duoyu-wallpaper-mode') add('wallpaperMode', value);
    if (key === 'duoyu-theme' && ['auto', 'light', 'dark'].includes(value))
      local[key] = value;
    if (key === 'duoyu-workspace-view' && ['list', 'grid'].includes(value))
      local[key] = value;
    if (key === 'duoyu-library-page' && pages.has(value))
      local[key] = pages.get(value)!;
  }
  for (const row of rows) if (row) add(row.id, row.value);
  if (!desktops.has(String(values.get('wallpaperResumeDesktop'))))
    values.delete('wallpaperResumeDesktop');
  const active =
    display['duoyu-device-desktop'] ?? values.get('wallpaperResumeDesktop');
  if (typeof active === 'string' && desktops.has(active))
    local['duoyu-device-desktop'] = active;
  const desktopOrder = order(display['duoyu-desktop-order']).filter((id) =>
    desktops.has(id),
  );
  if (desktopOrder.length)
    local['duoyu-desktop-order'] = JSON.stringify(desktopOrder);
  return { rows: Array.from(values, ([id, value]) => ({ id, value })), local };
}

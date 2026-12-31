import { browser } from 'wxt/browser';
import {
  database,
  isCurrentDatabaseAccount,
} from '../../shared/storage/database';
import { activeAccountKey, scopedKey } from '../../shared/storage/account';
import {
  collectAssets,
  getAsset,
  ASSET_PREFIX,
  prepareAsset,
} from '../sync/assets';
import {
  backupTables,
  legacySettings,
  portablePreference,
  MAX_BACKUP_BYTES,
} from '../sync/portable-settings';
function blobData(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function backupDesktop() {
  const account = activeAccountKey();
  const verifyAccount = () => {
    if (!isCurrentDatabaseAccount(account))
      throw Error('账号已切换，请在当前账号重新导出备份');
  };
  verifyAccount();
  const tables: Record<string, unknown[]> = {};
  // Read a consistent snapshot before encoding binary wallpaper data.
  const portableTables = database.tables.filter((table) =>
    backupTables.has(table.name),
  );
  await database.transaction('r', portableTables, async () => {
    await Promise.all(
      portableTables.map(async (table) => {
        tables[table.name] = await table.toArray();
      }),
    );
  });
  tables.preferences = (tables.preferences ?? []).filter((row) =>
    portablePreference((row as { id: string }).id),
  );
  const limitMessage = '备份超过 50 MB，请清理不需要的图片后再导出';
  let encodedBytes = 0;
  function reserveImage(blob: Blob) {
    // Base64 needs four ASCII bytes per three input bytes plus the data URL
    // header. Reject over-budget batches before allocating their strings.
    encodedBytes +=
      4 * Math.ceil(blob.size / 3) + ('data:' + blob.type + ';base64,').length;
    if (encodedBytes > MAX_BACKUP_BYTES) throw Error(limitMessage);
  }
  // The only portable legacy wallpaper is the user's local daily override.
  // A downloaded daily photo is replaceable and takes no space in a backup.
  const wallpapers: Record<string, unknown>[] = [];
  for (const value of tables.wallpapers ?? []) {
    const record = value as Record<string, unknown>;
    if (record.id !== 'daily' || !String(record.sourceUrl).startsWith('local:'))
      continue;
    verifyAccount();
    if (record.blob instanceof Blob) {
      reserveImage(record.blob);
      const { id } = await prepareAsset(record.blob);
      wallpapers.push({
        ...record,
        contentHash: id,
        blob: await blobData(record.blob),
      });
    } else if (
      typeof record.blob === 'string' &&
      record.blob.startsWith('data:image/')
    ) {
      encodedBytes += record.blob.length;
      if (encodedBytes > MAX_BACKUP_BYTES) throw Error(limitMessage);
      wallpapers.push(record);
    } else throw Error('本机壁纸尚未加载完整，请刷新后再导出');
  }
  tables.wallpapers = wallpapers;
  const references = collectAssets({ ...tables, memos: [], memoPages: [] });
  const assets: { id: string; data: string }[] = [];
  // Limit file readers and cold-cache downloads. Don't hand the user a file
  // whose cached image content would fail validation on a different device.
  for (let cursor = 0; cursor < references.length; cursor += 4) {
    verifyAccount();
    const files = await Promise.all(
      references.slice(cursor, cursor + 4).map(async (reference) => ({
        id: reference.slice(ASSET_PREFIX.length),
        blob: await getAsset(reference),
      })),
    );
    verifyAccount();
    for (const file of files) reserveImage(file.blob);
    await Promise.all(
      files.map(async ({ id, blob }) => {
        if ((await prepareAsset(blob)).id !== id)
          throw Error('备份图片校验失败，请重新加载原图再导出');
      }),
    );
    verifyAccount();
    const chunk = await Promise.all(
      files.map(async ({ id, blob }) => ({ id, data: await blobData(blob) })),
    );
    assets.push(...chunk);
  }
  // Explicit preference allowlist: authentication and future secrets must never
  // enter portable backups (or become candidates for cloud synchronization).
  const portableSettings = legacySettings;
  const storage = Object.fromEntries(
    (tables.preferences as { id: string; value: unknown }[])
      .filter((row) => portableSettings.includes(row.id))
      .map((row) => [row.id, row.value]),
  );
  if (!account) {
    const legacy = await browser.storage.local.get(portableSettings);
    for (const key of portableSettings) {
      if (!(key in storage) && key in legacy) storage[key] = legacy[key];
    }
  }
  // Read only portable display preferences. Do not copy startup thumbnails,
  // account markers, or unrelated values belonging to another desktop.
  const preferenceKeys = new Set([
    'duoyu-dock-order',
    'duoyu-desktop-order',
    'duoyu-library-page',
    'duoyu-wallpaper-mode',
    'duoyu-device-desktop',
    'duoyu-theme',
    'duoyu-workspace-view',
  ]);
  const preferences: Record<string, string> = {};
  const keys = Object.keys(localStorage);
  // Older guests used unscoped keys. Current guest preferences take precedence.
  for (const prefix of account ? [scopedKey('')] : ['', scopedKey('')]) {
    for (const key of keys) {
      if (!key.startsWith(prefix + 'duoyu-')) continue;
      const name = key.slice(prefix.length);
      if (name.startsWith('duoyu-layout-') || preferenceKeys.has(name)) {
        const value = localStorage.getItem(key);
        if (value !== null) preferences[name] = value;
      }
    }
  }
  const theme = localStorage.getItem('duoyu-theme');
  if (theme && ['auto', 'light', 'dark'].includes(theme))
    preferences['duoyu-theme'] = theme;
  verifyAccount();
  // Keep version 1 compatible with the original importer. Compact JSON
  // leaves more room for actual records under the same byte limit.
  const blob = new Blob(
    [
      JSON.stringify({
        format: 'duoyu-backup',
        version: 1,
        createdAt: new Date().toISOString(),
        tables,
        assets,
        storage,
        preferences,
      }),
    ],
    { type: 'application/json' },
  );
  if (blob.size > MAX_BACKUP_BYTES) throw Error(limitMessage);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download =
    'duoyu-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

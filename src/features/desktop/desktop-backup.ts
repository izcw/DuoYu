import { browser } from 'wxt/browser';
import {
  database,
  isCurrentDatabaseAccount,
} from '../../shared/storage/database';
import {
  activeAccountKey,
  scopedKey,
} from '../../shared/storage/account';
import { collectAssets, getAsset, ASSET_PREFIX } from '../sync/assets';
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
  const portableTables = database.tables.filter((table) => !table.name.startsWith('sync'));
  await database.transaction('r', portableTables, async () => {
    await Promise.all(portableTables.map(async (table) => {
      tables[table.name] = await table.toArray();
    }));
  });
  tables.wallpapers = await Promise.all(
    (tables.wallpapers || []).map(async (value) => {
      const record = value as Record<string, unknown>;
      return {
        ...record,
        blob:
          record.blob instanceof Blob
            ? await blobData(record.blob)
            : record.blob,
      };
    }),
  );
  const assets = await Promise.all(
    collectAssets({ ...tables, memos: [], memoPages: [] }).map(async (reference) => ({
      id: reference.slice(ASSET_PREFIX.length),
      data: await blobData(await getAsset(reference)),
    })),
  );
  // Explicit preference allowlist: authentication and future secrets must never
  // enter portable backups (or become candidates for cloud synchronization).
  const portableSettings = ['glassMode', 'searchEngine'];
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
    'duoyu-dock-order', 'duoyu-desktop-order', 'duoyu-library-page',
    'duoyu-wallpaper-mode', 'duoyu-device-desktop', 'duoyu-theme', 'duoyu-workspace-view',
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
  verifyAccount();
  const blob = new Blob(
    [
      JSON.stringify(
        {
          format: 'duoyu-backup',
          version: 1,
          createdAt: new Date().toISOString(),
          tables,
          assets,
          storage,
          preferences,
        },
        null,
        2,
      ),
    ],
    { type: 'application/json' },
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download =
    'duoyu-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

import { decodeBase64, encodeBase64 } from '../../shared/base64';
import type { Change, Row } from './model';
import { guestMode } from '../../shared/storage/account';
import { database } from '../../shared/storage/database';
export const ASSET_PREFIX = 'duoyu-asset:';
const imageSignatures = new Map([
  ['image/png', '\x89PNG\r\n\x1a\n'],
  ['image/jpeg', '\xff\xd8'],
  ['image/webp', 'RIFF'],
  ['image/gif', 'GIF'],
]);
const maxImageBytes = 20 * 1024 * 1024;
const active = new Map<string, Promise<Blob>>();
const urls = new Map<string, string>();
let transport:
  | ((
      path: string,
      method?: string,
      body?: unknown,
      binary?: boolean,
      mediaType?: string,
    ) => Promise<any>)
  | undefined;
export function connectAssetTransport(value: typeof transport) {
  transport = value;
}
export async function blobBase64(blob: Blob) {
  return encodeBase64(new Uint8Array(await blob.arrayBuffer()));
}
export interface PreparedAsset {
  id: string;
  blob: Blob;
}
export async function prepareAsset(blob: Blob): Promise<PreparedAsset> {
  if (blob.size > maxImageBytes)
    throw Object.assign(Error('图片不能超过20MB'), { status: 413 });
  if (!imageSignatures.has(blob.type))
    throw Object.assign(Error('图片格式不支持，请使用PNG、JPEG、WebP或GIF'), {
      status: 415,
    });
  const sha = [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
    ),
  ]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
  return { id: sha, blob };
}
// Digest outside IndexedDB transactions. Only IndexedDB operations run here,
// so the caller can include this write in the same transaction as its records.
export async function storePreparedAsset({ id, blob }: PreparedAsset) {
  const saved = await database.syncAssets.get(id);
  await database.syncAssets.put({
    ...saved,
    id,
    blob,
    createdAt: Date.now(),
  });
  return ASSET_PREFIX + id;
}
export async function cacheAsset(blob: Blob) {
  return storePreparedAsset(await prepareAsset(blob));
}
export async function getAsset(reference: string): Promise<Blob> {
  const sha = reference.startsWith(ASSET_PREFIX)
    ? reference.slice(ASSET_PREFIX.length)
    : reference;
  if (!/^[0-9a-f]{64}$/.test(sha)) throw Error('图片引用无效');
  const saved = await database.syncAssets.get(sha);
  if (saved) return saved.blob;
  if (active.has(sha)) return active.get(sha)!;
  const job = (async () => {
    if (guestMode) {
      const response = await fetch(
        new URL(
          '/api/v1/guest-template/assets/' + sha,
          import.meta.env.VITE_SYNC_URL,
        ),
        { credentials: 'omit', signal: AbortSignal.timeout(15000) },
      );
      if (!response.ok) throw Error('模板图片不可用');
      const asset = await prepareAsset(await response.blob());
      if (asset.id !== sha) throw Error('模板图片校验失败');
      await storePreparedAsset(asset);
      return asset.blob;
    }
    if (!transport) throw Error('图片下载服务未就绪');
    const r = await transport('/api/v1/assets/' + sha, 'GET', undefined, true);
    const blob = new Blob([decodeBase64(r.base64)], { type: r.mediaType });
    const digest = [
      ...new Uint8Array(
        await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
      ),
    ]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('');
    if (digest !== sha) throw Error('图片校验失败');
    await cacheAsset(blob);
    await database.syncAssets.update(sha, {
      uploadedEpoch: String(
        (await database.syncMeta.get('epoch'))?.value ?? '',
      ),
    });
    return blob;
  })();
  active.set(sha, job);
  try {
    return await job;
  } finally {
    active.delete(sha);
  }
}
export async function assetObjectUrl(reference: string) {
  if (urls.has(reference)) return urls.get(reference)!;
  const blob = await getAsset(reference);
  if (!urls.has(reference)) urls.set(reference, URL.createObjectURL(blob));
  return urls.get(reference)!;
}
export async function uploadAsset(
  reference: string,
  epoch: string,
  force = false,
) {
  const sha = reference.slice(ASSET_PREFIX.length);
  const saved = await database.syncAssets.get(sha);
  if (!saved) return reference;
  if (
    !force &&
    saved.uploadedEpoch === epoch &&
    saved.uploadedAt &&
    Date.now() - saved.uploadedAt < 5 * 60_000
  )
    return reference;
  if (!transport) throw Error('图片上传服务未就绪');
  // Chrome runtime messaging serializes JSON; Base64 is only used for this IPC
  // bridge. The background decodes it and sends binary bytes over HTTPS.
  await transport(
    '/api/v1/assets/' + sha,
    'POST',
    await blobBase64(saved.blob),
    true,
    saved.blob.type,
  );
  await database.syncAssets.update(sha, {
    uploadedEpoch: epoch,
    uploadedAt: Date.now(),
  });
  return reference;
}
export async function encodeAssets(
  value: any,
  epoch: string,
  upload = true,
): Promise<any> {
  if (value instanceof Blob) {
    const ref = await cacheAsset(value);
    return upload ? uploadAsset(ref, epoch, true) : ref;
  }
  if (typeof value === 'string' && value.startsWith('data:image/')) {
    const ref = await cacheAsset(await (await fetch(value)).blob());
    return upload ? uploadAsset(ref, epoch, true) : ref;
  }
  if (typeof value === 'string' && value.startsWith(ASSET_PREFIX))
    return upload ? uploadAsset(value, epoch) : value;
  if (typeof value === 'string' && value.startsWith('duoyu-icon:')) {
    let p;
    try {
      p = JSON.parse(value.slice(11));
    } catch {
      return value;
    }
    if (upload && p.mode !== 'upload') {
      if (p.image) p.image = '';
    } else if (p.image) p.image = await encodeAssets(p.image, epoch, upload);
    return 'duoyu-icon:' + JSON.stringify(p);
  }
  if (Array.isArray(value))
    return Promise.all(value.map((x) => encodeAssets(x, epoch, upload)));
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      if (v !== undefined)
        result[k] = await encodeAssets(v, epoch, upload && k !== 'base');
    return result;
  }
  return value;
}
async function cacheInlineFavicon(icon: string): Promise<string> {
  // An inline site favicon is optional. An empty icon uses the page URL on each device.
  const type = /^data:([^;,]+)/i.exec(icon)?.[1]?.toLowerCase() ?? '';
  const signature = imageSignatures.get(type);
  if (!signature) return '';
  let blob: Blob;
  try {
    blob = await (await fetch(icon)).blob();
  } catch {
    return ''; // Malformed data URL from the site.
  }
  if (blob.size > maxImageBytes) return '';
  const header = String.fromCharCode(
    ...new Uint8Array(await blob.slice(0, 12).arrayBuffer()),
  );
  if (
    !header.startsWith(signature) ||
    (type === 'image/webp' && header.slice(8) !== 'WEBP')
  )
    return '';
  return cacheAsset(blob.type === type ? blob : blob.slice(0, blob.size, type));
}

function oncePerIcon(task: (key: string) => Promise<string>) {
  const tasks = new Map<string, Promise<string>>();
  return (key: string) => {
    const pending = tasks.get(key);
    if (pending) return pending;
    const result = task(key);
    tasks.set(key, result);
    return result;
  };
}

export function encodeChanges(
  changes: Change[],
  epoch: string,
  shadow?: ReadonlyMap<string, { payload: unknown; deleted: boolean }>,
): Promise<Change[]> {
  // Keep shared work within this operation. A later retry must check the upload lease again.
  const cacheFavicon = oncePerIcon(cacheInlineFavicon);
  const stageFavicon = oncePerIcon((ref) => uploadAsset(ref, epoch));
  async function encodeSavedTab(
    row: Row | null,
    upload: boolean,
    cloudIcon: unknown,
  ) {
    if (!row?.icon || row.icon === cloudIcon) return row;
    let icon = row.icon;
    if (typeof icon === 'string' && /^data:image\//i.test(icon))
      icon = await cacheFavicon(icon);
    if (typeof icon === 'string' && icon.startsWith(ASSET_PREFIX))
      return { ...row, icon: upload ? await stageFavicon(icon) : icon };
    return { ...row, icon: await encodeAssets(icon, epoch, upload) };
  }
  return Promise.all(
    changes.map(async (change) => {
      if (change.table === 'memos' || change.table === 'memoPages')
        return change;
      if (change.table === 'savedTabs') {
        const remote = shadow?.get('savedTabs:' + change.id);
        const cloudIcon = (remote?.payload as Row | undefined)?.icon;
        // The server compares against its exact stored value, including legacy inline icons.
        const base = await encodeSavedTab(change.base, false, cloudIcon);
        // Inline bytes survive deletion in the cloud row; external assets may need staging again.
        const inline =
          typeof cloudIcon === 'string' && /^data:image\//i.test(cloudIcon);
        const value = await encodeSavedTab(
          change.value,
          true,
          remote?.deleted && !inline ? undefined : cloudIcon,
        );
        return { ...change, base, value };
      }
      return encodeAssets(change, epoch);
    }),
  );
}
export function collectAssets(value: unknown): string[] {
  const refs = new Set<string>();
  function visit(v: unknown) {
    if (typeof v === 'string') {
      if (v.startsWith('duoyu-icon:')) {
        try {
          const icon = JSON.parse(v.slice(11));
          if (icon.mode === 'upload') visit(icon.image);
        } catch {}
        return;
      }
      for (const m of v.matchAll(/duoyu-asset:([0-9a-f]{64})/g))
        refs.add(ASSET_PREFIX + m[1]);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object' && !(v instanceof Blob))
      Object.values(v).forEach(visit);
  }
  visit(value);
  return [...refs];
}
/** Retain unsent work/conflicts and a 24h staging lease before freeing caches. */
export async function pruneAssetCache() {
  await database.transaction(
    'rw',
    [
      database.syncAssets,
      database.syncOutbox,
      database.syncConflicts,
      database.syncShadow,
    ],
    async () => {
      if (
        (await database.syncOutbox.count()) ||
        (await database.syncConflicts.toArray()).some((c) => !c.resolvedAt)
      )
        return;
      const refs = new Set(
        collectAssets(
          (await database.syncShadow.toArray()).filter(
            (e) => !e.deleted && e.table !== 'memos' && e.table !== 'memoPages',
          ),
        ),
      );
      for (const asset of await database.syncAssets.toArray()) {
        if (!asset.createdAt) {
          await database.syncAssets.update(asset.id, { createdAt: Date.now() });
          continue;
        }
        const ref = ASSET_PREFIX + asset.id;
        if (!refs.has(ref) && Date.now() - asset.createdAt > 86400000) {
          await database.syncAssets.delete(asset.id);
          const url = urls.get(ref);
          if (url) {
            URL.revokeObjectURL(url);
            urls.delete(ref);
          }
        }
      }
    },
  );
}

import type { Account } from '../../features/auth/config';
import type { Dexie } from 'dexie';

export const ACCOUNT_STORAGE_KEY = 'duoyu-sync-account';
export function activeAccountKey() {
  return localStorage.getItem(ACCOUNT_STORAGE_KEY) || '';
}
// The database and preference namespace belong to one page lifetime.
// A different tab may update the shared marker before this page reloads.
export const pageAccountKey = activeAccountKey();
export const guestMode = !pageAccountKey;
export function assertCurrentPageAccount() {
  if (activeAccountKey() !== pageAccountKey)
    throw Error('账号已切换，请在当前账号重新操作');
}
// A tab can finish a file download or a dialog save after another tab signs
// out. Abort the entire write, including any outbox rows, in its original DB.
export function guardAccountWrites(db: Dexie) {
  db.use({
    stack: 'dbcore',
    name: 'duoyu-account-write-guard',
    level: 2,
    create: (down) => ({
      ...down,
      table(name) {
        const table = down.table(name);
        return {
          ...table,
          mutate(req) {
            if (activeAccountKey() !== pageAccountKey) {
              req.trans.abort();
              throw Error('账号已切换，请在当前账号重新操作');
            }
            if (
              guestMode &&
              !['syncMeta', 'syncAssets'].includes(name) &&
              !(req.trans as IDBTransaction & { guestTemplate?: boolean })
                .guestTemplate
            ) {
              req.trans.abort();
              throw Error('请先登录，再编辑桌面');
            }
            return table.mutate(req);
          },
        };
      },
    }),
  });
}
export function scopedKey(key: string) {
  return pageAccountKey
    ? `account:${pageAccountKey}:${key}`
    : 'guest-template:' + key;
}
export const accountStorage = {
  getItem(key: string) {
    if (activeAccountKey() !== pageAccountKey) return null;
    return localStorage.getItem(scopedKey(key));
  },
  setItem(key: string, value: string) {
    assertCurrentPageAccount();
    localStorage.setItem(scopedKey(key), value);
    window.dispatchEvent(
      new CustomEvent('duoyu-preference-change', { detail: { key, value } }),
    );
  },
  removeItem(key: string) {
    assertCurrentPageAccount();
    localStorage.removeItem(scopedKey(key));
    window.dispatchEvent(
      new CustomEvent('duoyu-preference-change', {
        detail: { key, value: null },
      }),
    );
  },
};

export async function accountKey(a: Account) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(a.issuer + '\0' + a.sub),
  );
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

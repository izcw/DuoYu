import { database } from '../../shared/storage/database';
import {
  assertCurrentPageAccount,
  pageAccountKey,
} from '../../shared/storage/account';

export async function setSyncPreference(id: string, value: unknown) {
  assertCurrentPageAccount();
  if (pageAccountKey) {
    await database.preferences.put({ id, value });
  } else throw Error('请先登录，再修改设置');
}
export async function getSyncPreference(id: string) {
  assertCurrentPageAccount();
  const value = (await database.preferences.get(id))?.value;
  assertCurrentPageAccount();
  return value;
}

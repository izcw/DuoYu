import { liveQuery } from 'dexie';
import { useEffect, useEffectEvent } from 'react';
import { activeAccountKey, pageAccountKey } from '../../shared/storage/account';
import { database, type ShortcutRecord } from '../../shared/storage/database';

/** Follow committed local edits, imports and sync projections in every open tab. */
export function useStoredShortcuts(
  id: ShortcutRecord['id'],
  receive: (items?: ShortcutRecord['items']) => void,
  unavailable?: () => void,
) {
  const onChange = useEffectEvent(receive);
  const onFailure = useEffectEvent(() => unavailable?.());
  useEffect(() => {
    const subscription = liveQuery(() => database.shortcuts.get(id)).subscribe({
      next: (row) => {
        if (activeAccountKey() === pageAccountKey) onChange(row?.items);
      },
      error: onFailure,
    });
    return () => subscription.unsubscribe();
  }, [id]);
}

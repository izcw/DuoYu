import { liveQuery } from 'dexie';
import { useEffect } from 'react';
import {
  accountStorage,
  activeAccountKey,
  pageAccountKey,
} from '../../../shared/storage/account';
import { database } from '../../../shared/storage/database';
import { getSyncPreference } from '../../sync/preferences';
import type { GlassMode } from './renderer';

const cacheKey = 'cache:glass-mode';

function normalizeGlassMode(value: unknown): GlassMode {
  return value === 'natural' || value === 'soft' ? value : 'real';
}

/** Reuse the last confirmed material for this account while IndexedDB opens. */
export async function loadGlassMode(): Promise<GlassMode> {
  try {
    const saved = accountStorage.getItem(cacheKey);
    if (saved === 'real' || saved === 'natural' || saved === 'soft')
      return saved;
  } catch {
    // An unavailable cache must not prevent reading the saved preference.
  }
  try {
    return normalizeGlassMode(await getSyncPreference('glassMode'));
  } catch {
    return 'real';
  }
}

export function useGlassMode() {
  useEffect(() => {
    const subscription = liveQuery(() =>
      database.preferences.get('glassMode'),
    ).subscribe((record) => {
      if (activeAccountKey() !== pageAccountKey) return;
      const mode = normalizeGlassMode(record?.value);
      document.documentElement.dataset.glassMode = mode;
      try {
        if (accountStorage.getItem(cacheKey) !== mode)
          accountStorage.setItem(cacheKey, mode);
      } catch {
        // The material remains usable when the local storage quota is full.
      }
    });
    return () => subscription.unsubscribe();
  }, []);
}

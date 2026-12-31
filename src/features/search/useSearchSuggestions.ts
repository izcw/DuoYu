import { useLayoutEffect, useRef } from 'react';
import { useSignal, type Signal } from '@preact/signals-react';
import { useChange } from '@/shared/react';

import { getCachedResult, resolveSuggestions } from './bing';

export function useSearchSuggestions(
  query: Signal<string>,
  composing: Signal<boolean>,
) {
  const suggestions = useSignal<string[]>([]);
  const related = useSignal(false);
  const loading = useSignal(false);
  const failed = useSignal(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const revision = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function cancel() {
    revision.current++;
    clearTimeout(debounce.current);
    controller.current?.abort();
    loading.value = false;
  }
  useChange([query.value, composing.value] as const, () => {
    cancel();
    const currentRevision = revision.current;
    const text = query.value.trim();
    failed.value = false;
    related.value = false;
    if (!text || composing.value) {
      suggestions.value = [];
      return;
    }
    const cached = getCachedResult(text);
    if (cached) {
      suggestions.value = cached.items;
      related.value = cached.related;
      return;
    }
    const prefix = text.toLocaleLowerCase();
    suggestions.value = suggestions.value.filter((item) =>
      item.toLocaleLowerCase().startsWith(prefix),
    );
    // Display the local option and cached matches immediately. Only debounce network work.
    loading.value = true;
    debounce.current = setTimeout(
      () => void fetchSuggestions(text, currentRevision),
      100,
    );
  });
  async function fetchSuggestions(text: string, currentRevision: number) {
    if (currentRevision !== revision.current) return;
    const request = new AbortController();
    controller.current = request;
    try {
      const result = await resolveSuggestions(text, request.signal);
      if (revision.current !== currentRevision || request.signal.aborted)
        return;
      suggestions.value = result.items;
      related.value = result.related;
    } catch {
      if (revision.current === currentRevision && !request.signal.aborted)
        failed.value = true;
    } finally {
      if (controller.current === request) controller.current = undefined;
      if (revision.current === currentRevision) loading.value = false;
    }
  }
  useLayoutEffect(
    () => () => {
      cancel();
    },
    [],
  );
  return { suggestions, related, loading, failed, cancel };
}

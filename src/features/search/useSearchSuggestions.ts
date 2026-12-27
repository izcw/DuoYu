import { onUnmounted, ref, watch, type Ref } from 'vue';
import { getCachedResult, resolveSuggestions } from './bing';

export function useSearchSuggestions(
  query: Ref<string>,
  composing: Ref<boolean>,
) {
  const suggestions = ref<string[]>([]);
  const related = ref(false);
  const loading = ref(false);
  const failed = ref(false);
  let controller: AbortController | undefined;
  let revision = 0;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    revision++;
    clearTimeout(debounce);
    controller?.abort();
    loading.value = false;
  }
  watch([query, composing], () => {
    cancel();
    const currentRevision = revision;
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
    debounce = setTimeout(
      () => void fetchSuggestions(text, currentRevision),
      100,
    );
  });
  async function fetchSuggestions(text: string, currentRevision: number) {
    if (currentRevision !== revision) return;
    const request = new AbortController();
    controller = request;
    try {
      const result = await resolveSuggestions(text, request.signal);
      if (revision !== currentRevision || request.signal.aborted) return;
      suggestions.value = result.items;
      related.value = result.related;
    } catch {
      if (revision === currentRevision && !request.signal.aborted)
        failed.value = true;
    } finally {
      if (controller === request) controller = undefined;
      if (revision === currentRevision) loading.value = false;
    }
  }
  onUnmounted(cancel);
  return { suggestions, related, loading, failed, cancel };
}

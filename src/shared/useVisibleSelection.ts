import { useSignal } from '@preact/signals-react';
import { useChange } from './react';

/** A bulk command may target only the rows still in the current result set.
 * Window/space changes discard selection, filters only keep the intersection. */
export function useVisibleSelection<Row, Id extends string | number>(
  scope: string | number | undefined,
  rows: readonly Row[],
  visibleKeys: (rows: readonly Row[]) => Iterable<Id>,
) {
  const ids = useSignal<ReadonlySet<Id>>(new Set());

  function clear() {
    if (ids.peek().size) ids.value = new Set();
  }
  function selectAll() {
    ids.value = new Set(visibleKeys(rows));
  }
  function toggle(id: Id | undefined) {
    if (id === undefined) return;
    const next = new Set(ids.peek());
    if (!next.delete(id)) next.add(id);
    ids.value = next;
  }

  useChange([scope, rows] as const, ([current, items], [previous]) => {
    if (previous !== current) return clear();
    const selected = ids.peek();
    if (!selected.size) return;
    const kept = new Set<Id>();
    for (const id of visibleKeys(items)) {
      if (selected.has(id)) kept.add(id);
    }
    if (kept.size !== selected.size) ids.value = kept;
  });
  return { ids, clear, selectAll, toggle };
}

import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useSignal } from '@preact/signals-react';

/** Live inputs for long-lived grid, keyboard and browser subscriptions. */
export function useInput<T>(value: T) {
  const current = useSignal(value);
  useLayoutEffect(() => {
    current.value = value;
  }, [current, value]);
  return current;
}

/** A DOM node can be replaced while a grid or observer remains mounted. */
export function useElement<T extends object>() {
  const element = useSignal<T>();
  const ref = useCallback(
    (node: T | null) => {
      element.value = node ?? undefined;
    },
    [element],
  );
  return useMemo(() => Object.assign(element, { attach: ref }), [element, ref]);
}

/** Run after a committed change, disposing observers before their replacement. */
export function useChange<const T>(
  value: T,
  handler: (
    value: T,
    previous: T,
    cleanup: (dispose: () => void) => void,
  ) => unknown,
  options: { immediate?: boolean } = {},
) {
  const previous = useRef<{ value: T; dispose?: () => void } | null>(null);
  useLayoutEffect(() => {
    const last = previous.current;
    if (
      last &&
      (Object.is(last.value, value) ||
        (Array.isArray(value) &&
          Array.isArray(last.value) &&
          last.value.length === value.length &&
          (last.value as unknown[]).every((item, i) =>
            Object.is(item, value[i]),
          )))
    )
      return;
    last?.dispose?.();
    const entry: NonNullable<typeof previous.current> = { value };
    previous.current = entry;
    if (last || options.immediate) {
      handler(value, last ? last.value : value, (dispose) => {
        entry.dispose = dispose;
      });
    }
  });
  useLayoutEffect(
    () => () => {
      previous.current?.dispose?.();
      previous.current = null;
    },
    [],
  );
}

/** Await the next paint for imperative layout, focus and GridStack operations. */
export function afterLayout<T = void>(callback?: () => T) {
  return new Promise<void>((resolve) =>
    requestAnimationFrame(() => resolve()),
  ).then(() => callback?.());
}

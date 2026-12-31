import { useLayoutEffect, useRef } from 'react';
import { useSignal, type Signal } from '@preact/signals-react';

export function useDockClearance(
  element: Signal<HTMLElement | undefined>,
  side: 'left' | 'right',
) {
  const bottom = useSignal(0);
  const dock = useRef<HTMLElement | null>(undefined);
  const observer = useRef<ResizeObserver | undefined>(undefined);
  function measure() {
    const box = element.value?.getBoundingClientRect();
    const bounds = dock.current?.getBoundingClientRect();
    const overlaps =
      box &&
      bounds &&
      (side === 'left'
        ? box.right + 10 > bounds.left
        : box.left < bounds.right + 10);
    bottom.value = overlaps ? Math.ceil(innerHeight - bounds.top + 8) : 0;
  }
  useLayoutEffect(() => {
    dock.current = document.querySelector<HTMLElement>('.desktop-dock');
    observer.current = new ResizeObserver(measure);
    if (dock.current) observer.current.observe(dock.current);
    if (element.value) observer.current.observe(element.value);
    // The first ResizeObserver delivery runs before paint. Measuring here
    // would force layout part-way through mounting the rest of the desktop.
    observer.current.observe(document.documentElement);

    return () => {
      observer.current?.disconnect();
    };
  }, []);
  return bottom;
}

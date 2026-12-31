import { useLayoutEffect, useRef } from 'react';
import { useSignals } from '@preact/signals-react/runtime';
import { useElement } from '@/shared/react';
import { GridStack } from 'gridstack';
import 'gridstack/dist/gridstack.min.css';

export default function DesktopGrid() {
  useSignals();
  // GridStack owns geometry; React owns widget content. No demo widgets are added.
  const element = useElement<HTMLDivElement>();
  const grid = useRef<GridStack | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (!element.value) return;
    grid.current = GridStack.init(
      { column: 12, cellHeight: 88, margin: 10, minRow: 0, animate: true },
      element.value,
    );
  }, []);
  useLayoutEffect(
    () => () => {
      grid.current?.destroy(false);
    },
    [],
  );
  return (
    <div
      ref={element.attach}
      aria-label="桌面组件"
      className="grid-stack desktop-grid"
    />
  );
}

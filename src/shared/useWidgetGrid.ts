import { useLayoutEffect, useRef } from 'react';
import { type Signal } from '@preact/signals-react';

import { GridStack, type GridItemHTMLElement } from 'gridstack';
import 'gridstack/dist/gridstack.min.css';
import './widget-grid.css';
import { BoundedWidgetEngine } from './BoundedWidgetEngine';

export function useWidgetGrid(
  element: Signal<HTMLElement | undefined>,
  container: Signal<HTMLElement | undefined>,
  options: {
    cellWidth: number;
    cellHeight: number;
    margin?: number | string;
    minColumns?: number;
    maxColumns?: () => number;
    resizable?: boolean;
    immediateDrag?: boolean;
    preserveGaps?: boolean;
    mode?: 'float' | 'top' | 'list';
    dragCancel?: string;
    dragHandle?: string;
    onDragMove?: (event: MouseEvent) => boolean | void;
    minResizeArea?: (el: GridItemHTMLElement) => number;
    fitViewport?: boolean;
    onViewport?: (width: number, height: number) => void;
    fixedGrid?: {
      columns: number;
      rows: number;
      cellWidth?: number;
      cellHeight?: number;
    };
    onDragStart?: (el: GridItemHTMLElement) => void;
    onReady?: (grid: GridStack) => void;
    onStop?: (grid: GridStack) => void;
    onCancel: (grid: GridStack) => void;
    onResize?: (grid: GridStack, el: GridItemHTMLElement) => void;
    onResizeProgress?: (grid: GridStack, el: GridItemHTMLElement) => void;
  },
) {
  const CELL_WIDTH = options.cellWidth;
  const HOLD_DELAY = 300;
  const grid = useRef<GridStack | null | undefined>(undefined);
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const animationFrame = useRef<number | undefined>(undefined);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const heldItem = useRef<HTMLElement | undefined>(undefined);
  const startX = useRef(0);
  const startY = useRef(0);
  const armed = useRef(false);
  const dragging = useRef(false);
  const resizeStart = useRef<
    | {
        el: GridItemHTMLElement;
        x: number;
        y: number;
        width: number;
        height: number;
      }
    | undefined
  >(undefined);
  function constrainResize(event: MouseEvent | TouchEvent) {
    if (!resizeStart.current || !grid.current) return;
    const point = 'touches' in event ? event.touches[0] : event;
    if (!point) return;
    const { el, x, y, width, height } = resizeStart.current;
    const area = options.minResizeArea?.(el) || 1;
    const scale = el.getBoundingClientRect().width / el.offsetWidth || 1;
    const cw = grid.current.cellWidth(),
      ch = grid.current.getCellHeight(true);
    let w = Math.max(1, Math.round((width + (point.clientX - x) / scale) / cw));
    let h = Math.max(
      1,
      Math.round((height + (point.clientY - y) / scale) / ch),
    );
    if (w * h < area) {
      if (h > w || (h === w && height > width)) h = Math.ceil(area / w);
      else w = Math.ceil(area / h);
    }
    // Constrain the library's pixel helper before it paints, not only the saved node.
    GridStack.getDD()
      .resizable(el, 'option', 'minWidth', cw * Math.ceil(area / h))
      .resizable(el, 'option', 'minHeight', ch * Math.ceil(area / w));
  }
  function clearHold() {
    clearTimeout(holdTimer.current);
    heldItem.current?.classList.remove('hold-pending', 'ui-draggable-armed');
    heldItem.current = undefined;
    armed.current = false;
  }
  function mouseDown(event: MouseEvent) {
    // GridStack already implements a 300ms touch hold. Only delay real mouse input;
    // its synthetic touch events and our delayed event must reach the library.
    if (options.immediateDrag || !event.isTrusted || event.button !== 0) return;
    const target = event.target as HTMLElement;
    const card = target.closest<HTMLElement>('.widget-card');
    if (
      !card ||
      target.closest(
        'input,textarea,button:not(.folder-border),a,select,[contenteditable],.ui-resizable-handle',
      )
    )
      return;
    event.stopImmediatePropagation();
    event.preventDefault();
    clearHold();
    const item = card.closest<HTMLElement>('.grid-stack-item')!;
    heldItem.current = item;
    startX.current = event.clientX;
    startY.current = event.clientY;
    item.classList.add('hold-pending');
    holdTimer.current = setTimeout(() => {
      armed.current = true;
      item.classList.remove('hold-pending');
      item.classList.add('ui-draggable-armed');
      card.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          clientX: startX.current,
          clientY: startY.current,
          view: window,
        }),
      );
    }, HOLD_DELAY);
  }
  function mouseMove(event: MouseEvent) {
    if (dragging.current) {
      const merge = options.onDragMove?.(event);
      if (grid.current?.engine instanceof BoundedWidgetEngine)
        grid.current.engine.setMergeHover(merge === true);
    }
    if (
      heldItem.current &&
      !armed.current &&
      Math.hypot(
        event.clientX - startX.current,
        event.clientY - startY.current,
      ) > 8
    )
      clearHold();
  }
  function layout() {
    if (!grid.current || !container.value || !element.value || dragging.current)
      return;
    const { clientWidth, clientHeight } = container.value;
    options.onViewport?.(clientWidth, clientHeight);
    if (options.fixedGrid) {
      const { columns, rows } = options.fixedGrid;
      const cell =
        options.fixedGrid.cellWidth ??
        Math.max(
          1,
          Math.floor(Math.min(clientWidth / columns, clientHeight / rows)),
        );
      element.value.style.width = `${columns * cell}px`;
      element.value.style.flexShrink = '0';
      element.value.style.setProperty('--grid-guide-columns', String(columns));
      element.value.style.setProperty('--grid-guide-rows', String(rows));
      const height = options.fixedGrid.cellHeight ?? cell;
      if (grid.current.getCellHeight() !== height)
        grid.current.cellHeight(height);
      if (options.fitViewport) {
        const scale = Math.min(
          1,
          clientWidth / (columns * cell),
          clientHeight / (rows * height),
        );
        const fitted = Math.max(0.01, scale);
        element.value.style.setProperty('--grid-scale', String(fitted));
        element.value.style.transform = `scale(${fitted})`;
        element.value.style.transformOrigin = 'center center';
        element.value.style.marginBlock = `${-(rows * height * (1 - fitted)) / 2}px`;
      }
      return;
    }
    const columns = Math.max(
      options.minColumns || 1,
      Math.min(
        options.maxColumns?.() ?? 100,
        Math.floor(clientWidth / CELL_WIDTH),
      ),
    );
    element.value.style.width = `${columns * CELL_WIDTH}px`;
    if (grid.current.getColumn() !== columns)
      grid.current.column(columns, 'move');
  }
  const cancelling = useRef(false);
  function cancelDrag() {
    if (cancelling.current) return;
    // An idle grid must not turn a different gesture's blur/unmount into a
    // successful drop. GridStack only needs mouseup once it owns the press.
    if (!armed.current && !dragging.current && !resizeStart.current) {
      clearHold();
      return;
    }
    const moved = dragging.current || !!resizeStart.current;
    // GridStack releases document listeners in its mouseup handler. Ignore
    // stop callbacks during this release and restore *all* displaced cards
    // only after its helper has been removed.
    cancelling.current = true;
    try {
      document.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, button: 0, view: window }),
      );
    } finally {
      cancelling.current = false;
      dragging.current = false;
      resizeStart.current = undefined;
      clearHold();
    }
    if (moved && grid.current && element.value) {
      options.onCancel(grid.current);
      layout();
    }
  }
  function keyDown(event: KeyboardEvent) {
    if (
      event.key === 'Escape' &&
      (heldItem.current || dragging.current || resizeStart.current)
    ) {
      event.preventDefault();
      cancelDrag();
    }
  }
  useLayoutEffect(() => {
    if (!element.value || !container.value) return;
    // Capture before GridStack sees mousedown, so a quick press cannot move cards.
    element.value.addEventListener('mousedown', mouseDown, true);
    grid.current = GridStack.init(
      {
        // onReady registers the React children with their saved positions in
        // one batch. Auto-discovery would bind and then discard every card.
        auto: !options.onReady,
        engineClass: options.fixedGrid ? BoundedWidgetEngine : undefined,
        column: options.fixedGrid?.columns || options.minColumns || 3,
        maxRow: options.fixedGrid?.rows,
        minRow: options.fixedGrid?.rows,
        cellHeight: options.cellHeight,
        margin: options.margin ?? 10,
        animate: false,
        mode: options.mode ?? (options.preserveGaps ? 'float' : 'top'),
        disableResize: !options.resizable,
        resizable: { handles: 'se' },
        draggable: {
          handle: options.dragHandle || '.widget-card',
          scroll: !options.fixedGrid,
          cancel:
            options.dragCancel ??
            'input,textarea,button:not(.folder-border),a,select,.cell-link,.cell-resize',
        },
      },
      element.value,
    );
    if (!grid.current) return;
    grid.current.on('dragstart', (_event, el) => {
      const node = (el as GridItemHTMLElement).gridstackNode;
      if (node && grid.current?.engine instanceof BoundedWidgetEngine)
        grid.current.engine.beginDrag(node);
      dragging.current = true;
      options.onDragStart?.(el as GridItemHTMLElement);
    });
    grid.current.on('drag', (event) => {
      const merge = options.onDragMove?.(event as MouseEvent);
      if (grid.current?.engine instanceof BoundedWidgetEngine)
        grid.current.engine.setMergeHover(merge === true);
    });
    grid.current.on('dragstop', (event) => {
      if (grid.current?.engine instanceof BoundedWidgetEngine)
        grid.current.engine.endDrag();
      if (cancelling.current) return;
      options.onDragMove?.(event as MouseEvent);
      dragging.current = false;
      clearHold();
      if (!options.preserveGaps)
        grid.current?.compact(options.mode === 'list' ? 'list' : 'compact');
      layout();
      options.onStop?.(grid.current!);
    });
    grid.current.on('resizestart', (event, element) => {
      const el = element as GridItemHTMLElement;
      const point = event as MouseEvent;
      resizeStart.current = {
        el,
        x: point.clientX,
        y: point.clientY,
        width: el.offsetWidth,
        height: el.offsetHeight,
      };
      constrainResize(point);
    });
    grid.current.on('resize', (_event, el) => {
      options.onResizeProgress?.(grid.current!, el as GridItemHTMLElement);
    });
    grid.current.on('resizestop', (_event, el) => {
      if (cancelling.current) return;
      resizeStart.current = undefined;
      options.onResize?.(grid.current!, el as GridItemHTMLElement);
      options.onStop?.(grid.current!);
    });
    layout();
    options.onReady?.(grid.current);
    // Paint the restored positions once before enabling animated reordering.
    // Otherwise every card travels from the top-left on the first render.
    animationFrame.current = requestAnimationFrame(() => {
      animationFrame.current = requestAnimationFrame(() => {
        animationFrame.current = undefined;
        grid.current?.setAnimation(true);
      });
    });
    observer.current = new ResizeObserver(layout);
    observer.current.observe(container.value);
    document.addEventListener('mousemove', constrainResize, true);
    document.addEventListener('touchmove', constrainResize, {
      capture: true,
      passive: true,
    });
    document.addEventListener('mousemove', mouseMove, true);
    document.addEventListener('mouseup', clearHold);
    document.addEventListener('keydown', keyDown);
    window.addEventListener('blur', cancelDrag);
    window.addEventListener('pagehide', cancelDrag);
    window.addEventListener('pointercancel', cancelDrag, true);
    window.addEventListener('touchcancel', cancelDrag, true);
  }, []);
  useLayoutEffect(
    () => () => {
      cancelDrag();
      if (animationFrame.current !== undefined)
        cancelAnimationFrame(animationFrame.current);
      observer.current?.disconnect();
      element.value?.removeEventListener('mousedown', mouseDown, true);
      document.removeEventListener('mousemove', constrainResize, true);
      document.removeEventListener('touchmove', constrainResize, true);
      document.removeEventListener('mousemove', mouseMove, true);
      document.removeEventListener('mouseup', clearHold);
      document.removeEventListener('keydown', keyDown);
      window.removeEventListener('blur', cancelDrag);
      window.removeEventListener('pagehide', cancelDrag);
      window.removeEventListener('pointercancel', cancelDrag, true);
      window.removeEventListener('touchcancel', cancelDrag, true);
      grid.current?.destroy(false);
    },
    [],
  );
  return { getGrid: () => grid.current, layout };
}

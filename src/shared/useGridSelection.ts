import { useState, useLayoutEffect, useRef } from 'react';
import { useSignal, type Signal } from '@preact/signals-react';
import { useChange } from '@/shared/react';

import type { GridStack, GridStackNode } from 'gridstack';
import { BoundedWidgetEngine } from './BoundedWidgetEngine';

/** Shared desktop marquee selection and rigid group dragging over the existing grid. */
export function useGridSelection(
  container: Signal<HTMLElement | undefined>,
  element: Signal<HTMLElement | undefined>,
  options: {
    getGrid: () => GridStack | null | undefined;
    disabled: () => boolean;
    save: (grid: GridStack) => Promise<void>;
    error: (message: string) => void;
  },
) {
  const selected = useSignal(new Set<string>());
  const locked = useSignal(false);
  const marquee = useSignal<{
    left: number;
    top: number;
    width: number;
    height: number;
  }>();
  const active = useSignal(false);
  const blocked = useSignal(false);
  const suppressUntil = useRef(0);
  const [pushed] = useState(() => new Set<HTMLElement>());
  function clearPushed() {
    for (const el of pushed) {
      el.style.removeProperty('transform');
      el.classList.remove('grid-selection-pushed');
    }
    pushed.clear();
  }
  const gesture = useRef<
    | {
        kind: 'box' | 'move';
        x: number;
        y: number;
        base: Set<string>;
        nodes: GridStackNode[];
        moved: boolean;
        dx: number;
        dy: number;
      }
    | undefined
  >(undefined);
  function paint() {
    for (const node of options.getGrid()?.engine.nodes || [])
      node.el?.classList.toggle('grid-selected', selected.value.has(node.id!));
  }
  useChange(selected.value, paint);
  function down(event: MouseEvent) {
    if (event.button !== 0 || options.disabled()) return;
    const rect = element.value?.getBoundingClientRect();
    if (
      !rect ||
      event.clientX < rect.left ||
      event.clientX >= rect.right ||
      event.clientY < rect.top ||
      event.clientY >= rect.bottom
    )
      return;
    const target = event.target as HTMLElement;
    if (
      !locked.value &&
      target.closest(
        'input,textarea,select,[contenteditable],.ui-resizable-handle,.cell-resize,.cell-actions,.folder-icon-grid',
      )
    )
      return;
    const tile = target.closest<HTMLElement>('.grid-stack-item');
    const id = tile?.getAttribute('gs-id');
    const extend = event.ctrlKey || event.metaKey || event.shiftKey;
    if (id && extend) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const next = new Set(selected.value);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      selected.value = next;
      locked.value = next.size > 0;
      suppressUntil.current = performance.now() + 500;
      return;
    }
    if (id && locked.value && !selected.value.has(id)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (id && !locked.value) {
      clear();
      return; // Single-card dragging remains owned by GridStack.
    }
    if (!id && target.closest('button,a')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    gesture.current = {
      kind: id ? 'move' : 'box',
      x: event.clientX,
      y: event.clientY,
      base: extend ? new Set(selected.value) : new Set(),
      nodes: (options.getGrid()?.engine.nodes || []).filter((n) =>
        selected.value.has(n.id!),
      ),
      moved: false,
      dx: 0,
      dy: 0,
    };
    if (!id && !extend) clear();
  }
  function move(event: MouseEvent) {
    if (!gesture.current) return;
    if (
      !gesture.current.moved &&
      Math.hypot(
        event.clientX - gesture.current.x,
        event.clientY - gesture.current.y,
      ) < 4
    )
      return;
    gesture.current.moved = true;
    active.value = true;
    event.preventDefault();
    event.stopImmediatePropagation();
    const grid = options.getGrid();
    if (!grid || !element.value) return;
    if (gesture.current.kind === 'box') {
      const bounds = container.value!.getBoundingClientRect();
      const x = Math.max(bounds.left, Math.min(event.clientX, bounds.right));
      const y = Math.max(bounds.top, Math.min(event.clientY, bounds.bottom));
      const rect = {
        left: Math.min(x, gesture.current.x),
        top: Math.min(y, gesture.current.y),
        width: Math.abs(x - gesture.current.x),
        height: Math.abs(y - gesture.current.y),
      };
      marquee.value = rect;
      const next = new Set(gesture.current.base);
      for (const node of grid.engine.nodes) {
        const r = node.el
          ?.querySelector('.widget-card')
          ?.getBoundingClientRect();
        if (
          r &&
          r.right > rect.left &&
          r.left < rect.left + rect.width &&
          r.bottom > rect.top &&
          r.top < rect.top + rect.height
        )
          next.add(node.id!);
      }
      selected.value = next;
      locked.value = next.size > 0;
    } else {
      const nodes = gesture.current.nodes;
      const scale =
        element.value.getBoundingClientRect().width /
          element.value.offsetWidth || 1;
      const cw = grid.cellWidth(),
        ch = grid.getCellHeight(true);
      const minX = Math.min(...nodes.map((n) => n.x!)),
        maxX = Math.max(...nodes.map((n) => n.x! + n.w!));
      const minY = Math.min(...nodes.map((n) => n.y!)),
        maxY = Math.max(...nodes.map((n) => n.y! + n.h!));
      const px = Math.max(
        -minX * cw,
        Math.min(
          (event.clientX - gesture.current.x) / scale,
          (grid.getColumn() - maxX) * cw,
        ),
      );
      const py = Math.max(
        -minY * ch,
        Math.min(
          (event.clientY - gesture.current.y) / scale,
          (grid.opts.maxRow! - maxY) * ch,
        ),
      );
      gesture.current.dx = Math.round(px / cw);
      gesture.current.dy = Math.round(py / ch);
      const nextPushed = new Set<HTMLElement>();
      blocked.value = !(grid.engine as BoundedWidgetEngine).moveSelection(
        selected.value,
        gesture.current.dx,
        gesture.current.dy,
        false,
        (plan) => {
          for (const [node, target] of plan) {
            if (selected.value.has(node.id!) || !node.el) continue;
            const x = (target.x - node.x!) * cw;
            const y = (target.y - node.y!) * ch;
            if (!x && !y) continue;
            node.el.classList.add('grid-selection-pushed');
            node.el.style.setProperty('transform', `translate(${x}px, ${y}px)`);
            nextPushed.add(node.el);
          }
        },
      );
      for (const el of pushed) {
        if (nextPushed.has(el)) continue;
        el.style.removeProperty('transform');
        el.classList.remove('grid-selection-pushed');
      }
      pushed.clear();
      for (const el of nextPushed) pushed.add(el);
      element.value.classList.add('grid-guides-visible');
      for (const n of nodes) {
        n.el?.classList.add('grid-selection-dragging');
        n.el?.classList.toggle('grid-selection-blocked', blocked.value);
        n.el?.style.setProperty(
          'transform',
          'translate(' + px + 'px,' + py + 'px)',
        );
      }
    }
  }
  function clearPreview() {
    clearPushed();
    for (const n of gesture.current?.nodes || []) {
      n.el?.classList.remove(
        'grid-selection-dragging',
        'grid-selection-blocked',
      );
      n.el?.style.removeProperty('transform');
    }
    element.value?.classList.remove('grid-guides-visible');
    marquee.value = undefined;
    active.value = false;
    blocked.value = false;
  }
  function finish(event?: MouseEvent, cancel = false) {
    if (!gesture.current) return;
    const current = gesture.current;
    if (current.moved) {
      event?.preventDefault();
      event?.stopImmediatePropagation();
      suppressUntil.current = performance.now() + 500;
    }
    // Commit grid coordinates and remove preview transforms in one layout pass,
    // so drop never animates from the cards' old grid coordinates.
    const settling = new Map<HTMLElement, string>();
    if (current.kind === 'move') {
      for (const el of [
        ...pushed,
        ...current.nodes.flatMap((n) => (n.el ? [n.el] : [])),
      ]) {
        settling.set(el, el.style.transition);
        el.style.transition = 'none';
      }
    }
    if (!cancel && current.kind === 'move' && current.moved) {
      const grid = options.getGrid();
      if (
        grid &&
        (grid.engine as BoundedWidgetEngine).moveSelection(
          selected.value,
          current.dx,
          current.dy,
        )
      )
        void options.save(grid);
    }
    if (current.kind === 'move' && current.moved) clear();
    clearPreview();
    gesture.current = undefined;
    if (settling.size) {
      void element.value?.offsetHeight;
      for (const [el, transition] of settling) {
        if (transition) el.style.transition = transition;
        else el.style.removeProperty('transition');
      }
    }
  }
  const up = (event: MouseEvent) => finish(event);
  const cancel = () => finish(undefined, true);
  function loseFocus() {
    cancel();
    clear();
  }
  function visibilityChanged() {
    if (document.hidden) loseFocus();
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (!gesture.current && !selected.value.size && !locked.value) return;
      event.preventDefault();
      cancel();
      clear();
    } else if (
      locked.value &&
      container.value?.contains(event.target as Node)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  function click(event: MouseEvent) {
    if (locked.value || performance.now() < suppressUntil.current) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  function clear() {
    locked.value = false;
    selected.value = new Set();
    paint();
  }
  function refresh() {
    if (gesture.current) cancel();
    const ids = new Set(options.getGrid()?.engine.nodes.map((n) => n.id!));
    selected.value = new Set([...selected.value].filter((id) => ids.has(id)));
    if (!selected.value.size) locked.value = false;
    paint();
  }
  function blockAction(event: Event) {
    if (!locked.value) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function blockPointer(event: PointerEvent) {
    if (locked.value) event.stopImmediatePropagation();
  }
  useLayoutEffect(() => {
    container.value?.addEventListener('pointerdown', blockPointer, true);
    container.value?.addEventListener('contextmenu', blockAction, true);
    container.value?.addEventListener('dragstart', blockAction, true);
    container.value?.addEventListener('dblclick', blockAction, true);
    container.value?.addEventListener('mousedown', down, true);
    container.value?.addEventListener('click', click, true);
    document.addEventListener('mousemove', move, true);
    document.addEventListener('mouseup', up, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('blur', loseFocus);
    document.addEventListener('visibilitychange', visibilityChanged);

    return () => {
      cancel();
      container.value?.removeEventListener('pointerdown', blockPointer, true);
      container.value?.removeEventListener('contextmenu', blockAction, true);
      container.value?.removeEventListener('dragstart', blockAction, true);
      container.value?.removeEventListener('dblclick', blockAction, true);
      container.value?.removeEventListener('mousedown', down, true);
      container.value?.removeEventListener('click', click, true);
      document.removeEventListener('mousemove', move, true);
      document.removeEventListener('mouseup', up, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', loseFocus);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, []);
  return { selected, marquee, active, locked, refresh, clear };
}

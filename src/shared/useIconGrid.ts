import { useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';

import { database, type WidgetLayoutRecord } from './storage/database';
import type { WidgetLink } from '../features/desktop/widget-links';

export function useIconGrid(options: {
  groups: { id: string; title: string; links: WidgetLink[] }[];
  storageKey: WidgetLayoutRecord['id'];
  root: string;
  columns: number;
  rows: number;
}) {
  const defaults = options.groups;
  const capacity = options.columns * options.rows;
  const cards = useSignal(
    defaults.map((group) => ({ ...group, links: [...group.links] })),
  );
  const linkDrag = useSignal<{
    pointerId: number;
    groupId: string;
    link: WidgetLink;
    x: number;
    y: number;
    startX: number;
    startY: number;
    active: boolean;
  }>();
  const dropTarget = useSignal<{ groupId: string; index: number }>();
  const notice = useSignal('');
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const queue = useRef(Promise.resolve());
  const ready = useSignal(false);
  const original = useRef<typeof cards.value | undefined>(undefined);
  function message(text: string) {
    notice.value = text;
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => (notice.value = ''), 2500);
  }
  function save() {
    const groups = cards.value.map((group) => ({
      id: group.id,
      linkIds: group.links.map((link) => link.id),
    }));
    queue.current = queue.current
      .then(async () => {
        await database.widgetLayouts.put({ id: options.storageKey, groups });
      })
      .catch(() => message('保存失败，当前排列仅在本页生效'));
  }
  function startLinkDrag(
    event: PointerEvent,
    groupId: string,
    link: WidgetLink,
  ) {
    if (!ready.value || event.button !== 0 || !event.isPrimary) return;
    original.current = cards.value.map((group) => ({
      ...group,
      links: [...group.links],
    }));
    linkDrag.value = {
      pointerId: event.pointerId,
      groupId,
      link,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
  }
  function move(event: PointerEvent) {
    const drag = linkDrag.value;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (
      !drag.active &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6
    )
      return;
    if (!drag.active)
      document
        .querySelector<HTMLElement>(options.root)
        ?.setPointerCapture(event.pointerId);
    drag.active = true;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (event.cancelable) event.preventDefault();
    // Hit-test fixed grid cells, not the icons currently moving through them.
    const grids = Array.from(
      document.querySelectorAll<HTMLElement>(
        `${options.root} [data-link-group]`,
      ),
    );
    const target = grids.find((grid) => {
      const box = grid.getBoundingClientRect();
      return (
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      );
    });
    dropTarget.value = undefined;
    if (!target) return;
    const box = target.getBoundingClientRect();
    const style = getComputedStyle(target);
    const gapX = parseFloat(style.columnGap) || 0,
      gapY = parseFloat(style.rowGap) || 0;
    const col = Math.min(
      options.columns - 1,
      Math.max(
        0,
        Math.floor(
          (event.clientX - box.left) / ((box.width + gapX) / options.columns),
        ),
      ),
    );
    const row = Math.min(
      options.rows - 1,
      Math.max(
        0,
        Math.floor(
          (event.clientY - box.top) / ((box.height + gapY) / options.rows),
        ),
      ),
    );
    const index = row * options.columns + col;
    const destination = cards.value.find(
      (group) => group.id === target.dataset.linkGroup,
    );
    const source = cards.value.find((group) =>
      group.links.some((link) => link.id === drag.link.id),
    );
    if (!source || !destination) return;
    dropTarget.value = { groupId: destination.id, index };
    if (source !== destination && destination.links.length >= capacity) return;
    const from = source.links.findIndex((link) => link.id === drag.link.id);
    const to = Math.min(
      index,
      destination.links.length - (source === destination ? 1 : 0),
    );
    if (source === destination && from === to) return;
    const [link] = source.links.splice(from, 1);
    destination.links.splice(to, 0, link!);
  }
  function cancel() {
    if (original.current) cards.value = original.current;
    original.current = undefined;
    linkDrag.value = undefined;
    dropTarget.value = undefined;
  }
  const suppressUntil = useRef(0);
  function up(event: PointerEvent) {
    const drag = linkDrag.value;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.active) {
      suppressUntil.current = performance.now() + 400;
      const destination = cards.value.find(
        (group) => group.id === dropTarget.value?.groupId,
      );
      if (
        destination &&
        dropTarget.value &&
        destination.links.some((link) => link.id === drag.link.id)
      ) {
        original.current = undefined;
        save();
      } else if (destination && destination.links.length >= capacity) {
        message(`这张卡片已满，最多放置 ${capacity} 个图标`);
      }
    }
    cancel();
  }
  function click(event: MouseEvent) {
    if (performance.now() < suppressUntil.current) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressUntil.current = 0;
    }
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape' && linkDrag.value) {
      if (linkDrag.value.active)
        suppressUntil.current = performance.now() + 400;
      cancel();
    }
  }
  useLayoutEffect(() => {
    void (async () => {
      document.addEventListener('pointermove', move, { passive: false });
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', cancel);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key);
      window.addEventListener('blur', cancel);
      try {
        const stored = await database.widgetLayouts.get(options.storageKey);
        if (stored) {
          const all = new Map(
            defaults
              .flatMap((group) => group.links)
              .map((link) => [link.id, link]),
          );
          const used = new Set<string>();
          cards.value = cards.value.map((group) => ({
            ...group,
            links: (
              stored.groups.find((entry) => entry.id === group.id)?.linkIds ??
              []
            )
              .flatMap((id) => {
                const link = all.get(id);
                if (!link || used.has(id)) return [];
                used.add(id);
                return [link];
              })
              .slice(0, capacity),
          }));
          for (const group of defaults)
            for (const link of group.links)
              if (!used.has(link.id)) {
                const destination =
                  cards.value.find(
                    (item) =>
                      item.id === group.id && item.links.length < capacity,
                  ) ?? cards.value.find((item) => item.links.length < capacity);
                destination?.links.push(link);
              }
        }
      } catch {
        message('无法读取本地布局，已使用默认排列');
      } finally {
        ready.value = true;
      }
    })();
    return () => {
      clearTimeout(noticeTimer.current);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('blur', cancel);
    };
  }, []);
  return {
    cards,
    ready,
    linkDrag,
    dropTarget,
    notice,
    startLinkDrag,
    cancelDrag: key,
  };
}

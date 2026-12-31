import { useMouseDrag } from '../../shared/useDragSession';
import { useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useInput } from '@/shared/react';
import './FolderPreviewIcons.css';
import { guestMode } from '../../shared/storage/account';
import ReorderTransition from '../../shared/components/base/ReorderTransition';
import { useDragLanding } from '../../shared/drag-landing';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon';
import { database, type LibraryItem } from '../../shared/storage/database';
import { FOLDER_ICON_SIZE } from './grid-config';
import { beginFolderDrag, folderDragItemId, folderSlot } from './page-drag';

type Props = {
  folderId: string;
  items: LibraryItem[];
  columns: number;
  rows: number;
  disabled?: boolean;
  onOpen?: (item: LibraryItem) => void;
  onError?: (message: string) => void;
};
export default function FolderPreviewIcons(props: Props) {
  useSignals();
  const itemsInput = useInput(props.items);
  const columnsInput = useInput(props.columns);
  const rowsInput = useInput(props.rows);
  const disabledInput = useInput(props.disabled);
  const trackMouse = useMouseDrag();
  const suppressUntil = useRef(0);
  async function reorder(item: LibraryItem, target: string) {
    try {
      await database.transaction('rw', database.libraryItems, async () => {
        const items = (
          await database.libraryItems
            .where('parent')
            .equals(item.parent)
            .sortBy('order')
        ).filter((i) => i.pageId === item.pageId);
        const from = items.findIndex((i) => i.id === item.id),
          to = items.findIndex((i) => i.id === target);
        if (from < 0 || to < 0 || from === to) return;
        items.splice(to, 0, items.splice(from, 1)[0]!);
        for (const [index, entry] of items.entries())
          if (entry.order !== index)
            await database.libraryItems.update(entry.id, {
              order: index,
              updatedAt: Date.now(),
            });
      });
    } catch {
      props.onError?.('文件夹排序保存失败，请重试');
    }
  }
  const landing = useDragLanding();
  const movingId = useSignal('');
  const order = useSignal<string[]>([]);
  const visible = useComputed(() => {
    const icons = itemsInput.value.slice(
      0,
      columnsInput.value * rowsInput.value,
    );
    return movingId.value
      ? order.value.flatMap((id) => icons.filter((icon) => icon.id === id))
      : icons;
  });
  function press(event: React.MouseEvent, item: LibraryItem) {
    if (
      guestMode ||
      disabledInput.value ||
      event.button !== 0 ||
      landing.committing
    )
      return;
    const icon = event.currentTarget as HTMLElement;
    const first = icon.getBoundingClientRect();
    const grab = {
      x: event.clientX - first.left,
      y: event.clientY - first.top,
    };
    const boundary = icon.closest('.cell-panel')!.getBoundingClientRect();
    const slots = Array.from(
      icon.parentElement!.querySelectorAll<HTMLElement>('[data-folder-item]'),
      (el) => {
        const rect = el.getBoundingClientRect();
        return {
          id: el.dataset.folderItem!,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      },
    );
    let target = item.id;
    function move(e: MouseEvent) {
      if (!movingId.value) {
        landing.capture(
          event,
          icon,
          '[data-folder-item="' + CSS.escape(item.id) + '"]',
        );
        order.value = slots.map((slot) => slot.id);
        movingId.value = item.id;
        suppressUntil.current = Infinity;
      }
      if (
        e.clientX < boundary.left ||
        e.clientX > boundary.right ||
        e.clientY < boundary.top ||
        e.clientY > boundary.bottom
      ) {
        stop();
        beginFolderDrag(
          item.id,
          item.pageId || 'default',
          icon,
          e,
          item.parent,
          grab,
        );
        return;
      }
      landing.track(e);
      const distance = (slot: (typeof slots)[number]) =>
        Math.hypot(slot.x - e.clientX, slot.y - e.clientY);
      const closest = slots.reduce((a, b) =>
        distance(a) <= distance(b) ? a : b,
      );
      if (target === closest.id) return;
      target = closest.id;
      const next = slots.map((s) => s.id).filter((id) => id !== item.id);
      next.splice(slots.indexOf(closest), 0, item.id);
      order.value = next;
    }
    function release(e: MouseEvent) {
      if (!movingId.value) return;
      landing.track(e);
      void landing.commit(
        () => reorder(item, target),
        reset,
        async () => {},
      );
    }
    function reset() {
      movingId.value = '';
      suppressUntil.current = performance.now() + 400;
    }
    function cancel() {
      if (movingId.value) reset();
      landing.dispose();
    }
    const stop = trackMouse(event, { move, release, cancel, capture: true });
  }
  function open(item: LibraryItem) {
    if (!disabledInput.value && performance.now() >= suppressUntil.current)
      props.onOpen?.(item);
  }
  const slot =
    folderSlot.value?.folder === props.folderId
      ? folderSlot.value.index
      : undefined;
  const icons =
    slot === undefined
      ? visible.value
      : visible.value
          .filter((icon) => icon.id !== folderDragItemId.value)
          .slice(0, props.rows * props.columns - 1);
  return (
    <ReorderTransition
      className="preview-icons"
      data-folder-preview={props.folderId}
      data-count={props.items.length}
      data-disabled={!!props.disabled}
      style={{
        gridTemplateColumns: 'repeat(' + props.columns + ',minmax(0,1fr))',
        gridTemplateRows: 'repeat(' + props.rows + ',minmax(0,1fr))',
        '--folder-icon-size': FOLDER_ICON_SIZE + 'px',
      }}
    >
      {slot !== undefined && (
        <span
          key="drop"
          aria-hidden
          className="folder-slot"
          style={{
            gridColumn: (slot % props.columns) + 1,
            gridRow: Math.floor(slot / props.columns) + 1,
          }}
        />
      )}
      {icons.map((item) => (
        <button
          key={item.id}
          data-folder-item={item.id}
          aria-label={'打开收藏 ' + item.name}
          className="folder-icon cell-icon glass-interaction-target"
          style={{
            visibility:
              folderDragItemId.value === item.id || movingId.value === item.id
                ? 'hidden'
                : undefined,
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onMouseDown={(event) => {
            event.stopPropagation();
            press(event, item);
          }}
          onDragStart={(event) => {
            event.preventDefault();
          }}
          onClick={(event) => {
            event.stopPropagation();
            open(item);
          }}
        >
          <WorkspaceFavicon
            src={item.icon}
            pageUrl={item.url}
            title={item.name}
          />
        </button>
      ))}
    </ReorderTransition>
  );
}

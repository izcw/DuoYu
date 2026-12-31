import { useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './FolderIconGrid.css';
import { accountDrag } from '../auth/edit-access';
import { guestMode } from '../../shared/storage/account';
import { beginFolderDrag, folderDragItemId } from './page-drag';
import type { GridItemHTMLElement } from 'gridstack';
import { FOLDER_ICON_SIZE } from './grid-config';
import type { GridStack } from 'gridstack';
import { useWidgetGrid } from '../../shared/useWidgetGrid';
import { database, type LibraryItem } from '../../shared/storage/database';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon';

type Props = {
  items: LibraryItem[];
  columns: number;
  rows: number;
  page?: number;
  labels?: boolean;
  disabled?: boolean;
  onOpen?: (item: LibraryItem) => void;
  onError?: (message: string) => void;
  onEscape?: () => void;
  onContextMenu?: (event: React.MouseEvent, item: LibraryItem) => void;
};
export default function FolderIconGrid(props: Props) {
  useSignals();
  const pageInput = useInput(props.page ?? 0);
  const columnsInput = useInput(props.columns);
  const labelsInput = useInput(props.labels);
  const itemsInput = useInput(props.items);
  const rowsInput = useInput(props.rows);
  const disabledInput = useInput(props.disabled);
  const container = useElement<HTMLElement>();
  const element = useElement<HTMLElement>();
  // Keep the same page boundaries when a dialog wraps into fewer columns.
  const available = useSignal(columnsInput.value);
  const columns = useComputed(() =>
    labelsInput.value
      ? Math.min(columnsInput.value, available.value)
      : columnsInput.value,
  );
  const rows = useComputed(() => {
    const count = Math.min(
      itemsInput.value.length,
      rowsInput.value * columnsInput.value,
    );
    return labelsInput.value
      ? Math.max(1, Math.ceil(count / columns.value))
      : rowsInput.value;
  });
  const visible = useComputed(() =>
    itemsInput.value.slice(
      pageInput.value * columnsInput.value * rowsInput.value,
      (pageInput.value + 1) * columnsInput.value * rowsInput.value,
    ),
  );
  const suppressUntil = useRef(0);
  const syncing = useRef(false);
  const moving = useRef(false);
  const dragged = useRef<GridItemHTMLElement | undefined>(undefined);
  const detached = useRef(false);
  const dragBoundary = useRef<DOMRect | undefined>(undefined);
  function sync(grid: GridStack) {
    if (moving.current) return;
    syncing.current = true;
    grid.batchUpdate();
    grid.removeAll(false, false);
    grid.opts.maxRow = rows.value;
    grid.opts.minRow = rows.value;
    grid.engine.maxRow = rows.value;
    grid.column(columns.value, 'none');
    const cards = new Map<string, HTMLElement>();
    for (const el of element.value?.children ?? []) {
      if (el instanceof HTMLElement && el.dataset.folderItem)
        cards.set(el.dataset.folderItem, el);
    }
    for (const [index, item] of visible.value.entries()) {
      const el = cards.get(item.id);
      if (el)
        grid.makeWidget(el, {
          id: item.id,
          x: index % columns.value,
          y: Math.floor(index / columns.value),
          w: 1,
          h: 1,
          noResize: true,
        });
    }
    grid.batchUpdate(false);
    grid.enableMove(!guestMode && !disabledInput.value);
    syncing.current = false;
  }
  async function save(grid: GridStack) {
    if (syncing.current || disabledInput.value) return;
    const ids = [...grid.engine.nodes]
      .sort((a, b) => a.y! - b.y! || a.x! - b.x!)
      .map((n) => n.id!);
    try {
      await database.transaction('rw', database.libraryItems, async () => {
        const source = itemsInput.value[0];
        if (!source) return;
        const all = (
          await database.libraryItems
            .where('parent')
            .equals(source.parent)
            .sortBy('order')
        ).filter((item) => item.pageId === source.pageId);
        const visibleIds = new Set(ids);
        const positions = all
          .map((item, index) => (visibleIds.has(item.id) ? index : -1))
          .filter((index) => index >= 0);
        if (positions.length !== ids.length)
          throw new Error('文件夹内容已更新，请重新拖拽');
        // Preserve sparse orders on other pages and avoid syncing unchanged siblings.
        const before = new Map(all.map((entry) => [entry.id, entry]));
        const ordered = all.map((entry) => entry.id);
        for (const [index, id] of ids.entries())
          ordered[positions[index]!] = id;
        const tied = all.some(
          (entry, i) => i > 0 && all[i - 1]?.order === entry.order,
        );
        const updatedAt = Date.now();
        for (const [index, id] of ordered.entries()) {
          const order = tied ? index : all[index]!.order;
          if (before.get(id)?.order === order) continue;
          await database.libraryItems.update(id, {
            order,
            gridX: undefined,
            gridY: undefined,
            updatedAt,
          });
        }
      });
    } catch {
      props.onError?.('文件夹排序保存失败，请重试');
      sync(grid);
    }
  }
  function trackDrag(event: MouseEvent) {
    if (
      !moving.current ||
      detached.current ||
      !dragged.current ||
      !dragBoundary.current
    )
      return;
    const r = dragBoundary.current;
    if (
      event.clientX >= r.left &&
      event.clientX <= r.right &&
      event.clientY >= r.top &&
      event.clientY <= r.bottom
    )
      return;
    const item = itemsInput.value.find(
      (i) => i.id === dragged.current?.gridstackNode?.id,
    );
    const icon = dragged.current.querySelector<HTMLElement>('.folder-icon');
    if (!item || !icon) return;
    detached.current = true;
    beginFolderDrag(
      item.id,
      item.pageId || 'default',
      icon,
      event,
      item.parent,
    );
    // End the internal sorter before the popup unmounts; the shared transfer keeps following the pointer.
    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, button: 0 }),
    );
    props.onEscape?.();
  }
  useLayoutEffect(() => {
    document.addEventListener('mousemove', trackDrag);

    return () => {
      document.removeEventListener('mousemove', trackDrag);
    };
  }, []);
  const { getGrid, layout } = useWidgetGrid(element, container, {
    cellWidth: FOLDER_ICON_SIZE,
    cellHeight: 108,
    margin: 0,
    mode: 'list',
    resizable: false,
    immediateDrag: true,
    dragHandle: '.folder-link',
    dragCancel: '',
    onViewport(width) {
      if (labelsInput.value && width > 0)
        available.value = Math.max(1, Math.floor(width / 62));
    },
    fixedGrid: {
      get columns() {
        return columns.value;
      },
      get rows() {
        return rows.value;
      },
      get cellWidth() {
        return Math.max(
          1,
          (container.value?.clientWidth || FOLDER_ICON_SIZE * columns.value) /
            columns.value,
        );
      },
      get cellHeight() {
        return Math.max(
          labelsInput.value ? 80 : 1,
          (container.value?.clientHeight || 108 * rows.value) / rows.value,
        );
      },
    },
    onReady: sync,
    onDragStart: (el) => {
      dragged.current = el;
      detached.current = false;
      dragBoundary.current = (
        container.value?.closest('.folder-dialog-content') ||
        container.value?.closest('.cell-panel') ||
        container.value
      )?.getBoundingClientRect();
      moving.current = true;
      suppressUntil.current = Infinity;
    },
    onCancel: (grid) => {
      moving.current = false;
      detached.current = false;
      dragged.current = undefined;
      suppressUntil.current = performance.now() + 400;
      sync(grid);
    },
    onStop: (grid) => {
      moving.current = false;
      suppressUntil.current = performance.now() + 400;
      if (!detached.current) void save(grid);
      else sync(grid);
    },
  });
  useChange(disabledInput.value, (disabled) =>
    getGrid()?.enableMove(!guestMode && !disabled),
  );
  useChange(
    [
      columns.value,
      rows.value,
      pageInput.value,
      JSON.stringify(visible.value.map((item) => item.id)),
    ] as const,
    async () => {
      await afterLayout();
      const grid = getGrid();
      if (grid) {
        sync(grid);
        layout();
      }
    },
  );
  useChange(pageInput.value, () => container.value?.scrollTo(0, 0));
  function open(item: LibraryItem) {
    if (performance.now() >= suppressUntil.current) props.onOpen?.(item);
  }
  return (
    <div
      ref={container.attach}
      className={clsx('folder-icon-grid', { 'with-labels': props.labels })}
      style={{
        '--folder-icon-size': FOLDER_ICON_SIZE + 'px',
        '--folder-content-height': rows.value * 96 + 'px',
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onDragStart={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div
        ref={element.attach}
        className="grid-stack bottom-widget-grid icon-like-grid folder-auto-grid"
      >
        {visible.value.map((item) => (
          <div
            key={item.id}
            {...accountDrag()}
            data-folder-item={item.id}
            className={clsx('grid-stack-item', {
              'folder-transfer-source': folderDragItemId.value === item.id,
            })}
          >
            <button
              aria-label={'打开收藏 ' + item.name}
              className="grid-stack-item-content widget-card folder-link glass-interaction-owner"
              onClick={(event) => {
                event.stopPropagation();
                open(item);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onContextMenu?.(event, item);
              }}
            >
              <span className="folder-icon cell-icon glass-interaction-target">
                <WorkspaceFavicon
                  src={item.icon}
                  pageUrl={item.url}
                  title={item.name}
                />
              </span>
              {props.labels ? (
                <span className="folder-icon-label">{item.name}</span>
              ) : null}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

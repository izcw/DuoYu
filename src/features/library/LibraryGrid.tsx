import { useState, useRef, useImperativeHandle } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import Portal from '@/shared/components/base/Portal';
import './LibraryGrid.css';
import { requireAccount, accountEdit, accountDrag } from '../auth/edit-access';
import { guestMode } from '../../shared/storage/account';
import { useGridSelection } from '../../shared/useGridSelection';
import { useWidgetGrid } from '../../shared/useWidgetGrid';
import type { GridStack, GridItemHTMLElement } from 'gridstack';
import type { LibraryItem } from '../../shared/storage/database';
import { database } from '../../shared/storage/database';
import BaseDialog from '../../shared/components/base/BaseDialog';
import FolderPreviewIcons from './FolderPreviewIcons';
import FolderIconGrid from './FolderIconGrid';
import GridItemMenu from './GridItemMenu';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon';
import { beginPageDrag, cancelPageDrag, pageDragActive } from './page-drag';
import {
  FOLDER_DIALOG_COLUMNS,
  folderDialogWidth,
  FOLDER_DIALOG_ROWS,
  DESKTOP_ICON_SIZE,
  DESKTOP_GRID_CELL_WIDTH,
  DESKTOP_GRID_CELL_HEIGHT,
  DESKTOP_GRID_COLUMNS,
  LIBRARY_GRID_ROWS,
} from './grid-config';
import { resizeLibraryItem } from './library';
import { normalizeSize, layoutLibraryItems, sizeLimits } from './grid-layout';
export type LibraryGridHandle = {
  cellAt: (x: number, y: number) => { column: number; row: number } | undefined;
  placement: (
    cell: { column: number; row: number } | undefined,
    width: number,
    height: number,
  ) => { gridX: number; gridY: number; width: number; height: number };
};

type Props = {
  automatic?: boolean;
  rows?: number;
  alignment?: 'center' | 'end';
  items: LibraryItem[];
  all: LibraryItem[];
  managing: boolean;
  disabled: boolean;
  preview?: boolean;
  highlightIds?: string[];
  onOpen?: (item: LibraryItem) => void;
  onEdit?: (item: LibraryItem) => void;
  onRemove?: (item: LibraryItem) => void;
  onDrag?: (event: DragEvent, item: LibraryItem) => void;
  onDragCancel?: () => void;
  onDrop?: (item: LibraryItem | undefined, intent: 'sort' | 'merge') => void;
  onError?: (message: string) => void;
  ref?: React.Ref<LibraryGridHandle>;
};
export default function LibraryGrid(props: Props) {
  useSignals();
  const rowsInput = useInput(props.rows ?? LIBRARY_GRID_ROWS);
  const alignmentInput = useInput(props.alignment ?? 'center');
  const allInput = useInput(props.all);
  const itemsInput = useInput(props.items);
  const automaticInput = useInput(props.automatic);
  const previewInput = useInput(props.preview);
  const disabledInput = useInput(props.disabled);
  const expanded = useSignal('');
  const folderPage = useSignal(0);
  const dragging = useSignal('');
  const target = useSignal('');
  const intent = useSignal<'sort' | 'merge'>('sort');
  const folder = useComputed(() =>
    allInput.value.find((i) => i.id === expanded.value),
  );
  const folderContents = useComputed(() => {
    const groups = new Map<string, LibraryItem[]>();
    for (const item of allInput.value) {
      if (!item.parent) continue;
      const group = groups.get(item.parent);
      if (group) group.push(item);
      else groups.set(item.parent, [item]);
    }
    for (const group of groups.values())
      group.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    return groups;
  });
  const expandedLinks = useComputed(
    () => folderContents.value.get(expanded.value) ?? [],
  );
  const pageCount = useComputed(() =>
    Math.max(
      1,
      Math.ceil(
        expandedLinks.value.length /
          (FOLDER_DIALOG_COLUMNS * FOLDER_DIALOG_ROWS),
      ),
    ),
  );
  useChange(pageCount.value, (count) => {
    folderPage.value = Math.min(folderPage.value, count - 1);
  });
  const size = (item: LibraryItem) =>
    normalizeSize(
      item.width || (item.kind === 'link' ? 1 : 3),
      Math.min(item.height || 1, rowsInput.value),
      item.kind,
      item.widgetSize,
    );
  // Keep each icon and caption together; a vertical run meets both outer edges.
  const linkOffsets = useComputed(() => {
    const offsets = new Map<string, number>();
    type Link = { id: string; y: number; width: number; height: number };
    const columns = new Map<string, Link[]>();
    for (const { item, x, y } of layout.value.items) {
      if (item.kind !== 'link') continue;
      const { width, height } = size(item);
      const key = x + ':' + width;
      const column = columns.get(key) ?? [];
      column.push({ id: item.id, y, width, height });
      columns.set(key, column);
    }
    for (const column of columns.values()) {
      column.sort((a, b) => a.y - b.y);
      for (let start = 0; start < column.length;) {
        const top = column[start]!.y;
        let bottom = top;
        let end = start;
        while (end < column.length && column[end]!.y === bottom)
          bottom += column[end++]!.height;
        for (let i = start; i < end; i++) {
          const { id, y, width, height } = column[i]!;
          const travel = bottom - top - height;
          const slack = Math.max(
            0,
            height * DESKTOP_GRID_CELL_HEIGHT -
              36 -
              DESKTOP_ICON_SIZE * Math.min(width, height),
          );
          if (travel) offsets.set(id, (slack * (y - top)) / travel);
        }
        start = end;
      }
    }
    return offsets;
  });
  // Small windows reflow the view only. The saved 16-column layout remains the
  // source of truth for desktop editing, syncing and moving between screens.
  const narrowColumns = useSignal(0);
  const originalLayout = useSignal(false);
  const reflow = useComputed(
    () => !!narrowColumns.value && !originalLayout.value,
  );
  const resizePreview = useSignal<{
    id: string;
    width: number;
    height: number;
  }>();
  // Content follows the live GridStack dimensions; persisted geometry still owns packing.
  function displaySize(item: LibraryItem, dimensions: ReturnType<typeof size>) {
    if (resizePreview.value?.id === item.id) return resizePreview.value;
    if (!reflow.value) return dimensions;
    const columns = Math.min(narrowColumns.value, dimensions.width);
    if (item.kind !== 'folder') return { ...dimensions, width: columns };
    // Keep the same preview entries when a narrower screen requires more rows.
    const count = Math.min(
      folderContents.value.get(item.id)?.length ?? 0,
      dimensions.width * dimensions.height,
    );
    const width = Math.min(columns, Math.max(3, count));
    return { width, height: Math.max(1, Math.ceil(count / width)) };
  }
  // Each collection page owns one bounded grid. Keep overflow records in storage.
  const layout = useComputed(() =>
    layoutLibraryItems(itemsInput.value, rowsInput.value),
  );
  const folderStrip = useComputed(
    () =>
      reflow.value &&
      layout.value.items.every(({ item }) => item.kind === 'folder'),
  );
  const visibleItems = useComputed(() =>
    layout.value.items.map(({ item, x, y }) => {
      const dimensions = size(item);
      return { item, x, y, dimensions, display: displaySize(item, dimensions) };
    }),
  );
  useChange(
    layout.value.overflow,
    (count) => {
      if (count)
        props.onError?.(
          `当前网格已满，${count} 项暂未显示，可通过搜索找到并移至其他收藏页`,
        );
    },
    { immediate: true },
  );
  const gridElement = useElement<HTMLElement>();
  const gridContainer = useElement<HTMLElement>();
  // Keep React from replacing classes owned by GridStack when guide visibility changes.
  useChange(
    [
      gridElement.value,
      !!dragging.value || !!resizePreview.value || pageDragActive.value,
    ] as const,
    ([element, visible]) =>
      element?.classList.toggle('grid-guides-visible', visible),
  );
  const syncing = useRef(false);
  function syncGrid(grid: GridStack) {
    syncing.current = true;
    grid.batchUpdate();
    grid.removeAll(false, false);
    const cards = new Map<string, HTMLElement>();
    for (const el of gridElement.value?.children ?? []) {
      if (el instanceof HTMLElement && el.dataset.libraryId)
        cards.set(el.dataset.libraryId, el);
    }
    for (const { item, x, y } of layout.value.items) {
      const el = cards.get(item.id);
      if (!el) continue;
      const dimensions = size(item);
      const limits = sizeLimits(item.kind, item.widgetSize);
      grid.makeWidget(el, {
        id: item.id,
        x,
        y,
        autoPosition: false,
        w: dimensions.width,
        h: dimensions.height,
        minW: limits.minWidth,
        minH: Math.min(rowsInput.value, limits.minHeight),
        maxW: limits.maxWidth,
        maxH: Math.min(rowsInput.value, limits.maxHeight),
        noResize: false,
        noMove: false,
      });
    }
    grid.batchUpdate(false);
    grid.mode(automaticInput.value ? 'top' : 'float');
    updateGridEditing(grid);
    syncing.current = false;
    selection.refresh();
  }
  async function saveGrid(grid: GridStack) {
    if (
      guestMode ||
      syncing.current ||
      previewInput.value ||
      disabledInput.value
    )
      return;
    const previous = new Map(itemsInput.value.map((item) => [item.id, item]));
    const nodes = grid.engine.nodes
      .filter((n) => {
        const item = previous.get(n.id!);
        return (
          item &&
          (item.gridX !== n.x ||
            item.gridY !== n.y ||
            item.width !== n.w ||
            item.height !== n.h)
        );
      })
      .map((n) => ({
        id: n.id!,
        x: n.x!,
        y: n.y!,
        w: n.w!,
        h: n.h!,
      }));
    if (!nodes.length) return;
    try {
      // Capture the entire move in one IndexedDB mutation, including all
      // neighbours displaced by GridStack. A transaction abort rolls back the outbox too.
      await database.transaction('rw', database.libraryItems, async () => {
        const updated = await database.libraryItems.bulkUpdate(
          nodes.map((n) => ({
            key: n.id,
            changes: { gridX: n.x, gridY: n.y, width: n.w, height: n.h },
          })),
        );
        if (updated !== nodes.length) throw Error('桌面项目已变化');
      });
    } catch {
      if (getGrid() === grid) syncGrid(grid);
      props.onError?.('布局保存失败，请重试');
    }
  }
  const itemMenu = useSignal<{ item: LibraryItem; x: number; y: number }>();
  function showItemMenu(event: React.MouseEvent, item: LibraryItem) {
    if (disabledInput.value || dragging.value) return;
    itemMenu.value = { item, x: event.clientX, y: event.clientY };
  }
  const resizingFromMenu = useRef(false);
  async function chooseSize(width: number, height: number) {
    if (resizingFromMenu.current) return;
    if (!requireAccount()) return;
    if (itemMenu.value?.item.parent) {
      await resizeLibraryItem(itemMenu.value.item.id, width, height);
      itemMenu.value = undefined;
      return;
    }
    const grid = getGrid();
    const node = grid?.engine.nodes.find(
      (n) => n.id === itemMenu.value?.item.id,
    );
    if (!grid || !node) return;
    if (node.w === width && node.h === height) {
      itemMenu.value = undefined;
      return;
    }
    if (
      !grid.engine.moveNodeCheck(node, {
        // At an edge, grow toward the free side instead of silently ignoring the size menu.
        x: Math.min(node.x ?? 0, DESKTOP_GRID_COLUMNS - width),
        y: Math.min(node.y ?? 0, rowsInput.value - height),
        w: width,
        h: height,
        resizing: true,
      })
    ) {
      return;
    }
    const resizedId = node.id;
    resizingFromMenu.current = true;
    try {
      await saveGrid(grid);
    } finally {
      resizingFromMenu.current = false;
      if (itemMenu.value?.item.id === resizedId) itemMenu.value = undefined;
    }
  }
  useChange(itemsInput.value, (items) => {
    const menu = itemMenu.value;
    if (!menu || menu.item.parent) return;
    // A resize write may finish just after the context menu has opened.
    const current = items.find((i) => i.id === menu.item.id);
    if (current) itemMenu.value = { ...menu, item: current };
    else itemMenu.value = undefined;
  });
  function cellAt(x: number, y: number) {
    if (reflow.value) return;
    const rect = gridElement.value?.getBoundingClientRect();
    if (
      !rect ||
      x < rect.left ||
      x >= rect.right ||
      y < rect.top ||
      y >= rect.bottom
    )
      return;
    return {
      column: Math.floor(((x - rect.left) * DESKTOP_GRID_COLUMNS) / rect.width),
      row: Math.floor(((y - rect.top) * rowsInput.value) / rect.height),
    };
  }
  function placement(
    cell: { column: number; row: number } | undefined,
    width: number,
    height: number,
  ) {
    const grid = getGrid();
    if (!grid) throw new Error('网格尚未准备好');
    const fits = (x: number, y: number) =>
      x + width <= DESKTOP_GRID_COLUMNS &&
      y + height <= rowsInput.value &&
      grid.engine.nodes.every(
        (n) =>
          x + width <= n.x! ||
          x >= n.x! + n.w! ||
          y + height <= n.y! ||
          y >= n.y! + n.h!,
      );
    const start = cell
      ? Math.min(rowsInput.value - height, cell.row) * DESKTOP_GRID_COLUMNS +
        Math.min(DESKTOP_GRID_COLUMNS - width, cell.column)
      : Math.max(
          -1,
          ...grid.engine.nodes.map(
            (n) => (n.y! + n.h! - 1) * DESKTOP_GRID_COLUMNS + n.x! + n.w! - 1,
          ),
        ) + 1;
    const slots = Array.from(
      { length: DESKTOP_GRID_COLUMNS * rowsInput.value },
      (_, i) => i,
    );
    if (cell)
      slots.sort(
        (a, b) =>
          Math.abs(
            (a % DESKTOP_GRID_COLUMNS) - (start % DESKTOP_GRID_COLUMNS),
          ) +
          Math.abs(
            Math.floor(a / DESKTOP_GRID_COLUMNS) -
              Math.floor(start / DESKTOP_GRID_COLUMNS),
          ) -
          Math.abs(
            (b % DESKTOP_GRID_COLUMNS) - (start % DESKTOP_GRID_COLUMNS),
          ) -
          Math.abs(
            Math.floor(b / DESKTOP_GRID_COLUMNS) -
              Math.floor(start / DESKTOP_GRID_COLUMNS),
          ),
      );
    // After the last occupied row, wrap to earlier gaps before declaring the page full.
    const slot = slots
      .map((i) => (cell ? i : (i + start) % slots.length))
      .find((i) =>
        fits(i % DESKTOP_GRID_COLUMNS, Math.floor(i / DESKTOP_GRID_COLUMNS)),
      );
    if (slot == null)
      throw new Error('当前页面没有足够的空位，请调整布局或切换页面');
    return {
      gridX: slot % DESKTOP_GRID_COLUMNS,
      gridY: Math.floor(slot / DESKTOP_GRID_COLUMNS),
      width,
      height,
    };
  }
  useImperativeHandle(props.ref, () => ({ placement, cellAt }), []);
  useChange(automaticInput.value, (automatic) => {
    const grid = getGrid();
    if (!grid) return;
    grid.mode(automatic ? 'top' : 'float');
    if (automatic) grid.compact();
    void saveGrid(grid);
  });
  const renamingFolder = useSignal(false);
  const folderName = useSignal('');
  function focusFolderTitle() {
    void afterLayout(() =>
      document.querySelector<HTMLInputElement>('.folder-dialog input')?.focus(),
    );
  }
  async function renameFolder() {
    const name = folderName.value.trim().slice(0, 80);
    if (!folder.value || !name) return;
    try {
      await database.libraryItems.update(folder.value.id, {
        name,
        updatedAt: Date.now(),
      });
      renamingFolder.value = false;
    } catch {
      props.onError?.('文件夹名称保存失败');
    }
  }
  const lastFolderWheel = useRef(0);
  function wheelFolder(event: React.WheelEvent) {
    const viewport = (event.currentTarget as HTMLElement).querySelector(
      '.folder-icon-grid',
    );
    if (
      viewport &&
      (event.deltaY < 0
        ? viewport.scrollTop > 1
        : viewport.scrollTop + viewport.clientHeight <
          viewport.scrollHeight - 1)
    )
      return;
    event.preventDefault();
    if (!event.deltaY || performance.now() - lastFolderWheel.current < 300)
      return;
    lastFolderWheel.current = performance.now();
    folderPage.value = Math.max(
      0,
      Math.min(
        pageCount.value - 1,
        folderPage.value + (event.deltaY > 0 ? 1 : -1),
      ),
    );
  }
  useChange(expanded.value, () => {
    renamingFolder.value = false;
  });
  const mergeCandidate = useRef<LibraryItem | undefined>(undefined);
  const previousDragPoint = useRef<{ x: number; y: number } | undefined>(
    undefined,
  );
  const [folderEntries] = useState(() => new Map<string, boolean>());
  function folderEntry(id: string, rect: DOMRect, x: number, y: number) {
    if (!folderEntries.has(id)) {
      const p = previousDragPoint.current;
      const vertical =
        p && (p.y < rect.top || p.y > rect.bottom)
          ? true
          : p && (p.x < rect.left || p.x > rect.right)
            ? false
            : Math.abs((y - rect.top) / rect.height - 0.5) >=
              Math.abs((x - rect.left) / rect.width - 0.5);
      folderEntries.set(id, vertical);
    }
    return folderEntries.get(id);
  }
  const dragBounds = useRef<{ item: LibraryItem; rect: DOMRect }[]>([]);
  function captureDragBounds() {
    if (reflow.value || guestMode || disabledInput.value) return;
    dragBounds.current = itemsInput.value.flatMap((entry) => {
      const tile = gridElement.value?.querySelector<HTMLElement>(
        `[gs-id="${CSS.escape(entry.id)}"]`,
      );
      return tile ? [{ item: entry, rect: tile.getBoundingClientRect() }] : [];
    });
  }
  const suppressClickUntil = useRef(0);
  function openItem(item: LibraryItem) {
    if (performance.now() < suppressClickUntil.current) return;
    props.onOpen?.(item);
  }
  const { getGrid } = useWidgetGrid(gridElement, gridContainer, {
    fixedGrid: {
      columns: DESKTOP_GRID_COLUMNS,
      rows: rowsInput.value,
      cellWidth: DESKTOP_GRID_CELL_WIDTH,
      cellHeight: DESKTOP_GRID_CELL_HEIGHT,
    },
    minResizeArea: (el) =>
      itemsInput.value.find((i) => i.id === el.gridstackNode?.id)?.kind ===
      'link'
        ? 1
        : 3,
    fitViewport: true,
    onViewport(width, height) {
      if (previewInput.value || !width) return;
      const space = gridContainer.value?.parentElement?.clientHeight ?? height;
      const shortHome =
        alignmentInput.value === 'end' && space > 0 && space < 352;
      narrowColumns.value =
        width < 1040 || shortHome
          ? Math.min(DESKTOP_GRID_COLUMNS, Math.max(3, Math.floor(width / 68)))
          : 0;
      if (!narrowColumns.value) originalLayout.value = false;
    },
    cellWidth: DESKTOP_GRID_CELL_WIDTH,
    cellHeight: DESKTOP_GRID_CELL_HEIGHT,
    margin: 8,
    minColumns: 3,
    resizable: true,
    immediateDrag: true,
    preserveGaps: true,
    dragHandle: '.widget-card, .widget-card > .cell-link, .folder-border',
    dragCancel:
      'input,textarea,a,select,.folder-cells,.folder-caption,.cell-actions,.cell-resize,.ui-resizable-handle',
    onDragMove: (event) => {
      const source = itemsInput.value.find((i) => i.id === dragging.value);
      mergeCandidate.current = undefined;
      target.value = '';
      if (source?.kind !== 'link') return;
      const hit = dragBounds.current.find(
        ({ item, rect }) =>
          item.id !== source.id &&
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom,
      );
      for (const { item, rect } of dragBounds.current) {
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          folderEntries.delete(item.id);
      }
      const vertical =
        hit?.item.kind === 'folder' &&
        folderEntry(hit.item.id, hit.rect, event.clientX, event.clientY);
      previousDragPoint.current = { x: event.clientX, y: event.clientY };
      if (!hit) return;
      if (
        vertical ||
        (hit.item.kind === 'link' &&
          event.clientY > hit.rect.top + hit.rect.height * 0.6 &&
          event.clientX > hit.rect.left + hit.rect.width * 0.25)
      ) {
        mergeCandidate.current = hit.item;
        target.value = hit.item.id;
        intent.value = 'merge';
        return true;
      }
    },
    onReady: syncGrid,
    onDragStart: (el) => {
      const item = itemsInput.value.find((i) => i.id === el.gridstackNode?.id);
      if (item) {
        dragging.value = item.id;
        folderEntries.clear();
        previousDragPoint.current = undefined;
        mergeCandidate.current = undefined;
        props.onDrag?.(new DragEvent('dragstart'), item);
        beginPageDrag(
          item.id,
          item.pageId || 'default',
          el.querySelector<HTMLElement>('.widget-card') || el,
        );
      }
    },
    onCancel: (grid) => {
      if (dragging.value) cancelPageDrag();
      dragging.value = '';
      target.value = '';
      mergeCandidate.current = undefined;
      previousDragPoint.current = undefined;
      folderEntries.clear();
      resizePreview.value = undefined;
      suppressClickUntil.current = performance.now() + 400;
      props.onDragCancel?.();
      syncGrid(grid);
    },
    onStop: (grid) => {
      selection.clear();
      if (dragging.value) suppressClickUntil.current = performance.now() + 400;
      dragging.value = '';
      target.value = '';
      if (mergeCandidate.current) {
        const destination = mergeCandidate.current;
        mergeCandidate.current = undefined;
        props.onDrop?.(destination, 'merge');
        return;
      }
      if (automaticInput.value) grid.compact();
      void saveGrid(grid).finally(() => {
        resizePreview.value = undefined;
      });
    },
    onResizeProgress: (_grid, el) => {
      const n = el.gridstackNode;
      if (n?.id)
        resizePreview.value = { id: n.id, width: n.w || 1, height: n.h || 1 };
    },
    onResize: (grid, el: GridItemHTMLElement) => {
      const n = el.gridstackNode;
      if (!n) return;
      const dimensions = normalizeSize(
        n.w || 1,
        n.h || 1,
        itemsInput.value.find((i) => i.id === n.id)?.kind,
        itemsInput.value.find((i) => i.id === n.id)?.widgetSize,
      );
      grid.update(el, { w: dimensions.width, h: dimensions.height });
    },
  });
  const selection = useGridSelection(gridContainer, gridElement, {
    getGrid,
    disabled: () =>
      guestMode ||
      disabledInput.value ||
      reflow.value ||
      !!expanded.value ||
      !!itemMenu.value,
    save: saveGrid,
    error: (message) => props.onError?.(message),
  });
  const { marquee, locked: selectionLocked } = selection;
  function updateGridEditing(grid: GridStack) {
    const editable = !guestMode && !disabledInput.value && !reflow.value;
    grid.enableMove(editable);
    grid.enableResize(editable);
  }
  useChange(reflow.value, () => {
    selection.clear();
    const grid = getGrid();
    if (grid) updateGridEditing(grid);
    gridContainer.value?.scrollTo(0, 0);
  });
  // Opening an editor only changes interaction, not the saved geometry.
  useChange(disabledInput.value, () => {
    const grid = getGrid();
    if (grid) {
      updateGridEditing(grid);
      if (disabledInput.value) selection.refresh();
    }
  });
  useChange(
    JSON.stringify(
      itemsInput.value.map((item) => [
        item.id,
        item.kind,
        item.order,
        item.width,
        item.height,
        item.gridX,
        item.gridY,
        item.widgetSize,
      ]),
    ),
    async () => {
      await afterLayout();
      const grid = getGrid();
      if (grid) syncGrid(grid);
    },
  );
  function leaveFolder() {
    expanded.value = '';
    suppressClickUntil.current = performance.now() + 400;
  }
  function show(item: LibraryItem) {
    if (performance.now() < suppressClickUntil.current) return;
    expanded.value = item.id;
    folderPage.value = 0;
  }
  function over(event: React.DragEvent, item: LibraryItem) {
    if (!dragging.value || dragging.value === item.id) return;
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const source = allInput.value.find((i) => i.id === dragging.value);
    intent.value =
      source?.kind === 'link' &&
      ((item.kind === 'folder' &&
        source.parent !== item.id &&
        folderEntry(item.id, rect, event.clientX, event.clientY)) ||
        (item.kind === 'link' &&
          !source.parent &&
          !item.parent &&
          event.clientY > rect.top + rect.height * 0.6 &&
          event.clientX > rect.left + rect.width * 0.25))
        ? 'merge'
        : 'sort';
    target.value = item.id;
  }
  function drop(item?: LibraryItem) {
    if (!dragging.value) return;
    props.onDrop?.(item, intent.value);
    dragging.value = '';
    target.value = '';
  }
  async function keyboardResize(event: React.KeyboardEvent, item: LibraryItem) {
    if (event.key.startsWith('Arrow') && !requireAccount()) {
      event.preventDefault();
      return;
    }
    if (
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    )
      return;
    event.preventDefault();
    const s = size(item);
    try {
      await resizeLibraryItem(
        item.id,
        s.width +
          (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0),
        s.height +
          (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0),
      );
    } catch {
      props.onError?.('尺寸保存失败');
    }
  }
  const today = useSignal(new Date());
  useChange(
    itemsInput.value.some((item) => item.widget === 'calendar'),
    (hasCalendar, _, cleanup) => {
      if (!hasCalendar) return;
      let timer: ReturnType<typeof setTimeout>;
      function updateDate() {
        clearTimeout(timer);
        if (document.hidden) return;
        const now = new Date();
        today.value = now;
        const midnight = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + 1,
        );
        timer = setTimeout(updateDate, midnight.getTime() - now.getTime());
      }
      updateDate();
      document.addEventListener('visibilitychange', updateDate);
      cleanup(() => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', updateDate);
      });
    },
    { immediate: true },
  );
  const monthDays = useComputed(() =>
    new Date(
      today.value.getFullYear(),
      today.value.getMonth() + 1,
      0,
    ).getDate(),
  );
  const monthOffset = useComputed(
    () =>
      (new Date(today.value.getFullYear(), today.value.getMonth(), 1).getDay() +
        6) %
      7,
  );
  async function note(event: React.SyntheticEvent, id: string) {
    if (previewInput.value || disabledInput.value) return;
    try {
      await database.libraryItems.update(id, {
        text: (event.target as HTMLTextAreaElement).value,
      });
    } catch {
      props.onError?.('便签保存失败');
    }
  }
  return (
    <>
      {narrowColumns.value && !guestMode ? (
        <div className="grid-view-switch">
          <button
            type="button"
            aria-pressed={originalLayout.value}
            title="使用原始 16 列布局拖动图标和调整大小"
            onClick={() => {
              originalLayout.value = !originalLayout.value;
            }}
          >
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
            >
              <rect x="1.5" y="1.5" width="13" height="13" rx="3" />
              <path d="M1.5 7.5h13M7.5 1.5v13" />
            </svg>{' '}
            {originalLayout.value ? '返回自适应布局' : '调整原始布局'}
          </button>
        </div>
      ) : null}
      <div
        ref={gridContainer.attach}
        inert={props.preview || undefined}
        className={clsx('library-grid-container', {
          'library-preview': props.preview,
          'selection-locked': selectionLocked.value,
          'is-reflow': reflow.value,
          'folder-strip': folderStrip.value,
          'is-original': narrowColumns.value && originalLayout.value,
        })}
        style={{
          justifyContent:
            alignmentInput.value === 'end' ? 'flex-end' : 'center',
          '--compact-columns': narrowColumns.value || undefined,
          '--desktop-icon-size': DESKTOP_ICON_SIZE + 'px',
          '--grid-natural-height':
            rowsInput.value * DESKTOP_GRID_CELL_HEIGHT + 'px',
          '--grid-aspect':
            (DESKTOP_GRID_COLUMNS * DESKTOP_GRID_CELL_WIDTH) /
            (rowsInput.value * DESKTOP_GRID_CELL_HEIGHT),
        }}
      >
        <div
          ref={gridElement.attach}
          className="grid-stack bottom-widget-grid library-cell-grid icon-like-grid grid-guides"
          onPointerDownCapture={captureDragBounds}
          onDragOver={(event) => {
            event.preventDefault();
          }}
          onDrop={(event) => {
            if (event.target === event.currentTarget) {
              event.preventDefault();
              drop();
            }
          }}
          onDragEnd={() => {
            dragging.value = '';
            target.value = '';
          }}
        >
          <div aria-hidden="true" className="grid-guide-cells">
            {Array.from(
              { length: DESKTOP_GRID_COLUMNS * rowsInput.value },
              (_, i) => i + 1,
            ).map((cell) => (
              <span key={cell} />
            ))}
          </div>
          {visibleItems.value.map(({ item, x, y, dimensions, display }) => {
            const Caption = item.kind === 'widget' ? 'span' : 'button';
            return (
              <article
                key={item.id}
                data-kind={item.kind}
                gs-id={item.id}
                gs-w={dimensions.width}
                gs-h={dimensions.height}
                {...accountDrag()}
                data-library-id={item.id}
                data-width={dimensions.width}
                data-height={dimensions.height}
                draggable="false"
                className={clsx('grid-stack-item', {
                  'conflict-highlight':
                    props.preview && props.highlightIds?.includes(item.id),
                })}
                style={{
                  '--cell-icon-size':
                    item.kind === 'link'
                      ? (reflow.value ? 48 : DESKTOP_ICON_SIZE) *
                          Math.min(display.width, display.height) +
                        'px'
                      : undefined,
                  '--link-content-offset':
                    item.kind === 'link' && !reflow.value
                      ? (linkOffsets.value.get(item.id) ?? 0) + 'px'
                      : undefined,
                  gridColumn: reflow.value
                    ? narrowColumns.value <= 4 &&
                      display.width >= 3 &&
                      item.kind !== 'link'
                      ? '1 / -1'
                      : 'span ' + display.width
                    : undefined,
                  gridRow: reflow.value ? 'span ' + display.height : undefined,
                  '--folder-width': folderStrip.value
                    ? display.width * 84 + 'px'
                    : undefined,
                  '--folder-height': folderStrip.value
                    ? display.height * 94 + 'px'
                    : undefined,
                  order: reflow.value
                    ? y * DESKTOP_GRID_COLUMNS + x
                    : undefined,
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  showItemMenu(event, item);
                }}
                onDragOver={(event) => {
                  event.stopPropagation();
                  over(event, item);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  drop(item);
                }}
              >
                <div
                  className={clsx(
                    'grid-stack-item-content widget-card cell-tile',
                    {
                      'cell-panel glass-surface desktop-card-glass':
                        item.kind !== 'link',
                      'is-dragging': dragging.value === item.id,
                      'cell-sort':
                        target.value === item.id && intent.value === 'sort',
                      'cell-merge':
                        target.value === item.id && intent.value === 'merge',
                    },
                  )}
                >
                  {item.kind === 'link' ? (
                    <button
                      aria-label={'打开收藏 ' + item.name}
                      className="cell-link glass-interaction-owner"
                      onClick={() => {
                        openItem(item);
                      }}
                    >
                      <span className="cell-icon glass-interaction-target">
                        <WorkspaceFavicon
                          src={item.icon}
                          pageUrl={item.url}
                          title={item.name}
                        />
                      </span>
                    </button>
                  ) : item.kind === 'folder' ? (
                    <>
                      <button
                        aria-label={'打开文件夹 ' + item.name}
                        className="folder-border"
                        onClick={() => {
                          show(item);
                        }}
                      />
                      <div
                        data-columns={display.width}
                        data-rows={display.height}
                        className="folder-cells"
                        style={{
                          gridTemplateColumns: '1fr',
                          gridTemplateRows: '1fr',
                        }}
                      >
                        <FolderPreviewIcons
                          folderId={item.id}
                          items={folderContents.value.get(item.id) ?? []}
                          columns={display.width}
                          rows={display.height}
                          disabled={props.disabled}
                          onOpen={(event) => {
                            props.onOpen?.(event);
                          }}
                          onError={(event) => {
                            props.onError?.(event);
                          }}
                        />
                      </div>
                    </>
                  ) : (
                    <div
                      data-widget={item.widget}
                      className={clsx('cell-widget', {
                        'single-row': display.height === 1,
                        'single-column': display.width === 1,
                      })}
                    >
                      {item.widget === 'calendar' ? (
                        <>
                          <header>
                            {today.value.getFullYear()}年
                            {today.value.getMonth() + 1}
                            {'月 '}
                          </header>
                          {display.width > 1 && display.height > 1 ? (
                            <div className="calendar">
                              {['一', '二', '三', '四', '五', '六', '日'].map(
                                (day) => (
                                  <span key={day}>{day}</span>
                                ),
                              )}
                              {Array.from(
                                { length: monthOffset.value },
                                (_, i) => i + 1,
                              ).map((blank) => (
                                <i key={'b' + blank} />
                              ))}
                              {Array.from(
                                { length: monthDays.value },
                                (_, i) => i + 1,
                              ).map((day) => (
                                <b
                                  key={day}
                                  className={clsx({
                                    today: day === today.value.getDate(),
                                  })}
                                >
                                  {day}
                                </b>
                              ))}
                            </div>
                          ) : (
                            <strong>{today.value.getDate()}</strong>
                          )}
                        </>
                      ) : item.widget === 'weather' ? (
                        <>
                          <strong>☀ 24°</strong>
                          <span>晴 · 18°～26°</span>
                          <small>示例天气</small>
                        </>
                      ) : (
                        <>
                          {display.height > 1 ? (
                            <header>{item.name}</header>
                          ) : display.width > 1 &&
                            !props.preview &&
                            !guestMode &&
                            !reflow.value ? (
                            <span
                              aria-hidden="true"
                              title="拖动便签"
                              className="note-grip"
                            />
                          ) : null}
                          <textarea
                            value={item.text}
                            aria-label={item.name}
                            {...accountEdit}
                            placeholder="记下一点灵感…"
                            readOnly={guestMode}
                            onBeforeInput={(event) => {
                              !requireAccount() && event.preventDefault();
                            }}
                            onKeyDown={(event) => {
                              guestMode &&
                                event.key.length === 1 &&
                                !requireAccount() &&
                                event.preventDefault();
                            }}
                            onPointerDown={(event) => {
                              event.stopPropagation();
                            }}
                            onDragStart={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onInput={(event) => {
                              note(event, item.id);
                            }}
                          />
                        </>
                      )}
                    </div>
                  )}
                  {props.managing ? (
                    <div className="cell-actions">
                      {item.kind === 'link' ? (
                        <button
                          aria-label={'编辑 ' + item.name}
                          className="glass-control glass-interactive"
                          onClick={() => {
                            props.onEdit?.(item);
                          }}
                        >
                          {' 编辑'}
                        </button>
                      ) : null}
                      <button
                        aria-label={'删除 ' + item.name}
                        className="glass-control glass-interactive"
                        onClick={() => {
                          props.onRemove?.(item);
                        }}
                      >
                        {' 删除 '}
                      </button>
                    </div>
                  ) : null}
                  {!props.preview && !reflow.value ? (
                    <button
                      {...accountEdit}
                      aria-label={'调整大小 ' + item.name}
                      title="拖动调整大小，也可用方向键"
                      className="cell-resize"
                      onKeyDown={(event) => {
                        keyboardResize(event, item);
                      }}
                      onDragStart={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                      }}
                    />
                  ) : null}
                </div>
                <Caption
                  title={item.name}
                  aria-label={
                    item.kind === 'folder'
                      ? '展开 ' + item.name
                      : item.kind === 'link'
                        ? '打开收藏 ' + item.name
                        : undefined
                  }
                  className={clsx(
                    'tile-caption cell-label desktop-icon-caption',
                    { 'folder-caption': item.kind === 'folder' },
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                    item.kind === 'folder'
                      ? show(item)
                      : item.kind === 'link'
                        ? openItem(item)
                        : undefined;
                  }}
                >
                  {item.name}
                </Caption>
              </article>
            );
          })}
        </div>
      </div>
      <Portal>
        {marquee.value ? (
          <div
            aria-hidden="true"
            className="grid-selection-box"
            style={{
              left: marquee.value.left + 'px',
              top: marquee.value.top + 'px',
              width: marquee.value.width + 'px',
              height: marquee.value.height + 'px',
            }}
          />
        ) : null}
      </Portal>
      {itemMenu.value ? (
        <GridItemMenu
          key={itemMenu.value.item.id}
          item={itemMenu.value.item}
          maxRows={rowsInput.value}
          x={itemMenu.value.x}
          y={itemMenu.value.y}
          onClose={() => {
            itemMenu.value = undefined;
          }}
          onResize={chooseSize}
          onEdit={() => {
            props.onEdit?.(itemMenu.value!.item);
            itemMenu.value = undefined;
          }}
          onRemove={() => {
            props.onRemove?.(itemMenu.value!.item);
            itemMenu.value = undefined;
          }}
        />
      ) : null}
      <BaseDialog
        heading={
          <>
            {' '}
            {renamingFolder.value ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  renameFolder();
                }}
              >
                <input
                  value={folderName.value}
                  aria-label="文件夹名称"
                  maxLength={80}
                  required
                  onChange={(event) => {
                    folderName.value = event.target.value;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      renamingFolder.value = false;
                    }
                  }}
                  onBlur={renameFolder}
                />
              </form>
            ) : (
              <button
                {...accountEdit}
                className="folder-title"
                onClick={() => {
                  renamingFolder.value = true;
                  folderName.value = folder.value?.name || '';
                  focusFolderTitle();
                }}
              >
                {folder.value?.name}
              </button>
            )}
          </>
        }
        open={!!folder.value}
        width={folderDialogWidth(expandedLinks.value.length)}
        folder
        title={folder.value?.name || '文件夹'}
        onOpenChange={() => {
          expanded.value = '';
        }}
      >
        <div
          className="expanded-folder"
          onWheel={(event) => {
            event.stopPropagation();
            wheelFolder(event);
          }}
        >
          <FolderIconGrid
            items={expandedLinks.value}
            columns={FOLDER_DIALOG_COLUMNS}
            rows={FOLDER_DIALOG_ROWS}
            page={folderPage.value}
            labels
            disabled={props.disabled}
            onOpen={openItem}
            onEscape={leaveFolder}
            onContextMenu={showItemMenu}
            onError={(event) => {
              props.onError?.(event);
            }}
          />
        </div>
        {pageCount.value > 1 ? (
          <nav aria-label="文件夹翻页" className="folder-pages">
            {Array.from({ length: pageCount.value }, (_, i) => i + 1).map(
              (n) => (
                <button
                  key={n}
                  aria-pressed={folderPage.value === n - 1}
                  aria-label={`文件夹第 ${n} 页`}
                  className="glass-control glass-interactive"
                  onClick={() => {
                    folderPage.value = n - 1;
                  }}
                >
                  <span aria-hidden="true" className="folder-page-dot" />
                </button>
              ),
            )}
          </nav>
        ) : null}
      </BaseDialog>
    </>
  );
}

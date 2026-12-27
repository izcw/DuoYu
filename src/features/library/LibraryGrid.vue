<script setup lang="ts">
import { requireAccount, vAccountEdit, vAccountDrag } from '../auth/edit-access';
import { guestMode } from '../../shared/storage/account';
import { computed, ref, watch, nextTick } from 'vue';
import { useGridSelection } from '../../shared/useGridSelection';
import { useWidgetGrid } from '../../shared/useWidgetGrid';
import type { GridStack, GridItemHTMLElement } from 'gridstack';
import type { LibraryItem } from '../../shared/storage/database';
import { database } from '../../shared/storage/database';
import BaseDialog from '../../shared/components/base/BaseDialog.vue';
import FolderPreviewIcons from './FolderPreviewIcons.vue';
import FolderIconGrid from './FolderIconGrid.vue';
import GridItemMenu from './GridItemMenu.vue';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon.vue';
import { beginPageDrag, pageDragActive } from './page-drag';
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
const props = withDefaults(
  defineProps<{
    automatic?: boolean;
    rows?: number;
    alignment?: 'center' | 'end';
    items: LibraryItem[];
    all: LibraryItem[];
    managing: boolean;
    disabled: boolean;
    preview?: boolean;
    highlightIds?: string[];
  }>(),
  { rows: LIBRARY_GRID_ROWS, alignment: 'center' },
);
const emit = defineEmits<{
  open: [item: LibraryItem];
  edit: [item: LibraryItem];
  remove: [item: LibraryItem];
  drag: [event: DragEvent, item: LibraryItem];
  drop: [item: LibraryItem | undefined, intent: 'sort' | 'merge'];
  error: [message: string];
}>();
const expanded = ref('');
const folderPage = ref(0);
const dragging = ref('');
const target = ref('');
const intent = ref<'sort' | 'merge'>('sort');
const folder = computed(() => props.all.find((i) => i.id === expanded.value));
const folderContents = computed(() => {
  const groups = new Map<string, LibraryItem[]>();
  for (const item of props.all) {
    if (!item.parent) continue;
    const group = groups.get(item.parent);
    if (group) group.push(item);
    else groups.set(item.parent, [item]);
  }
  for (const group of groups.values())
    group.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return groups;
});
const expandedLinks = computed(() => folderContents.value.get(expanded.value) ?? []);
const pageCount = computed(() =>
  Math.max(
    1,
    Math.ceil(
      expandedLinks.value.length / (FOLDER_DIALOG_COLUMNS * FOLDER_DIALOG_ROWS),
    ),
  ),
);
watch(pageCount, (count) => {
  folderPage.value = Math.min(folderPage.value, count - 1);
});
const size = (item: LibraryItem) =>
  normalizeSize(
    item.width || (item.kind === 'link' ? 1 : 3),
    Math.min(item.height || 1, props.rows),
    item.kind,item.widgetSize,
  );
// Keep each icon and caption together; a vertical run meets both outer edges.
const linkOffsets = computed(() => {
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
          height * DESKTOP_GRID_CELL_HEIGHT - 36 -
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
const narrowColumns = ref(0);
const originalLayout = ref(false);
const reflow = computed(() => !!narrowColumns.value && !originalLayout.value);
const resizePreview = ref<{ id: string; width: number; height: number }>();
// Content follows the live GridStack dimensions; persisted geometry still owns packing.
function displaySize(item: LibraryItem, dimensions: ReturnType<typeof size>) {
  if (resizePreview.value?.id === item.id) return resizePreview.value;
  if (!reflow.value) return dimensions;
  const columns = Math.min(narrowColumns.value, dimensions.width);
  if (item.kind !== 'folder') return { ...dimensions, width: columns };
  // Keep the same preview entries when a narrower screen requires more rows.
  const count = Math.min(folderContents.value.get(item.id)?.length ?? 0,
    dimensions.width * dimensions.height);
  const width = Math.min(columns, Math.max(3, count));
  return { width, height: Math.max(1, Math.ceil(count / width)) };
}
// Each collection page owns one bounded grid. Keep overflow records in storage.
const layout = computed(() => layoutLibraryItems(props.items, props.rows));
const folderStrip = computed(() =>
  reflow.value && layout.value.items.every(({ item }) => item.kind === 'folder'),
);
const visibleItems = computed(() => layout.value.items.map(({ item, x, y }) => {
  const dimensions = size(item);
  return { item, x, y, dimensions, display: displaySize(item, dimensions) };
}));
watch(
  () => layout.value.overflow,
  (count) => {
    if (count)
      emit(
        'error',
        `当前网格已满，${count} 项暂未显示，可通过搜索找到并移至其他收藏页`,
      );
  },
  { immediate: true },
);
const gridElement = ref<HTMLElement | null>(null);
const gridContainer = ref<HTMLElement | null>(null);
// Keep Vue from replacing classes owned by GridStack when guide visibility changes.
watch(
  () =>
    [
      gridElement.value,
      !!dragging.value || !!resizePreview.value || pageDragActive.value,
    ] as const,
  ([element, visible]) =>
    element?.classList.toggle('grid-guides-visible', visible),
  { flush: 'post' },
);
let syncing = false;
function syncGrid(grid: GridStack) {
  syncing = true;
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
      minH: Math.min(props.rows, limits.minHeight),
      maxW: limits.maxWidth,
      maxH: Math.min(props.rows, limits.maxHeight),
      noResize: false,
      noMove: false,
    });
  }
  grid.batchUpdate(false);
  grid.mode(props.automatic ? 'top' : 'float');
  updateGridEditing(grid);
  syncing = false;
  selection.refresh();
}
async function saveGrid(grid: GridStack) {
  if (guestMode || syncing || props.preview || props.disabled) return;
  const previous = new Map(props.items.map((item) => [item.id, item]));
  const nodes = grid.engine.nodes.filter((n) => {
    const item = previous.get(n.id!);
    return item && (item.gridX !== n.x || item.gridY !== n.y ||
      item.width !== n.w || item.height !== n.h);
  }).map((n) => ({
    id: n.id!,
    x: n.x!,
    y: n.y!,
    w: n.w!,
    h: n.h!,
  }));
  if (!nodes.length) return;
  try {
    await database.transaction('rw', database.libraryItems, async () => {
      for (const n of nodes)
        await database.libraryItems.update(n.id, {
          gridX: n.x,
          gridY: n.y,
          width: n.w,
          height: n.h,
        });
    });
  } catch {
    emit('error', '布局保存失败，请重试');
  }
}
const itemMenu = ref<{ item: LibraryItem; x: number; y: number }>();
function showItemMenu(event: MouseEvent, item: LibraryItem) {
  if (props.disabled || dragging.value) return;
  itemMenu.value = { item, x: event.clientX, y: event.clientY };
}
async function chooseSize(width: number, height: number) {
  if (!requireAccount()) return;
  if (itemMenu.value?.item.parent) {
    await resizeLibraryItem(itemMenu.value.item.id, width, height);
    itemMenu.value = undefined;
    return;
  }
  const grid = getGrid();
  const node = grid?.engine.nodes.find((n) => n.id === itemMenu.value?.item.id);
  if (!grid || !node) return;
  if (node.w === width && node.h === height) {
    itemMenu.value = undefined;
    return;
  }
  if (
    (node.x ?? 0) + width > DESKTOP_GRID_COLUMNS ||
    (node.y ?? 0) + height > props.rows ||
    !grid.engine.moveNodeCheck(node, { w: width, h: height, resizing: true })
  ) {
    return;
  }
  itemMenu.value = undefined;
  await saveGrid(grid);
}
watch(
  () => props.items,
  (items) => {
    const menu = itemMenu.value;
    if (!menu || menu.item.parent) return;
    // A resize write may finish just after the context menu has opened.
    const current = items.find((i) => i.id === menu.item.id);
    if (current) menu.item = current;
    else itemMenu.value = undefined;
  },
);

function cellAt(x: number, y: number) {
  if (reflow.value) return;
  const rect = gridElement.value?.getBoundingClientRect();
  if (!rect || x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return;
  return {
    column: Math.floor((x - rect.left) * DESKTOP_GRID_COLUMNS / rect.width),
    row: Math.floor((y - rect.top) * props.rows / rect.height),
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
    y + height <= props.rows &&
    grid.engine.nodes.every(
      (n) =>
        x + width <= n.x! ||
        x >= n.x! + n.w! ||
        y + height <= n.y! ||
        y >= n.y! + n.h!,
    );
  const start = cell
    ? Math.min(props.rows - height, cell.row) * DESKTOP_GRID_COLUMNS +
      Math.min(DESKTOP_GRID_COLUMNS - width, cell.column)
    : Math.max(
        -1,
        ...grid.engine.nodes.map(
          (n) => (n.y! + n.h! - 1) * DESKTOP_GRID_COLUMNS + n.x! + n.w! - 1,
        ),
      ) + 1;
  const slots = Array.from(
    { length: DESKTOP_GRID_COLUMNS * props.rows },
    (_, i) => i,
  );
  if (cell)
    slots.sort(
      (a, b) =>
        Math.abs((a % DESKTOP_GRID_COLUMNS) - (start % DESKTOP_GRID_COLUMNS)) +
        Math.abs(
          Math.floor(a / DESKTOP_GRID_COLUMNS) -
            Math.floor(start / DESKTOP_GRID_COLUMNS),
        ) -
        Math.abs((b % DESKTOP_GRID_COLUMNS) - (start % DESKTOP_GRID_COLUMNS)) -
        Math.abs(
          Math.floor(b / DESKTOP_GRID_COLUMNS) -
            Math.floor(start / DESKTOP_GRID_COLUMNS),
        ),
    );
  // After the last occupied row, wrap to earlier gaps before declaring the page full.
  const slot = slots
    .map((i) => cell ? i : (i + start) % slots.length)
    .find((i) => fits(i % DESKTOP_GRID_COLUMNS, Math.floor(i / DESKTOP_GRID_COLUMNS)));
  if (slot == null)
    throw new Error('当前页面没有足够的空位，请调整布局或切换页面');
  return {
    gridX: slot % DESKTOP_GRID_COLUMNS,
    gridY: Math.floor(slot / DESKTOP_GRID_COLUMNS),
    width,
    height,
  };
}
defineExpose({ placement, cellAt });
watch(
  () => props.automatic,
  (automatic) => {
    const grid = getGrid();
    if (!grid) return;
    grid.mode(automatic ? 'top' : 'float');
    if (automatic) grid.compact();
    void saveGrid(grid);
  },
);
const renamingFolder = ref(false);
const folderName = ref('');
function focusFolderTitle() {
  void nextTick(() =>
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
    emit('error', '文件夹名称保存失败');
  }
}
let lastFolderWheel = 0;
function wheelFolder(event: WheelEvent) {
  const viewport = (event.currentTarget as HTMLElement).querySelector('.folder-icon-grid');
  if (viewport && (event.deltaY < 0
    ? viewport.scrollTop > 1
    : viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1)) return;
  event.preventDefault();
  if (!event.deltaY || performance.now() - lastFolderWheel < 300) return;
  lastFolderWheel = performance.now();
  folderPage.value = Math.max(
    0,
    Math.min(
      pageCount.value - 1,
      folderPage.value + (event.deltaY > 0 ? 1 : -1),
    ),
  );
}
watch(expanded, () => {
  renamingFolder.value = false;
});
let mergeCandidate: LibraryItem | undefined;
let previousDragPoint: { x: number; y: number } | undefined;
const folderEntries = new Map<string, boolean>();
function folderEntry(id: string, rect: DOMRect, x: number, y: number) {
  if (!folderEntries.has(id)) {
    const p = previousDragPoint;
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
let dragBounds: { item: LibraryItem; rect: DOMRect }[] = [];
function captureDragBounds() {
  if (reflow.value || guestMode || props.disabled) return;
  dragBounds = props.items.flatMap((entry) => {
    const tile = gridElement.value?.querySelector<HTMLElement>(
      `[gs-id="${CSS.escape(entry.id)}"]`,
    );
    return tile ? [{ item: entry, rect: tile.getBoundingClientRect() }] : [];
  });
}
let suppressClickUntil = 0;
function openItem(item: LibraryItem) {
  if (performance.now() < suppressClickUntil) return;
  emit('open', item);
}
const { getGrid } = useWidgetGrid(gridElement, gridContainer, {
  fixedGrid: {
    columns: DESKTOP_GRID_COLUMNS,
    rows: props.rows,
    cellWidth: DESKTOP_GRID_CELL_WIDTH,
    cellHeight: DESKTOP_GRID_CELL_HEIGHT,
  },
  minResizeArea: (el) =>
    props.items.find((i) => i.id === el.gridstackNode?.id)?.kind === 'link'
      ? 1
      : 3,
  fitViewport: true,
  onViewport(width, height) {
    if (props.preview || !width) return;
    const space = gridContainer.value?.parentElement?.clientHeight ?? height;
    const shortHome = props.alignment === 'end' && space > 0 && space < 352;
    narrowColumns.value = width < 1040 || shortHome
      ? Math.min(DESKTOP_GRID_COLUMNS, Math.max(3, Math.floor(width / 68))) : 0;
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
    const source = props.items.find((i) => i.id === dragging.value);
    mergeCandidate = undefined;
    target.value = '';
    if (source?.kind !== 'link') return;
    const hit = dragBounds.find(
      ({ item, rect }) =>
        item.id !== source.id &&
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom,
    );
    for (const { item, rect } of dragBounds) {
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
    previousDragPoint = { x: event.clientX, y: event.clientY };
    if (!hit) return;
    if (
      vertical ||
      (hit.item.kind === 'link' &&
        event.clientY > hit.rect.top + hit.rect.height * 0.6 &&
        event.clientX > hit.rect.left + hit.rect.width * 0.25)
    ) {
      mergeCandidate = hit.item;
      target.value = hit.item.id;
      intent.value = 'merge';
      return true;
    }
  },
  onReady: syncGrid,
  onDragStart: (el) => {
    const item = props.items.find((i) => i.id === el.gridstackNode?.id);
    if (item) {
      dragging.value = item.id;
      folderEntries.clear();
      previousDragPoint = undefined;
      mergeCandidate = undefined;
      emit('drag', new DragEvent('dragstart'), item);
      beginPageDrag(
        item.id,
        item.pageId || 'default',
        el.querySelector<HTMLElement>('.widget-card') || el,
      );
    }
  },
  onStop: (grid) => {
    selection.clear();
    if (dragging.value) suppressClickUntil = performance.now() + 400;
    dragging.value = '';
    target.value = '';
    if (mergeCandidate) {
      const destination = mergeCandidate;
      mergeCandidate = undefined;
      emit('drop', destination, 'merge');
      return;
    }
    if (props.automatic) grid.compact();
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
      props.items.find((i) => i.id === n.id)?.kind,props.items.find((i) => i.id === n.id)?.widgetSize,
    );
    grid.update(el, { w: dimensions.width, h: dimensions.height });
  },
});
const selection = useGridSelection(gridContainer, gridElement, {
  getGrid,
  disabled: () => guestMode || props.disabled || reflow.value || !!expanded.value || !!itemMenu.value,
  save: saveGrid,
  error: (message) => emit('error', message),
});
const { marquee, locked: selectionLocked } = selection;
function updateGridEditing(grid: GridStack) {
  const editable = !guestMode && !props.disabled && !reflow.value;
  grid.enableMove(editable);
  grid.enableResize(editable);
}
watch(reflow, () => {
  selection.clear();
  const grid = getGrid();
  if (grid) updateGridEditing(grid);
  gridContainer.value?.scrollTo(0, 0);
}, { flush: 'post' });
// Opening an editor only changes interaction, not the saved geometry.
watch(
  () => props.disabled,
  () => {
    const grid = getGrid();
    if (grid) {
      updateGridEditing(grid);
      if (props.disabled) selection.refresh();
    }
  },
);
watch(
  () =>
    JSON.stringify(
      props.items.map((item) => [
        item.id, item.kind, item.order, item.width, item.height,
        item.gridX, item.gridY, item.widgetSize,
      ]),
    ),
  async () => {
    await nextTick();
    const grid = getGrid();
    if (grid) syncGrid(grid);
  },
);

function leaveFolder() {
  expanded.value = '';
  suppressClickUntil = performance.now() + 400;
}
function show(item: LibraryItem) {
  if (performance.now() < suppressClickUntil) return;
  expanded.value = item.id;
  folderPage.value = 0;
}
function start(event: DragEvent, item: LibraryItem) {
  if (guestMode || props.disabled) {
    event.preventDefault();
    return;
  }
  dragging.value = item.id;
  beginPageDrag(
    item.id,
    item.pageId || 'default',
    event.currentTarget as HTMLElement,
  );
  emit('drag', event, item);
}
function over(event: DragEvent, item: LibraryItem) {
  if (!dragging.value || dragging.value === item.id) return;
  event.preventDefault();
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const source = props.all.find((i) => i.id === dragging.value);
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
  emit('drop', item, intent.value);
  dragging.value = '';
  target.value = '';
}
async function keyboardResize(event: KeyboardEvent, item: LibraryItem) {
  if (event.key.startsWith("Arrow") && !requireAccount()) { event.preventDefault(); return; }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key))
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
    emit('error', '尺寸保存失败');
  }
}
const today = ref(new Date());
watch(
  () => props.items.some((item) => item.widget === 'calendar'),
  (hasCalendar, _, cleanup) => {
    if (!hasCalendar) return;
    let timer: ReturnType<typeof setTimeout>;
    function updateDate() {
      clearTimeout(timer);
      if (document.hidden) return;
      const now = new Date();
      today.value = now;
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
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
const monthDays = computed(() =>
  new Date(today.value.getFullYear(), today.value.getMonth() + 1, 0).getDate(),
);
const monthOffset = computed(
  () =>
    (new Date(today.value.getFullYear(), today.value.getMonth(), 1).getDay() +
      6) %
    7,
);
async function note(event: Event, id: string) {
  if (props.preview || props.disabled) return;
  try {
    await database.libraryItems.update(id, {
      text: (event.target as HTMLTextAreaElement).value,
    });
  } catch {
    emit('error', '便签保存失败');
  }
}
</script>
<template>
  <div v-if="narrowColumns && !guestMode" class="grid-view-switch">
    <button
      type="button"
      :aria-pressed="originalLayout"
      title="使用原始 16 列布局拖动图标和调整大小"
      @click="originalLayout = !originalLayout"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" width="14" height="14" fill="none" stroke="currentColor">
        <rect x="1.5" y="1.5" width="13" height="13" rx="3" />
        <path d="M1.5 7.5h13M7.5 1.5v13" />
      </svg>
      {{ originalLayout ? '返回自适应布局' : '调整原始布局' }}
    </button>
  </div>
  <div
    ref="gridContainer"
    class="library-grid-container"
    :class="{
      'library-preview': preview,
      'selection-locked': selectionLocked,
      'is-reflow': reflow,
      'folder-strip': folderStrip,
      'is-original': narrowColumns && originalLayout,
    }"
    :inert="preview || undefined"
    :style="{
      justifyContent: alignment === 'end' ? 'flex-end' : 'center',
      '--compact-columns': narrowColumns || undefined,
      '--desktop-icon-size': DESKTOP_ICON_SIZE + 'px',
      '--grid-natural-height': rows * DESKTOP_GRID_CELL_HEIGHT + 'px',
      '--grid-aspect': (DESKTOP_GRID_COLUMNS * DESKTOP_GRID_CELL_WIDTH) / (rows * DESKTOP_GRID_CELL_HEIGHT),
    }"
  >
    <div
      ref="gridElement"
      @pointerdown.capture="captureDragBounds"
      class="grid-stack bottom-widget-grid library-cell-grid icon-like-grid grid-guides"
      @dragover.prevent
      @drop.prevent.self="drop()"
      @dragend="
        dragging = '';
        target = '';
      "
    >
      <div class="grid-guide-cells" aria-hidden="true">
        <span v-for="cell in DESKTOP_GRID_COLUMNS * rows" :key="cell" />
      </div>
      <article
        v-for="{ item, x, y, dimensions, display } in visibleItems"
        :key="item.id"
        class="grid-stack-item"
        :class="{
          'conflict-highlight': preview && highlightIds?.includes(item.id),
        }"
        :data-kind="item.kind"
        :gs-id="item.id"
        :gs-no-move="false"
        :gs-no-resize="false"
        :gs-w="dimensions.width"
        :gs-h="dimensions.height"
        v-account-drag :data-library-id="item.id"
        :style="{
          '--cell-icon-size': item.kind === 'link'
            ? (reflow ? 48 : DESKTOP_ICON_SIZE) * Math.min(display.width, display.height) + 'px'
            : undefined,
          '--link-content-offset': item.kind === 'link' && !reflow
            ? (linkOffsets.get(item.id) ?? 0) + 'px' : undefined,
          gridColumn: reflow
            ? (narrowColumns <= 4 && display.width >= 3 && item.kind !== 'link'
              ? '1 / -1'
              : 'span ' + display.width)
            : undefined,
          gridRow: reflow ? 'span ' + display.height : undefined,
          '--folder-width': folderStrip ? display.width * 84 + 'px' : undefined,
          '--folder-height': folderStrip ? display.height * 94 + 'px' : undefined,
          order: reflow ? y * DESKTOP_GRID_COLUMNS + x : undefined,
        }"
        :data-width="dimensions.width"
        :data-height="dimensions.height"
        draggable="false"
        @contextmenu.prevent.stop="showItemMenu($event, item)"
        @dragover.stop="over($event, item)"
        @drop.prevent.stop="drop(item)"
      >
        <div
          class="grid-stack-item-content widget-card cell-tile"
          :class="{
            'cell-panel glass-surface desktop-card-glass': item.kind !== 'link',
            'is-dragging': dragging === item.id,
            'cell-sort': target === item.id && intent === 'sort',
            'cell-merge': target === item.id && intent === 'merge',
          }"
        >
          <button
            v-if="item.kind === 'link'"
            class="cell-link glass-interaction-owner"
            :aria-label="'打开收藏 ' + item.name"
            @click="openItem(item)"
          >
            <span class="cell-icon glass-interaction-target"
              ><WorkspaceFavicon
                :src="item.icon"
                :page-url="item.url"
                :title="item.name"
            /></span>
          </button>
          <template v-else-if="item.kind === 'folder'">
            <button
              class="folder-border"
              :aria-label="'打开文件夹 ' + item.name"
              @click="show(item)"
            ></button>
            <div
              class="folder-cells"
              :data-columns="display.width"
              :data-rows="display.height"
              :style="{
                gridTemplateColumns: '1fr',
                gridTemplateRows: '1fr',
              }"
            >
              <FolderPreviewIcons
                :items="folderContents.get(item.id) ?? []"
                :columns="display.width"
                :rows="display.height"
                :disabled="disabled"
                @open="emit('open', $event)"
                @error="emit('error', $event)"
              />
            </div>
          </template>
          <div
            v-else
            class="cell-widget"
            :data-widget="item.widget"
            :class="{ 'single-row': display.height === 1, 'single-column': display.width === 1 }"
          >
            <template v-if="item.widget === 'calendar'"
              ><header>
                {{ today.getFullYear() }}年{{ today.getMonth() + 1 }}月
              </header>
              <div
                v-if="
                  display.width > 1 && display.height > 1
                "
                class="calendar"
              >
                <span
                  v-for="day in ['一', '二', '三', '四', '五', '六', '日']"
                  :key="day"
                  >{{ day }}</span
                ><i v-for="blank in monthOffset" :key="'b' + blank"></i
                ><b
                  v-for="day in monthDays"
                  :key="day"
                  :class="{ today: day === today.getDate() }"
                  >{{ day }}</b
                >
              </div>
              <strong v-else>{{ today.getDate() }}</strong></template
            >
            <template v-else-if="item.widget === 'weather'"
              ><strong>☀ 24°</strong><span>晴 · 18°～26°</span
              ><small>示例天气</small></template
            >
            <template v-else
              ><header v-if="display.height > 1">{{ item.name }}</header>
              <span
                v-else-if="display.width > 1 && !preview && !guestMode && !reflow"
                class="note-grip"
                aria-hidden="true"
                title="拖动便签"
              ></span>
              <textarea
                :value="item.text"
                :aria-label="item.name"
                v-account-edit @beforeinput="!requireAccount() && $event.preventDefault()" @keydown="guestMode && $event.key.length === 1 && !requireAccount() && $event.preventDefault()" placeholder="记下一点灵感…" :readonly="guestMode"
                @pointerdown.stop
                @dragstart.prevent.stop
                @input="note($event, item.id)"
              ></textarea>
            </template>
          </div>
          <div v-if="managing" class="cell-actions">
            <button
              v-if="item.kind === 'link'"
              class="glass-control glass-interactive"
              :aria-label="'编辑 ' + item.name"
              @click="emit('edit', item)"
            >
              编辑</button
            ><button
              class="glass-control glass-interactive"
              :aria-label="'删除 ' + item.name"
              @click="emit('remove', item)"
            >
              删除
            </button>
          </div>
          <button
            v-if="!preview && !reflow" v-account-edit
            class="cell-resize"
            :aria-label="'调整大小 ' + item.name"
            title="拖动调整大小，也可用方向键"
            @keydown="keyboardResize($event, item)"
            @dragstart.prevent.stop
          ></button>
        </div>
        <component
          :is="item.kind === 'widget' ? 'span' : 'button'"
          class="tile-caption cell-label desktop-icon-caption"
          :class="{ 'folder-caption': item.kind === 'folder' }"
          :title="item.name"
          :aria-label="
            item.kind === 'folder'
              ? '展开 ' + item.name
              : item.kind === 'link'
                ? '打开收藏 ' + item.name
                : undefined
          "
          @click.stop="
            item.kind === 'folder'
              ? show(item)
              : item.kind === 'link'
                ? openItem(item)
                : undefined
          "
          >{{ item.name }}</component
        >
      </article>
    </div>
  </div>
  <Teleport to="body">
    <div
      v-if="marquee"
      class="grid-selection-box"
      aria-hidden="true"
      :style="{
        left: marquee.left + 'px',
        top: marquee.top + 'px',
        width: marquee.width + 'px',
        height: marquee.height + 'px',
      }"
    />
  </Teleport>
  <GridItemMenu
    v-if="itemMenu"
    :key="itemMenu.item.id"
    :item="itemMenu.item"
    :max-rows="rows"
    :x="itemMenu.x"
    :y="itemMenu.y"
    @close="itemMenu = undefined"
    @resize="chooseSize"
    @edit="
      emit('edit', itemMenu.item);
      itemMenu = undefined;
    "
    @remove="
      emit('remove', itemMenu.item);
      itemMenu = undefined;
    "
  />
  <BaseDialog
    :open="!!folder"
    :width="folderDialogWidth(expandedLinks.length)"
    folder
    :title="folder?.name || '文件夹'"
    @update:open="expanded = ''"
  >
    <template #title>
      <form v-if="renamingFolder" @submit.prevent="renameFolder">
        <input
          v-model="folderName"
          aria-label="文件夹名称"
          maxlength="80"
          required
          @keydown.esc.stop="renamingFolder = false"
          @blur="renameFolder"
        />
      </form>
      <button
        v-else
        v-account-edit class="folder-title"
        @click="
          renamingFolder = true;
          folderName = folder?.name || '';
          focusFolderTitle();
        "
      >
        {{ folder?.name }}
      </button>
    </template>
    <div class="expanded-folder" @wheel.stop="wheelFolder">
      <FolderIconGrid
        :items="expandedLinks"
        :columns="FOLDER_DIALOG_COLUMNS"
        :rows="FOLDER_DIALOG_ROWS"
        :page="folderPage"
        labels
        :disabled="disabled"
        @open="openItem"
        @escape="leaveFolder"
        @contextmenu="showItemMenu"
        @error="emit('error', $event)"
      />
    </div>
    <nav v-if="pageCount > 1" class="folder-pages" aria-label="文件夹翻页">
      <button
        v-for="n in pageCount"
        :key="n"
        class="glass-control glass-interactive"
        :aria-pressed="folderPage === n - 1"
        :aria-label="`文件夹第 ${n} 页`"
        @click="folderPage = n - 1"
      >
        <span aria-hidden="true" class="folder-page-dot" />
      </button>
    </nav>
  </BaseDialog>
</template>
<style scoped>
.selection-locked .library-cell-grid > .grid-stack-item {
  cursor: pointer;
}
/* Nested folder grids explicitly enable pointer events; override every child
   so the outer card owns the complete selection drag surface. */
.selection-locked .library-cell-grid > .grid-stack-item :deep(*) {
  pointer-events: none !important;
}
.selection-locked :deep(.ui-resizable-handle),
.selection-locked .cell-resize {
  display: none !important;
}
.grid-stack-item.grid-selected {
  --tile-highlight-color: #fff;
}
.library-preview .grid-stack-item.conflict-highlight {
  --tile-highlight-color: #feb43f;
}
.grid-stack-item:is(.grid-selected, .conflict-highlight)[data-kind='link']
  > .cell-tile,
.grid-stack-item:is(.grid-selected, .conflict-highlight)[data-kind='link']
  > .cell-tile
  > .cell-link {
  overflow: visible;
}
.grid-stack-item:is(.grid-selected, .conflict-highlight)
  > .cell-tile
  > .cell-link
  > .cell-icon.glass-interaction-target,
.grid-stack-item:is(.grid-selected, .conflict-highlight)
  > .cell-tile.cell-panel {
  outline: 2px solid var(--tile-highlight-color, #fff);
  outline-offset: 0;
}
/* Selection and conflict frames share the same exterior glass boundary. */
.grid-stack-item:is(.grid-selected, .conflict-highlight)
  > .cell-tile.cell-panel.desktop-card-glass {
  clip-path: none;
}
</style>
<style scoped>
.library-grid-container {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.grid-view-switch {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  height: 32px;
}
.grid-view-switch button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border-radius: 16px;
  font-size: 12px;
  background: color-mix(in srgb, var(--theme-control) 94%, transparent);
  box-shadow: inset 0 0 0 1px var(--theme-border);
  color: var(--theme-text);
  transition: background 150ms ease;
}
.grid-view-switch button:hover {
  background: var(--theme-hover);
}
.library-grid-container:is(.is-reflow, .is-original) {
  height: 100% !important;
  min-height: 0 !important;
  max-height: none !important;
  aspect-ratio: auto !important;
  justify-content: safe center !important;
  overflow: auto;
  overscroll-behavior: contain;
}
.grid-view-switch + .library-grid-container {
  height: calc(100% - 32px) !important;
}
.is-original {
  align-items: flex-start;
}
.is-original > .library-cell-grid,
.is-reflow > .library-cell-grid {
  transform: none !important;
  margin: 0 !important;
}
.is-reflow > .library-cell-grid {
  display: grid;
  grid-template-columns: repeat(var(--compact-columns), minmax(0, 1fr));
  grid-auto-rows: 94px;
  justify-content: center;
  width: min(100%, 1344px) !important;
  height: auto !important;
  min-height: 0 !important;
  max-height: none !important;
}
.is-reflow.folder-strip > .library-cell-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}
.is-reflow.folder-strip .library-cell-grid > .grid-stack-item {
  flex: 0 0 min(100%, var(--folder-width));
  height: var(--folder-height) !important;
}
.is-reflow .grid-guide-cells,
.is-reflow :deep(.ui-resizable-handle) {
  display: none !important;
}
.is-reflow .library-cell-grid > .grid-stack-item {
  position: relative !important;
  inset: auto !important;
  width: auto !important;
  height: auto !important;
  min-width: 0;
  min-height: 0;
  transition: none;
}
.library-grid-container:not(.is-reflow, .is-original) .tile-caption {
  font-size: clamp(12px, calc(12px / var(--grid-scale, 1)), 16px) !important;
}
.is-reflow .tile-caption,
.is-original .tile-caption {
  font-size: 12px !important;
}
.is-reflow .cell-widget {
  padding: 8px;
}
.is-reflow .folder-cells {
  inset-inline: 6px;
}
.is-reflow .folder-cells :deep(.folder-icon) {
  max-width: 100%;
  max-height: 100%;
}
.cell-tile {
  min-width: 0;
  min-height: 0;
  border-radius: 20px;
}
.cell-panel {
  overflow: hidden;
}
.cell-link {
  border: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 100%;
  padding: 6px;
  border-radius: 16px;
  background: transparent;
  color: white;
  font-size: 11px;
  overflow: hidden;
}
.cell-label {
  display: block;
  min-width: 0;
  flex-shrink: 0;
  width: 100%;
  white-space: nowrap;
  text-align: center;
  text-overflow: ellipsis;
  overflow: hidden;
}
.folder-border {
  border: 0;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  background: transparent;
  cursor: pointer;
  border-radius: inherit;
}
.folder-cells {
  position: absolute;
  inset: 14px;
  inset-block: clamp(0px, calc((100% - 48px) / 2), 14px);
  display: grid;
  gap: 0;
  pointer-events: none;
}
.folder-cells .cell-icon {
  width: min(48px, 100%);
  height: auto;
  aspect-ratio: 1;
}
.folder-cells .cell-link {
  pointer-events: auto;
  padding: 0;
}
/* Captions and drag guides use the same reserved space below the content. */
.library-cell-grid {
  margin-inline: 0;
  --grid-caption-space: 20px;
}
/* Keep every name outside the card, within its allocated grid cell. */
.library-cell-grid > .grid-stack-item > .cell-tile {
  bottom: calc(var(--gs-item-margin-bottom, 8px) + var(--grid-caption-space));
}
.tile-caption {
  border: 0;
  position: absolute;
  bottom: var(--gs-item-margin-bottom, 8px);
  left: var(--gs-item-margin-left, 8px);
  right: var(--gs-item-margin-right, 8px);
  width: auto;
}

.library-cell-grid > [data-kind='link'] > .tile-caption {
  top: calc(
    var(--gs-item-margin-top, 8px) + var(--link-content-offset, 0px) +
      min(
        var(--cell-icon-size),
        100% - var(--gs-item-margin-top, 8px) -
          var(--gs-item-margin-bottom, 8px) - var(--grid-caption-space)
      ) +
      4px
  );
  bottom: auto;
}
.cell-tile > .cell-link {
  padding: var(--link-content-offset, 0px) 0 0;
  justify-content: flex-start;
}

.cell-tile > .cell-link > .cell-icon {
  max-width: 100%;
  max-height: 100%;
}
.cell-resize {
  position: absolute;
  z-index: 5;
  right: 0;
  bottom: 0;
  width: 23px;
  height: 23px;
  background: transparent;
  color: white;
  font-size: 22px !important;
  cursor: nwse-resize;
  touch-action: none;
  pointer-events: none;
}
.cell-resize:focus-visible {
  transform: rotate(90deg);
  background: url('/images/resize-corner.png') center / 16px 16px no-repeat;
}
.cell-sort {
  box-shadow: -5px 0 0 -2px white;
}
.cell-merge::after {
  box-shadow: none !important;
  border: 0 !important;
}
.cell-merge {
  outline: none;
  border-color: transparent !important;
  box-shadow: none !important;
}
.cell-actions {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 6;
  display: flex;
  gap: 3px;
  font-size: 10px;
}
.cell-actions button {
  border-radius: 6px;
  padding: 4px;
}
.cell-widget {
  height: 100%;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  overflow: hidden;
}
.cell-widget header {
  font-size: 12px;
  font-weight: 600;
}
.cell-widget strong {
  font-size: 30px;
  line-height: 1;
}
.cell-widget small {
  font-size: 10px;
  opacity: 0.65;
}
.cell-widget textarea {
  border: 0 !important;
  flex: 1;
  min-height: 0;
  width: 100%;
  resize: none;
  background: transparent;
  color: inherit;
  font-size: 13px;
}
.cell-widget textarea::placeholder {
  color: currentColor;
  opacity: 0.82;
}
.cell-widget.single-row {
  padding-block: 5px;
  align-items: center;
  justify-content: center;
  flex-direction: row;
  gap: 10px;
}
.cell-widget.single-column {
  padding-inline: 6px;
  text-align: center;
  justify-content: center;
}
.cell-widget.single-row[data-widget='weather'] {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: 1fr 1fr;
  gap: 0 12px;
  font-size: 13px;
  line-height: 1.25;
}
.cell-widget.single-row[data-widget='weather'] strong {
  grid-row: 1 / -1;
  font-size: 25px;
  white-space: nowrap;
}
.cell-widget.single-row[data-widget='weather'] small {
  font-size: 11px;
  opacity: 0.85;
}
.cell-widget.single-row textarea {
  align-self: stretch;
  min-width: 0;
}
.cell-widget:has(.note-grip) {
  padding-inline-start: 4px;
  gap: 2px;
}
.note-grip {
  display: grid;
  place-items: center;
  flex: 0 0 26px;
  align-self: stretch;
  cursor: grab;
  touch-action: none;
}
.note-grip::before {
  content: '';
  width: 10px;
  height: 20px;
  background: radial-gradient(circle, currentColor 1.2px, transparent 1.4px) center / 5px 5px;
  opacity: 0.55;
  transition: opacity 140ms ease;
}
.note-grip:hover::before {
  opacity: 1;
}
.note-grip:active {
  cursor: grabbing;
}
.cell-widget[data-widget='calendar'] {
  padding-block: 9px;
  gap: 4px;
}
.calendar {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  grid-auto-rows: minmax(0, 1fr);
  align-items: center;
  flex: 1;
  min-height: 0;
  gap: 1px 3px;
  font-size: 11px;
  line-height: 1.25;
  text-align: center;
  overflow: hidden;
}
.calendar b {
  font-weight: 400;
  border-radius: 5px;
}
.calendar .today {
  font-weight: 700;
  background: var(--theme-text);
  color: var(--theme-panel);
}
.expanded-folder {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
}
.folder-close {
  margin-top: 12px;
  padding: 6px 12px;
  border-radius: 10px;
}
.folder-pages {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 14px;
}
.folder-pages button {
  border-radius: 8px;
  padding: 6px 10px;
}

.folder-title {
  color: inherit;
  background: none;
  border: 0;
  font: inherit;
  cursor: text;
}
.folder-dialog input {
  max-width: 100%;
  color: inherit;
  background: rgb(239 239 237 / 12%);
  border: 0;
  border-radius: 8px;
  padding: 8px;
  text-align: center;
}
.folder-pages button {
  width: 20px;
  height: 20px;
  padding: 6px;
  background: transparent;
  border: 0;
}
.folder-page-dot {
  display: block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--wall-ink);
  opacity: 0.4;
}
.folder-pages button[aria-pressed='true'] .folder-page-dot {
  opacity: 1;
}
</style>

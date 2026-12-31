import { dockPages } from '../shortcuts/actions';
import { accountStorage } from '../../shared/storage/account';
import { signal } from '@preact/signals-react';
import { DESKTOP_GRID_COLUMNS, DESKTOP_ICON_SIZE } from './grid-config';
import type { GridStack } from 'gridstack';
import { BoundedWidgetEngine } from '../../shared/BoundedWidgetEngine';
import { database } from '../../shared/storage/database';
import { moveLibraryItem } from './library';

export const pageDragError = signal('');
export const dockIncomingItemId = signal('');
export const dockInsertBeforeId = signal('');
export const pageDragActive = signal(false);
export const folderDragItemId = signal('');
type FolderSlot = { folder: string; index: number };
export const folderSlot = signal<FolderSlot>();
let session:
  | {
      id: string;
      source: string;
      target: string;
      ghost: HTMLElement;
      original: HTMLElement;
      originalVisibility: string;
      offsetX: number;
      offsetY: number;
      sourceBounds?: DOMRect;
      switched: boolean;
      fromFolder?: boolean;
      sourceFolder?: string;
      dockEligible?: boolean;
    }
  | undefined;
let hover = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let navigate: ((id: string) => void) | undefined;
let point = { x: 0, y: 0 };
export function beginPageDrag(
  id: string,
  source: string,
  element: HTMLElement,
  pointer?: MouseEvent,
) {
  cancelPageDrag();
  const isFolder = !!element.querySelector('.folder-cells');
  const visual = isFolder
    ? element
    : element.querySelector<HTMLElement>('.cell-icon, .folder-icon') || element;
  const rect = visual.getBoundingClientRect();
  const ghost = visual.cloneNode(true) as HTMLElement;
  const appearance = getComputedStyle(visual);
  for (const property of [
    'background',
    'backdrop-filter',
    '-webkit-backdrop-filter',
    'border-radius',
    'padding',
    'box-sizing',
    'color',
  ])
    ghost.style.setProperty(property, appearance.getPropertyValue(property));
  for (const property of appearance)
    if (property.startsWith('--'))
      ghost.style.setProperty(property, appearance.getPropertyValue(property));
  const original = element.closest<HTMLElement>('.grid-stack-item') || element;
  ghost.removeAttribute('id');
  ghost.classList.add('desktop-transfer-preview');
  ghost.inert = true;
  for (const child of ghost.querySelectorAll<HTMLElement>('*'))
    child.style.setProperty('pointer-events', 'none', 'important');
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    position: 'fixed',
    // The previous drag owner can already be hidden at the hand-off.
    visibility: 'visible',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: '2147483002',
    right: 'auto',
    bottom: 'auto',
    boxShadow: 'none',
    outline: 'none',
    border: '0',
    opacity: '0.8',
    display: 'none',
    transform: 'none',
    transition: 'none',
  });
  if (isFolder) {
    ghost.replaceChildren();
    Object.assign(ghost.style, {
      width: `${DESKTOP_ICON_SIZE}px`,
      height: `${DESKTOP_ICON_SIZE}px`,
      display: 'none',
      padding: '6px',
      borderRadius: '15px',
      gridTemplateColumns: 'repeat(3, 1fr)',
      gridTemplateRows: 'repeat(3, 1fr)',
      gap: '3px',
      overflow: 'hidden',
    });
    for (const icon of [
      ...element.querySelectorAll<HTMLElement>('.folder-icon'),
    ].slice(0, 9)) {
      const mini = icon.cloneNode(true) as HTMLElement;
      Object.assign(mini.style, {
        width: '100%',
        height: '100%',
        minWidth: '0',
        padding: '0',
        borderRadius: '4px',
      });
      ghost.append(mini);
    }
  }
  if (visual !== element) {
    ghost.style.background = 'transparent';
    ghost
      .querySelectorAll<HTMLElement>('img, .workspace-favicon')
      .forEach((child) => {
        Object.assign(child.style, {
          width: '100%',
          height: '100%',
          background: 'transparent',
          objectFit: 'contain',
        });
      });
  }
  session = {
    id,
    source,
    target: source,
    ghost,
    switched: false,
    original,
    originalVisibility: original.style.visibility,
    offsetX: isFolder
      ? DESKTOP_ICON_SIZE / 2
      : pointer
        ? pointer.clientX - rect.left
        : rect.width / 2,
    offsetY: isFolder
      ? DESKTOP_ICON_SIZE / 2
      : pointer
        ? pointer.clientY - rect.top
        : rect.height / 2,
    sourceBounds: element
      .closest('.library-cell-grid')
      ?.getBoundingClientRect(),
  };
  const started = session;
  void database.libraryItems
    .get(id)
    .then((item) => {
      if (session === started)
        started.dockEligible =
          (source !== '__dock' || !!item?.parent) &&
          (item?.kind === 'link' || item?.kind === 'folder');
    })
    .catch(() => {});
  pageDragError.value = '';
  pageDragActive.value = true;
}
export function beginFolderDrag(
  id: string,
  source: string,
  element: HTMLElement,
  event: MouseEvent,
  sourceFolder: string,
  grab?: { x: number; y: number },
) {
  beginPageDrag(id, source, element, event);
  if (!session) return;
  session.fromFolder = true;
  session.sourceFolder = sourceFolder;
  const bounds = element.getBoundingClientRect();
  session.offsetX = grab?.x ?? bounds.width / 2;
  session.offsetY = grab?.y ?? bounds.height / 2;
  folderDragItemId.value = id;
  session.switched = true;
  session.ghost.style.opacity = '1';
  session.ghost.style.display = session.ghost.querySelector('.folder-icon')
    ? 'grid'
    : 'block';
  session.ghost.style.boxShadow = 'none';
  session.ghost.style.border = '0';
  session.ghost.style.outline = 'none';
  document.body.append(session.ghost);
  move(event);
}
export function beginDockDrag(id: string, element: HTMLElement) {
  beginPageDrag(id, '__dock', element);
  if (!session) return;
  session.fromFolder = true;
  session.switched = true;
  session.target =
    document.querySelector<HTMLElement>(
      '[data-library-page-id]:has([aria-current="page"])',
    )?.dataset.libraryPageId ||
    document.querySelector<HTMLElement>('.library-cell-grid')?.dataset.pageId ||
    'home';
}
export function cancelPageDrag() {
  dockIncomingItemId.value = '';
  dockInsertBeforeId.value = '';
  pageDragActive.value = false;
  folderDragItemId.value = '';
  folderSlot.value = undefined;
  clearTimeout(timer);
  hover = '';
  session?.ghost.remove();
  if (session) session.original.style.visibility = session.originalVisibility;
  session = undefined;
}
/** Use the grid geometry, not a moving icon's hover box, to keep the
 * insertion slot still while the destination preview makes room. */
function folderDestination(
  hit: Element | null,
  event: MouseEvent | DragEvent,
): FolderSlot | undefined {
  if (!session?.sourceFolder) return;
  const preview = hit
    ?.closest('.cell-panel')
    ?.querySelector<HTMLElement>('[data-folder-preview]');
  const folder = preview?.dataset.folderPreview;
  if (!preview || !folder || preview.dataset.disabled === 'true') return;
  const cols = Number(preview.parentElement?.dataset.columns);
  const rows = Number(preview.parentElement?.dataset.rows);
  const rect = preview.getBoundingClientRect();
  if (!cols || !rows || !rect.width || !rect.height) return;
  const col = Math.min(
    cols - 1,
    Math.max(0, Math.floor(((event.clientX - rect.left) * cols) / rect.width)),
  );
  const row = Math.min(
    rows - 1,
    Math.max(0, Math.floor(((event.clientY - rect.top) * rows) / rect.height)),
  );
  const available =
    Number(preview.dataset.count) - Number(folder === session.sourceFolder);
  return { folder, index: Math.max(0, Math.min(available, row * cols + col)) };
}
function move(event: MouseEvent | DragEvent) {
  if (!session) return;
  point = { x: event.clientX, y: event.clientY };
  const hit = document.elementFromPoint(point.x, point.y);
  const overDock = hit?.closest('.desktop-dock');
  const slot = folderDestination(hit, event);
  const prior = folderSlot.peek();
  if (prior?.folder !== slot?.folder || prior?.index !== slot?.index)
    folderSlot.value = slot;
  dockIncomingItemId.value = session.dockEligible && overDock ? session.id : '';
  if (dockIncomingItemId.value && overDock) {
    const container = overDock.querySelector<HTMLElement>('.dock-items');
    if (container) {
      const x =
        point.x - container.getBoundingClientRect().left + container.scrollLeft;
      const placeholder =
        container.querySelector<HTMLElement>('.dock-incoming');
      // Keep the slot stable while the pointer is inside its reserved space.
      if (
        !placeholder ||
        x < placeholder.offsetLeft ||
        x > placeholder.offsetLeft + placeholder.offsetWidth
      ) {
        const entries = [
          ...container.querySelectorAll<HTMLElement>('.dock-entry'),
        ].slice(dockPages.length);
        dockInsertBeforeId.value =
          entries.find((el) => x < el.offsetLeft + el.offsetWidth / 2)?.dataset
            .dockId || '';
      }
    }
  } else dockInsertBeforeId.value = '';

  if (event.type === 'dragover') event.preventDefault();
  session.ghost.style.left = `${point.x - session.offsetX}px`;
  session.ghost.style.top = `${point.y - session.offsetY}px`;
  if (!session.switched && session.sourceBounds) {
    const r = session.sourceBounds;
    const outside =
      point.x < r.left ||
      point.x > r.right ||
      point.y < r.top ||
      point.y > r.bottom;
    session.original.style.visibility = outside
      ? 'hidden'
      : session.originalVisibility;
    if (outside) {
      document.body.append(session.ghost);
      session.ghost.style.display = session.ghost.querySelector('.folder-icon')
        ? 'grid'
        : 'block';
      session.ghost.style.opacity = '1';
    } else session.ghost.remove();
  }
  const row = [
    ...document.querySelectorAll<HTMLElement>('[data-library-page-id]'),
  ].find((el) => {
    const r = el.getBoundingClientRect();
    return (
      point.x >= r.left &&
      point.x <= r.right &&
      point.y >= r.top &&
      point.y <= r.bottom
    );
  });
  const id = row?.dataset.libraryPageId || '';
  if (id === hover) return;
  clearTimeout(timer);
  hover = id;
  if (!id || id === session.target) return;
  timer = setTimeout(() => {
    if (!session || hover !== id) return;
    session.target = id;
    session.switched = true;
    document.body.append(session.ghost);
    session.ghost.style.display = session.ghost.querySelector('.folder-icon')
      ? 'grid'
      : 'block';
    // End the old GridStack helper before its page unmounts. This is not a user drop.
    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, button: 0 }),
    );
    navigate?.(id);
  }, 320);
}
async function finish(event: MouseEvent | DragEvent) {
  if (!event.isTrusted || !session) return;
  const transfer = session;
  const dock = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest('.desktop-dock');
  if (dock && (transfer.source !== '__dock' || transfer.dockEligible)) {
    const before = dockInsertBeforeId.value;
    const ordered = [...dock.querySelectorAll<HTMLElement>('.dock-entry')]
      .map((el) => el.dataset.dockId!)
      .filter((id) => id !== transfer.id);
    const index = before ? ordered.indexOf(before) : ordered.length;
    ordered.splice(
      Math.max(dockPages.length, index < 0 ? ordered.length : index),
      0,
      transfer.id,
    );
    cancelPageDrag();
    dockIncomingItemId.value = transfer.dockEligible ? transfer.id : '';
    dockInsertBeforeId.value = before;
    try {
      await database.transaction(
        'rw',
        database.libraryItems,
        database.preferences,
        async () => {
          const item = await database.libraryItems.get(transfer.id);
          if (!item || (item.kind !== 'link' && item.kind !== 'folder')) return;
          await database.libraryItems.update(item.id, {
            pageId: '__dock',
            parent: '',
          });
          if (item.kind === 'folder')
            await database.libraryItems
              .where('parent')
              .equals(item.id)
              .modify({ pageId: '__dock' });
          await database.preferences.put({ id: 'dockOrder', value: ordered });
        },
      );
      accountStorage.setItem('duoyu-dock-order', JSON.stringify(ordered));
      window.dispatchEvent(new Event('duoyu-sync-preferences'));
    } catch (error) {
      pageDragError.value =
        error instanceof Error ? error.message : '移入 Dock 失败';
    } finally {
      dockIncomingItemId.value = '';
      dockInsertBeforeId.value = '';
    }
    return;
  }
  if (dock && transfer.source === '__dock') {
    cancelPageDrag();
    return;
  }
  if (!transfer.switched) {
    cancelPageDrag();
    return;
  }
  event.preventDefault();
  const target = document.elementFromPoint(event.clientX, event.clientY);
  const slot = folderDestination(target, event);
  if (slot && transfer.sourceFolder) {
    cancelPageDrag();
    try {
      await moveLibraryItem(transfer.id, slot.folder, undefined, {
        sourceFolder: transfer.sourceFolder,
        sourcePage: transfer.source,
        targetPage: transfer.target,
        index: slot.index,
      });
    } catch (error) {
      pageDragError.value =
        error instanceof Error ? error.message : '移动网址失败，请重试';
    }
    return;
  }
  const valid = target?.closest(
    '.library-scroll,.library-page-menu,.desktop-library',
  );
  const grid = document.querySelector<HTMLElement & { gridstack?: GridStack }>(
    '.library-cell-grid',
  );
  const rect = grid?.getBoundingClientRect();
  const rows = grid?.gridstack?.opts.maxRow || 8;
  const x = rect
    ? Math.max(
        0,
        Math.floor(
          (event.clientX - rect.left) / (rect.width / DESKTOP_GRID_COLUMNS),
        ),
      )
    : 0;
  const y = rect
    ? Math.max(0, Math.floor((event.clientY - rect.top) / (rect.height / rows)))
    : 0;
  cancelPageDrag();
  if (!valid || (!transfer.fromFolder && transfer.target === transfer.source))
    return;
  if (
    transfer.fromFolder &&
    (!rect ||
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom)
  )
    return;
  try {
    await database.transaction(
      'rw',
      database.libraryItems,
      database.libraryPages,
      async () => {
        if (
          transfer.target !== 'home' &&
          !(await database.libraryPages.get(transfer.target))
        )
          throw new Error('目标页面已被删除');
        const item = await database.libraryItems.get(transfer.id);
        if (!item) return;
        const siblings = await database.libraryItems
          .where('pageId')
          .equals(transfer.target)
          .filter((i) => !i.parent)
          .toArray();
        let dropX = x;
        let dropY = y;
        // A compact view has no direct mapping from pointer to desktop cells.
        const reflow = grid?.parentElement?.classList.contains('is-reflow');
        if ((transfer.fromFolder || reflow) && grid?.gridstack && rect) {
          const live = grid.gridstack;
          const engine = new BoundedWidgetEngine({
            column: DESKTOP_GRID_COLUMNS,
            maxRow: rows,
            mode: 'float',
          });
          for (const node of live.engine.nodes)
            engine.addNode({
              id: node.id,
              x: node.x,
              y: node.y,
              w: node.w,
              h: node.h,
            });
          const w = Math.min(item.width || 1, DESKTOP_GRID_COLUMNS);
          const h = Math.min(item.height || 1, rows);
          const incoming = { id: item.id, w, h, autoPosition: true };
          if (!engine.willItFit(incoming))
            throw new Error('当前页面没有足够空间');
          const node = engine.addNode(incoming);
          if (reflow) {
            dropX = node.x!;
            dropY = node.y!;
          } else {
            dropX = Math.min(DESKTOP_GRID_COLUMNS - w, x);
            dropY = Math.min(rows - h, y);
            if (
              !engine.moveSelection(
                new Set([item.id]),
                dropX - node.x!,
                dropY - node.y!,
              )
            )
              throw new Error('当前页面没有足够空间');
            const previous = new Map(
              siblings.map((sibling) => [sibling.id, sibling]),
            );
            for (const placed of engine.nodes) {
              if (!placed.id || placed.id === item.id) continue;
              const before = previous.get(placed.id);
              if (
                !before ||
                (before.gridX === placed.x && before.gridY === placed.y)
              )
                continue;
              await database.libraryItems.update(placed.id, {
                gridX: placed.x,
                gridY: placed.y,
              });
            }
          }
        }
        await database.libraryItems.update(item.id, {
          pageId: transfer.target,
          parent: '',
          gridX: dropX,
          gridY: dropY,
          order: Math.max(-1, ...siblings.map((i) => i.order)) + 1,
        });
        if (item.kind === 'folder')
          await database.libraryItems
            .where('parent')
            .equals(item.id)
            .modify({ pageId: transfer.target });
      },
    );
  } catch (e) {
    pageDragError.value = e instanceof Error ? e.message : '跨页移动失败';
  }
}
function cancelFolderTransfer() {
  if (session?.sourceFolder) cancelPageDrag();
}
function nativeEnd() {
  if (session && !session.switched) cancelPageDrag();
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' && session) {
    event.preventDefault();
    cancelPageDrag();
  }
}
export function connectPageDrag(select: (id: string) => void) {
  navigate = select;
  document.addEventListener('mousemove', move, true);
  document.addEventListener('dragover', move, true);
  document.addEventListener('dragend', nativeEnd, true);
  document.addEventListener('mouseup', finish, true);
  document.addEventListener('drop', finish, true);
  document.addEventListener('keydown', key, true);
  window.addEventListener('blur', cancelPageDrag);
  window.addEventListener('pagehide', cancelPageDrag);
  window.addEventListener('pointercancel', cancelFolderTransfer);
  return () => {
    cancelPageDrag();
    navigate = undefined;
    document.removeEventListener('mousemove', move, true);
    document.removeEventListener('dragover', move, true);
    document.removeEventListener('dragend', nativeEnd, true);
    document.removeEventListener('mouseup', finish, true);
    document.removeEventListener('drop', finish, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('blur', cancelPageDrag);
    window.removeEventListener('pagehide', cancelPageDrag);
    window.removeEventListener('pointercancel', cancelFolderTransfer);
  };
}

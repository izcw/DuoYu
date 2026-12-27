<script setup lang="ts">
import { vAccountDrag } from '../auth/edit-access';
import { accountStorage, guestMode, scopedKey } from '../../shared/storage/account';
import { computed, ref, shallowRef, onUnmounted, watch } from 'vue';
import { liveQuery } from 'dexie';
import { database, type LibraryItem } from '../../shared/storage/database';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon.vue';
import {
  beginDockDrag,
  cancelPageDrag,
  dockIncomingItemId,
  dockInsertBeforeId,
} from '../library/page-drag';
import { openWebTab } from '../../shared/open-web-tab';
import { dockPages, isDockPage, shortcutActions, type DockPage } from '../shortcuts/actions';
import BaseDialog from '../../shared/components/base/BaseDialog.vue';
import FolderIconGrid from '../library/FolderIconGrid.vue';
import {
  FOLDER_DIALOG_COLUMNS,
  folderDialogWidth,
  FOLDER_DIALOG_ROWS,
} from '../library/grid-config';
import { createDragLanding } from '../../shared/drag-landing';
import ReorderTransition from '../../shared/components/base/ReorderTransition.vue';

const props = defineProps<{
  activePage?: DockPage;
  hidden?: boolean;
}>();
const emit = defineEmits<{ navigate: [page: DockPage] }>();
const defaults = [...dockPages, 'duoyu-translate'];
function scrollDock(event: WheelEvent) {
  if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const items = (event.currentTarget as HTMLElement).querySelector('.dock-items');
  if (!items || items.scrollWidth <= items.clientWidth) return;
  event.preventDefault();
  items.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
}
const dragPreview = createDragLanding();
const storageKey = 'duoyu-dock-order';
function readOrder(): string[] {
  try {
    const saved: unknown = JSON.parse(
      accountStorage.getItem(storageKey) || '[]',
    );
    if (Array.isArray(saved))
      return [
        ...new Set([
          ...saved.filter((id): id is string => typeof id === 'string'),
          ...defaults,
        ]),
      ];
  } catch {
    /* Fall back to the default order if storage is unavailable. */
  }
  return [...defaults];
}
const order = ref(readOrder());
const savingOrder = ref(false);
function cloudOrder() {
  if (dragged.value || savingOrder.value) return;
  order.value = readOrder();
}
window.addEventListener('duoyu-sync-preferences', cloudOrder);
const links = shallowRef<LibraryItem[]>([]);
let dockReady = false;
const subscription = liveQuery(() =>
  database.libraryItems.where('pageId').equals('__dock').toArray(),
).subscribe((value) => {
  // Avoid asking TransitionGroup to measure an unchanged empty link list.
  if (value.length || links.value.length) links.value = value;
  if (!dockReady) {
    dockReady = true;
    warmWorkspace();
  }
  if (value.some((item) => item.id === dockIncomingItemId.value))
    dockIncomingItemId.value = '';
});
onUnmounted(() => {
  window.removeEventListener('duoyu-sync-preferences', cloudOrder);
  stopGesture?.();
  subscription.unsubscribe();
  dragPreview.dispose();
});
const dockLinks = computed(() => {
  const roots = new Map<string, LibraryItem>();
  const folders = new Map<string, LibraryItem[]>();
  for (const link of links.value) {
    if (!link.parent) roots.set(link.id, link);
    else {
      const children = folders.get(link.parent);
      if (children) children.push(link);
      else folders.set(link.parent, [link]);
    }
  }
  for (const children of folders.values()) children.sort((a, b) => a.order - b.order);
  return { roots, folders };
});
const items = computed(() =>
  [
    ...new Set([
      ...dockPages,
      ...order.value,
      ...dockLinks.value.roots.keys(),
    ]),
  ].flatMap((id) => {
    if (id === 'duoyu-home')
      return [
        {
          id,
          name: '首页',
          icon:
            !props.activePage
              ? '/images/back.png'
              : '/images/home.svg',
          url: undefined as string | undefined,
        },
      ];
    const item =
      shortcutActions.find((item) => item.id === id) ||
      dockLinks.value.roots.get(id);
    return item
      ? [{ id: item.id, name: item.name, icon: item.icon, url: item.url }]
      : [];
  }),
);
const dockEntries = computed(() => {
  const entries = [...items.value];
  if (
    dockIncomingItemId.value &&
    !entries.some((item) => item.id === dockIncomingItemId.value)
  ) {
    const index = entries.findIndex(
      (item) => item.id === dockInsertBeforeId.value,
    );
    entries.splice(
      index < 0 ? entries.length : Math.max(dockPages.length, index),
      0,
      { id: '__dock-incoming', name: '', icon: '', url: undefined },
    );
  }
  entries.splice(dockPages.length, 0, {
    id: '__dock-divider',
    name: '',
    icon: '',
    url: undefined,
  });
  return entries;
});
const openedFolder = ref('');
const dockError = ref('');
watch(openedFolder, () => {
  dockError.value = '';
});
const folderPage = ref(0);
const folder = computed(() => {
  const item = dockLinks.value.roots.get(openedFolder.value);
  return item?.kind === 'folder' ? item : undefined;
});
const children = (id: string) => dockLinks.value.folders.get(id) ?? [];
const folderChildren = computed(() => children(openedFolder.value));
const folderPages = computed(() =>
  Math.max(
    1,
    Math.ceil(
      folderChildren.value.length /
        (FOLDER_DIALOG_COLUMNS * FOLDER_DIALOG_ROWS),
    ),
  ),
);
watch(folderPages, (count) => {
  folderPage.value = Math.min(folderPage.value, count - 1);
});
async function openFolderLink(item: { url?: string }) {
  dockError.value = '';
  if (!item.url) return;
  try {
    await openWebTab(item.url);
  } catch (error) {
    dockError.value = error instanceof Error ? error.message : '无法打开网页';
  }
}
const dragged = ref('');
let original: string[] = [];
let slots: { id: string; center: number }[] = [];
let dragScroller: HTMLElement | undefined;
let suppressClick = false;
// Start loading local chunks only when the user approaches a tool.
// Only warm the local module for returning workspace users. Do not mount the
// board or query any browser tabs until the user actually opens it.
const workspaceHint = 'cache:workspace-day';
const today = () => new Date().toDateString();
let warmFrame: number | undefined;
let warmIdle: number | undefined;
// Wait for the first local Dock result before taking an idle slot.
function warmWorkspace() {
  if (typeof requestIdleCallback !== 'function') return;
  try {
    if (accountStorage.getItem(workspaceHint) !== today()) return;
  } catch {
    return;
  }
  warmFrame = requestAnimationFrame(() => {
    warmIdle = requestIdleCallback(() => {
      if (!document.hidden) prepareTool('duoyu-workspace');
    });
  });
}
watch(
  () => props.activePage,
  (page) => {
    if (page !== 'duoyu-workspace') return;
    try {
      const day = today();
      if (accountStorage.getItem(workspaceHint) !== day)
        accountStorage.setItem(workspaceHint, day);
    } catch {
      // Intent-based preloading still works without persistent storage.
    }
  },
);
onUnmounted(() => {
  if (warmFrame !== undefined) cancelAnimationFrame(warmFrame);
  if (warmIdle !== undefined) cancelIdleCallback(warmIdle);
});

function prepareTool(id: string) {
  if (id === props.activePage || dragged.value) return;
  if (id === 'duoyu-workspace') void import('../workspace/WorkspaceBoard.vue').catch(() => {});
  if (id === 'duoyu-memo') void import('../memo/MemoBoard.vue').catch(() => {});
}
function activate(item: (typeof items.value)[number]) {
  if (suppressClick || dragged.value) return;
  dockError.value = '';
  if (isDockPage(item.id)) emit('navigate', item.id);
  else if (dockLinks.value.roots.get(item.id)?.kind === 'folder') {
    openedFolder.value = item.id;
    folderPage.value = 0;
  } else void openFolderLink(item);
}
let stopGesture: (() => void) | undefined;
function press(event: MouseEvent, id: string) {
  if (guestMode || event.button !== 0 || savingOrder.value || isDockPage(id)) return;
  const source = event.currentTarget as HTMLElement;
  const dock = source.closest('.desktop-dock')!;
  stopGesture?.();
  function move(e: MouseEvent) {
    if (!dragged.value) {
      if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 5)
        return;
      start(event, id, source);
    }
    if (dock.contains(document.elementFromPoint(e.clientX, e.clientY))) over(e);
  }
  function release(e: MouseEvent) {
    cleanup();
    if (!dragged.value) return;
    if (dock.contains(document.elementFromPoint(e.clientX, e.clientY)))
      void drop(e);
    else finish();
  }
  function cancel() {
    cleanup();
    if (dragged.value) finish();
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') cancel();
  }
  function cleanup() {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', release);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key);
    stopGesture = undefined;
  }
  stopGesture = cancel;
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', release);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key);
}
function start(event: MouseEvent, id: string, source: HTMLElement) {
  if (savingOrder.value || isDockPage(id)) {
    event.preventDefault();
    return;
  }
  const tile = source.querySelector<HTMLElement>('.dock-tile')!;
  const artwork =
    tile.querySelector<HTMLElement>(
      '.dock-folder-preview, .workspace-favicon, img',
    ) ?? tile;
  dragPreview.capture(event, artwork, '', { transparentSurface: true });
  source.blur();
  original = items.value.map((item) => item.id);
  if (dockLinks.value.roots.has(id)) beginDockDrag(id, source);
  dragScroller = source.parentElement!;
  const offset = dragScroller.scrollLeft;
  slots = [...dragScroller.querySelectorAll<HTMLElement>('.dock-entry')].map((el) => {
    const bounds = el.getBoundingClientRect();
    return { id: el.dataset.dockId!, center: bounds.left + bounds.width / 2 + offset };
  });
  dragged.value = id;
  suppressClick = true;
}
function over(event: MouseEvent) {
  if (!dragged.value) return;
  event.preventDefault();
  // Frozen slot positions prevent animated siblings from changing the target.
  const x = event.clientX + (dragScroller?.scrollLeft ?? 0);
  const index = slots.filter(
    (slot) => slot.id !== dragged.value && x > slot.center,
  ).length;
  const next = original.filter((id) => id !== dragged.value);
  next.splice(Math.max(dockPages.length, index), 0, dragged.value);
  if (next.some((id, i) => id !== order.value[i])) order.value = next;
}
function finish() {
  dragPreview.dispose();
  cancelPageDrag();
  if (dragged.value) order.value = original;
  dragged.value = '';
  slots = [];
  dragScroller = undefined;
  setTimeout(() => {
    suppressClick = false;
  }, 0);
}
async function drop(event: MouseEvent) {
  if (!dragged.value || savingOrder.value) return;
  event.preventDefault();
  // Commit the position already shown by dragover, not a second hit test against
  // siblings which may still be animating underneath the pointer.
  const next = [...order.value];
  const previous = [...original];
  savingOrder.value = true;
  dragged.value = '';
  finish();
  try {
    // Persist the sync source before publishing the local projection. An
    // asynchronous preference event used to leave a window for stale resets.
    await database.preferences.put({ id: 'dockOrder', value: next });
    localStorage.setItem(scopedKey(storageKey), JSON.stringify(next));
    order.value = next;
  } catch (error) {
    order.value = previous;
    dockError.value =
      error instanceof Error ? error.message : 'Dock 排序保存失败';
  } finally {
    savingOrder.value = false;
  }
}
</script>
<template>
  <Teleport to="body">
    <nav
      class="desktop-dock glass-surface"
      :class="{ 'dock-hidden': hidden }"
      :inert="hidden"
      :aria-hidden="hidden"
      aria-label="快捷 Dock"
      @pointerdown.stop
      @mousedown.stop
      @click.stop
      @contextmenu.prevent.stop
      @wheel.stop="scrollDock"
      @dragover="over"
      @drop.prevent.stop="drop"
    >
      <p v-if="dockError && !folder" role="alert" class="dock-error">
        {{ dockError }}
      </p>
      <ReorderTransition class="dock-items">
        <template v-for="item in dockEntries" :key="item.id">
          <span
            v-if="item.id === '__dock-divider'"
            key="dock-divider"
            class="dock-divider"
            aria-hidden="true"
          />
          <span
            v-else-if="item.id === '__dock-incoming'"
            class="dock-incoming"
            aria-hidden="true"
          />
          <button
            v-else
            :key="item.id"
            class="dock-entry"
            :class="{
              'dock-dragging': dragged === item.id,
            }"
            :data-dock-id="item.id"
            :draggable="false"
            :data-drag-handle="
              (!isDockPage(item.id) && !savingOrder) || undefined
            "
            :aria-label="item.name"
            :title="item.name"
            :aria-current="item.id === activePage ? 'page' : undefined"
            v-account-drag="!isDockPage(item.id)" @mousedown.left="press($event, item.id)"
            @dragstart.prevent
            @pointerenter="prepareTool(item.id)"
            @focus="prepareTool(item.id)"
            @click="activate(item)"
          >
            <span class="dock-tile">
              <span
                v-if="dockLinks.roots.get(item.id)?.kind === 'folder'"
                class="dock-folder-preview"
              >
                <WorkspaceFavicon
                  v-for="child in children(item.id).slice(0, 9)"
                  :key="child.id"
                  :src="child.icon"
                  :page-url="child.url"
                  :title="child.name"
                />
              </span>
              <WorkspaceFavicon
                v-else-if="dockLinks.roots.has(item.id)"
                :src="item.icon"
                :page-url="item.url"
                :title="item.name" /><img
                v-else
                :src="item.icon"
                alt=""
                draggable="false"
            /></span>
            <span class="dock-dot" :class="{ active: item.id === activePage }" />
          </button>
        </template>
      </ReorderTransition>
    </nav>
  </Teleport>
  <BaseDialog
    :open="!!folder"
    :width="folderDialogWidth(folderChildren.length)"
    folder
    :title="folder?.name || '文件夹'"
    @update:open="openedFolder = ''"
  >
    <div class="dock-folder-content">
      <p v-if="dockError" role="alert">{{ dockError }}</p>
      <FolderIconGrid
        :items="folderChildren"
        :columns="FOLDER_DIALOG_COLUMNS"
        :rows="FOLDER_DIALOG_ROWS"
        :page="Math.min(folderPage, folderPages - 1)"
        labels
        :disabled="false"
        @open="openFolderLink"
        @escape="openedFolder = ''"
      />
    </div>
    <nav
      v-if="folderPages > 1"
      class="dock-folder-pages"
      aria-label="文件夹翻页"
    >
      <button
        v-for="n in folderPages"
        :key="n"
        :aria-pressed="folderPage === n - 1"
        @click="folderPage = n - 1"
      >
        {{ n }}
      </button>
    </nav>
  </BaseDialog>
</template>
<style scoped>
.dock-error {
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: min(90vw, 30rem);
  padding: 6px 12px;
  color: white;
  background: rgb(24 25 30 / 90%);
  border-radius: 8px;
  font-size: 13px;
}
.desktop-dock {
  position: fixed;
  left: 50%;
  bottom: 12px;
  transform: translateX(-50%);
  z-index: 2147483001;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 24px);
  padding: 10px 12px 4px;
  border-radius: 20px;
  background: rgb(255 255 255 / 24%);
  backdrop-filter: blur(24px) saturate(1.2);
  box-shadow:
    inset 0 0 0 1px #ffffff55,
    0 8px 24px #0002;
}
.desktop-dock {
  transition:
    opacity 260ms ease,
    visibility 0s;
}
.desktop-dock.dock-hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 260ms ease,
    visibility 0s 260ms;
}
.dock-items {
  position: relative;
  min-width: 0;
  padding: 9px 6px 5px;
  margin: -9px -6px -5px;
  overflow: auto hidden;
  scrollbar-width: none;
  overscroll-behavior: contain;
  display: flex;
  align-items: center;
  gap: 10px;
}
.dock-incoming {
  flex: 0 0 46px;
  width: 46px;
  height: 55px;
  pointer-events: none;
}
.dock-dragging {
  opacity: 0;
}
.dock-entry {
  flex: none;
  user-select: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  outline: none;
  box-shadow: none;
}
.dock-tile {
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  background: transparent;
  box-shadow: none;
  transition: transform 160ms ease;
}
.dock-tile :deep(.workspace-favicon) {
  background: transparent;
}
.dock-tile :deep(.workspace-favicon img),
.dock-tile img {
  width: 30px;
  height: 30px;
  object-fit: contain;
}
.dock-entry:hover .dock-tile {
  transform: translateY(-5px) scale(1.08);
}
.dock-entry:active .dock-tile {
  transform: scale(0.94);
  transition-duration: 80ms;
}
.dock-entry:focus:not(:focus-visible),
.dock-dragging:focus-visible {
  outline: none;
  box-shadow: none;
}
.dock-entry:not(.dock-dragging):focus-visible {
  outline: 2px solid white;
  outline-offset: 3px;
  border-radius: 12px;
}
.dock-folder-preview {
  width: 46px;
  height: 46px;
  box-sizing: border-box;
  padding: 5px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(3, minmax(0, 1fr));
  gap: 2px;
  border-radius: 10px;
  background: #ffffff30;
  overflow: hidden;
}
.dock-folder-preview :deep(.workspace-favicon),
.dock-folder-preview :deep(.workspace-favicon img) {
  width: 100%;
  height: 100%;
  min-width: 0;
  border-radius: 2px;
}
.dock-folder-content {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
}
.dock-folder-pages {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
}
.dock-folder-pages button[aria-pressed='true'] {
  background: var(--theme-text);
  color: var(--theme-panel);
}
.dock-folder-pages button {
  background: var(--theme-control);
  color: var(--theme-text);
  border: 0;
  border-radius: 8px;
  padding: 4px 10px;
}
.dock-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: transparent;
}
.dock-dot.active {
  background: #fff;
}
.dock-divider {
  flex: 0 0 1px;
  width: 1px;
  height: 46px;
  align-self: flex-start;
  background: #ffffff55;
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .desktop-dock,
  .desktop-dock.dock-hidden,
  .dock-tile {
    transition: none;
  }
  .dock-entry .dock-tile {
    transform: none !important;
  }
}
</style>

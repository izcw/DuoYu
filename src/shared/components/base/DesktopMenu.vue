<script setup lang="ts">
import { vAccountEdit, vAccountDrag } from '../../../features/auth/edit-access';
import { guestMode } from '../../../shared/storage/account';
import { useMouseSort } from '../../useMouseSort';
const pressSort = useMouseSort();
import { computed, ref, onUnmounted, watch } from 'vue';
import { createDragLanding } from '../../drag-landing';
import PageIcon from './PageIcon.vue';
import ReorderTransition from './ReorderTransition.vue';
import '../../side-menu.css';
type Entry = { id: string; name: string; icon?: string };
const props = defineProps<{
  label: string;
  addLabel: string;
  pinned: Entry;
  bottomItem?: Entry;
  items: Entry[];
  active: string;
  visible?: boolean;
  disabled?: boolean;
  library?: boolean;
}>();
const emit = defineEmits<{
  select: [id: string];
  add: [];
  context: [event: MouseEvent, id: string];
  reorder: [ids: string[]];
}>();
const hovered = ref(false),
  focused = ref(false),
  hot = ref(''),
  dragged = ref('');
watch(() => props.active, (id) => {
  if (props.library && id === 'home') {
    hovered.value = false;
    focused.value = false;
  }
});
const shown = computed(
  () => props.visible || hovered.value || focused.value || !!dragged.value,
);
const panel = ref<HTMLElement>(),
  preview = ref<string[]>();
const entries = computed(() =>
  preview.value
    ? preview.value.flatMap((id) =>
        props.items.filter((item) => item.id === id),
      )
    : props.items,
);
// Keyboard navigation can change the current page without focusing a button.
// Scroll only the menu, leaving the grid and document in place.
function revealSelection() {
  if (!shown.value || dragged.value) return;
  const row = panel.value?.querySelector<HTMLElement>('[aria-current="page"]');
  const list = row?.closest<HTMLElement>('[data-sort-scroll],.side-menu');
  if (!row || !list || list.scrollHeight <= list.clientHeight) return;
  const item = row.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
  else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
}
watch(() => props.active, revealSelection, { flush: 'post' });
watch([panel, shown], ([element, visible], _, cleanup) => {
  if (!element || !visible) return;
  const observer = new ResizeObserver(revealSelection);
  observer.observe(element);
  cleanup(() => observer.disconnect());
}, { flush: 'post' });
let slots: { id: string; center: number }[] = [],
  startScroll = 0;
function blur(event: FocusEvent) {
  focused.value =
    event.currentTarget instanceof HTMLElement &&
    event.relatedTarget instanceof Node &&
    event.currentTarget.contains(event.relatedTarget);
}
const dragPreview = createDragLanding();
onUnmounted(dragPreview.dispose);
function scrollTop() {
  return (panel.value?.scrollTop ?? 0) + (panel.value?.querySelector('[data-sort-scroll]')?.scrollTop ?? 0);
}
function start(event: DragEvent, id: string) {
  if (props.disabled || guestMode) {
    event.preventDefault();
    return;
  }
  dragPreview.capture(event, event.currentTarget as HTMLElement, '');
  dragged.value = id;
  startScroll = scrollTop();
  slots = Array.from(
    panel.value?.querySelectorAll<HTMLElement>('[data-menu-row]') || [],
    (row) => {
      const r = row.getBoundingClientRect();
      return { id: row.dataset.menuRow!, center: r.top + r.height / 2 };
    },
  );
  event.dataTransfer?.setData(
    props.library
      ? 'application/x-duoyu-library-page'
      : 'application/x-duoyu-workspace-space',
    id,
  );
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}
function over(event: DragEvent) {
  if (!dragged.value) return;
  event.preventDefault();
  const ids = slots.filter((slot) => slot.id !== dragged.value);
  const y = event.clientY + scrollTop() - startScroll;
  const next = ids.map((slot) => slot.id);
  next.splice(ids.filter((slot) => y > slot.center).length, 0, dragged.value);
  if (!preview.value || next.some((id, i) => id !== preview.value?.[i]))
    preview.value = next;
}
function end() {
  dragPreview.dispose();
  dragged.value = '';
  preview.value = undefined;
  slots = [];
}
function drop(event: DragEvent) {
  if (!dragged.value) return;
  event.preventDefault();
  if (preview.value) emit('reorder', [...preview.value]);
  end();
}
</script>
<template>
  <div
    class="desktop-menu"
    @mousedown.capture="!guestMode && pressSort($event)"
    :class="{ 'is-hovered': shown }"
    :tabindex="shown ? -1 : 0"
    :aria-label="label"
    @mouseenter="hovered = true"
    @mouseleave="
      hovered = false;
      hot = '';
    "
    @focusin="focused = ($event.target as HTMLElement).matches(':focus-visible')"
    @focusout="blur"
  >
    <nav
      ref="panel"
      class="side-menu"
      :class="{ 'library-page-menu': library }"
      :aria-label="label"
      :inert="!shown"
      :aria-hidden="!shown"
      @pointerdown.stop
      @click.stop
      @dragover="over"
      @drop="drop"
      @dragend="end"
      @keydown.esc="end"
    >
      <slot name="notice" />
      <button
        class="side-menu-choice"
        :class="
          library ? 'library-page-choice library-home' : 'workspace-space'
        "
        :data-library-page-id="library ? pinned.id : undefined"
        :aria-pressed="active === pinned.id"
        :aria-current="active === pinned.id ? 'page' : undefined"
        @mouseenter="hot = pinned.id"
        @mouseleave="hot = ''"
        @click="emit('select', pinned.id)"
      >
        <PageIcon
          :name="pinned.icon"
          :active="active === pinned.id || hot === pinned.id"
        /><small>{{ pinned.name }}</small>
      </button>
      <ReorderTransition class="library-page-list" :data-sort-scroll="bottomItem ? '' : undefined">
        <div
          v-for="item in entries"
          :key="item.id"
          class="library-page-row"
          :class="{ 'is-dragging': dragged === item.id }"
          v-account-drag :data-menu-row="item.id"
          :data-library-page-id="library ? item.id : undefined"
          :draggable="!disabled && !guestMode"
          @dragstart.stop="start($event, item.id)"
          @contextmenu.prevent.stop="emit('context', $event, item.id)"
        >
          <button
            class="side-menu-choice"
            :class="library ? 'library-page-choice' : 'workspace-space'"
            :aria-pressed="active === item.id"
            :aria-current="active === item.id ? 'page' : undefined"
            @mouseenter="hot = item.id"
            @mouseleave="hot = ''"
            @click="emit('select', item.id)"
          >
            <PageIcon
              :name="item.icon"
              :active="active === item.id || hot === item.id"
            /><small>{{ item.name }}</small>
          </button>
        </div>
      </ReorderTransition>
      <button
        v-if="bottomItem"
        class="side-menu-choice"
        :class="
          library ? 'library-page-choice library-home' : 'workspace-space'
        "
        :data-library-page-id="library ? bottomItem.id : undefined"
        :aria-pressed="active === bottomItem.id"
        :aria-current="active === bottomItem.id ? 'page' : undefined"
        @mouseenter="hot = bottomItem.id"
        @mouseleave="hot = ''"
        @click="emit('select', bottomItem.id)"
      >
        <PageIcon
          :name="bottomItem.icon"
          :active="active === bottomItem.id || hot === bottomItem.id"
        /><small>{{ bottomItem.name }}</small>
      </button>
      <button
        class="side-menu-add"
        :class="library ? 'library-page-add' : 'workspace-space-add'"
        :aria-label="addLabel"
        v-account-edit :disabled="disabled"
        @mouseenter="hot = 'add'"
        @mouseleave="hot = ''"
        @click="emit('add')"
      >
        <PageIcon name="Add" :active="hot === 'add'" />
      </button>
    </nav>
  </div>
</template>
<style scoped>
.desktop-menu {
  position: fixed;
  z-index: 10;
  inset: 0 auto 0 0;
  width: var(--desktop-menu-width, 107px);
  padding: 0 5px 0 17px;
  display: flex;
  align-items: center;
  border-radius: 24px;
}
.desktop-menu:has(.library-page-menu) {
  --menu-inset: 17px;
}
.desktop-menu > .library-page-menu {
  flex: 0 0 calc(var(--desktop-menu-width) - var(--menu-inset) - 5px);
}
.desktop-menu:not(.is-hovered) > .library-page-menu {
  transition-duration: 180ms, 220ms;
}
.desktop-menu > nav {
  --menu-row-gap: 6px;
  display: flex;
  flex-direction: column;
  gap: var(--menu-row-gap);
  width: 100%;
  padding: 10px 0;
  opacity: 0;
  transform: translateX(-100px);
  pointer-events: none;
  transition:
    opacity 180ms ease,
    transform 260ms var(--motion-enter);
}
.desktop-menu.is-hovered > nav {
  opacity: 1;
  transform: translateX(0);
  pointer-events: auto;
}
.library-page-list {
  display: flex;
  flex-direction: column;
  gap: var(--menu-row-gap);
}
.desktop-menu > nav > * {
  flex-shrink: 0;
}
.desktop-menu > nav > .library-page-list[data-sort-scroll] {
  min-height: 0;
  flex-shrink: 1;
  overflow-y: auto;
  scrollbar-width: thin;
}
.library-page-list:empty {
  display: none;
}
.library-page-row {
  position: relative;
  border-radius: 14px;
  cursor: pointer;
}
.library-page-row.is-dragging {
  opacity: 0;
}
.side-menu-add {
  width: 100%;
  padding: 8px 3px;
  display: grid;
  place-items: center;
  color: inherit;
}
.desktop-menu:not(.is-hovered) {
  width: 12px;
  padding: 0;
}
.desktop-menu:not(.is-hovered):has(.library-page-menu) {
  padding-left: var(--menu-inset);
  width: var(--menu-inset);
}
@media (max-width: 699px) {
  .desktop-menu:has(.library-page-menu) { --menu-inset: 6px; }
  .desktop-menu {
    inset-block: 36px 130px;
    width: 54px;
    padding: 0 2px 0 6px;
  }
  .desktop-menu > .side-menu {
    max-height: 100%;
    overscroll-behavior: contain;
  }

}
@media (max-height: 480px) {
  .desktop-menu > nav {
    --menu-row-gap: 2px;
    padding-block: 2px;
    max-height: 100%;
  }
  .desktop-menu .side-menu-choice {
    min-height: 48px;
    padding-block: 2px;
    gap: 2px;
  }
  .desktop-menu:has(.library-page-menu) { inset-block: 6px 68px; }
}
@media (max-width: 699px) and (max-height: 480px) {
  .desktop-menu, .desktop-menu:has(.library-page-menu) { inset-block: 6px 94px; }
}
@media (prefers-reduced-motion: reduce) {
  .desktop-menu > nav {
    transition: none;
  }
}
</style>

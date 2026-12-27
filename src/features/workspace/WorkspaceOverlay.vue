<script setup lang="ts">
import { defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

const WorkspaceBoard = defineAsyncComponent(() => import('./WorkspaceBoard.vue'));

const active = defineModel<boolean>({ default: false });
const props = withDefaults(
  defineProps<{ label?: string; toolPage?: boolean; showWallpaper?: boolean }>(),
  { label: '工作区' },
);
const emit = defineEmits<{ home: []; stepMenu: [direction: number]; step: [direction: number] }>();
const workspace = ref<HTMLElement>();
const board = ref<InstanceType<typeof WorkspaceBoard>>();
let previous: HTMLElement | null = null;
let pendingSearch = false;
watch(board, (value) => {
  if (value && active.value && pendingSearch) value.focusSearch();
  pendingSearch = false;
});

function key(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
    return;
  if (
    event.target === workspace.value &&
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'f'
  ) {
    event.preventDefault();
    if (board.value) board.value.focusSearch();
    else if (!props.toolPage) pendingSearch = true;
    return;
  }
  const navigation =
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    event.target instanceof Element &&
    !event.target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="menu"], [role="listbox"]',
    );
  const keyName = event.key.toLowerCase();
  if (navigation && ['w', 's', 'arrowup', 'arrowdown'].includes(keyName)) {
    event.preventDefault();
    if (!event.repeat) {
      const direction = keyName === 'w' || keyName === 'arrowup' ? -1 : 1;
      if (props.toolPage) emit('stepMenu', direction);
      else board.value?.stepSpace(direction);
    }
    return;
  }
  if (navigation && ['a', 'arrowleft', 'd', 'arrowright'].includes(keyName)) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) emit('step', keyName === 'a' || keyName === 'arrowleft' ? -1 : 1);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    active.value = false;
    emit('home');
  } else if (event.key === 'Tab') {
    const controls = Array.from(
      workspace.value?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]',
      ) ?? [],
    ).filter((el) => el.getClientRects().length);
    const first = controls[0],
      last = controls.at(-1);
    if (!first) {
      event.preventDefault();
      workspace.value?.focus();
    } else if (
      event.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === workspace.value)
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
watch(() => props.label, async () => {
  pendingSearch = false;
  await nextTick();
  if (active.value) workspace.value?.focus({ preventScroll: true });
});
watch(active, async (value) => {
  pendingSearch = false;
  if (value) {
    previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }
  document.documentElement.classList.toggle('workspace-active', value);
  await nextTick();
  if (value && active.value) workspace.value?.focus({ preventScroll: true });
});
function restoreFocus() {
  if (!active.value && previous?.isConnected)
    previous.focus({ preventScroll: true });
}
function keyAfterRemoval(event: KeyboardEvent) {
  // Removing a focused collection can leave focus on body.
  if (
    active.value &&
    !event.defaultPrevented &&
    ['escape', 'arrowleft', 'arrowright', 'a', 'd', 'w', 's', 'arrowup', 'arrowdown'].includes(
      event.key.toLowerCase(),
    ) &&
    !document.querySelector(
      'dialog[open], .base-dialog-backdrop, [role="menu"]:not([inert],[aria-hidden="true"])',
    ) &&
    (event.target === document.body ||
      event.target === document.documentElement ||
      (event.target instanceof Element && !!event.target.closest('.desktop-dock')))
  )
    key(event);
}
onMounted(() => document.addEventListener('keydown', keyAfterRemoval));
onUnmounted(() => {
  document.removeEventListener('keydown', keyAfterRemoval);
  document.documentElement.classList.remove('workspace-active');
});
</script>

<template>
  <Teleport to="body">
    <Transition name="workspace-fade" @after-leave="restoreFocus">
      <div
        v-if="active"
        ref="workspace"
        class="workspace-overlay"
        :class="{ 'glass-focus-layer': !showWallpaper }"
        role="dialog"
        aria-modal="true"
        :aria-label="label"
        tabindex="-1"
        @click.self.stop="!toolPage && (active = false)"
        @contextmenu.prevent.stop
        @keydown="key"
      >
        <template v-if="toolPage">
          <slot name="page" />
          <slot name="toolbar-actions" />
        </template>
        <slot v-else :close="() => (active = false)">
          <WorkspaceBoard ref="board" @close="active = false">
            <template #toolbar-actions><slot name="toolbar-actions" /></template>
          </WorkspaceBoard>
        </slot>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
.newtab,
.wallpaper-status,
body
  > :not(#app):not(dialog:modal):not(.desktop-dock):not(.desktop-top-actions):not(
    .account-entry
  ):not(.desktop-switch-entry):not(.desktop-drawer):not(.workspace-overlay):not(
    .base-dialog-backdrop
  ):not(.library-context-menu):not(.drag-landing-preview):not(.radial-wheel) {
  transition:
    opacity 320ms ease,
    visibility 0s;
}
.workspace-active .newtab,
.workspace-active .wallpaper-status,
.workspace-active
  body
  > :not(#app):not(dialog:modal):not(.desktop-dock):not(.desktop-top-actions):not(
    .account-entry
  ):not(.desktop-switch-entry):not(.desktop-drawer):not(.workspace-overlay):not(
    .base-dialog-backdrop
  ):not(.library-context-menu):not(.drag-landing-preview) {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
  transition:
    opacity 320ms ease,
    visibility 0s 320ms;
}
.workspace-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: clamp(16px, 3vw, 48px);
  overflow: hidden;
  border: 0;
  border-radius: 0;
  /* Reuse the shared material; a full-screen sheet needs no inset edge. */
  box-shadow: none;
  cursor: default;
}
.workspace-overlay.glass-focus-layer {
  background: var(--workspace-scrim);
}
.workspace-overlay:focus-visible {
  outline: none;
}
.workspace-fade-enter-active,
.workspace-fade-leave-active {
  transition: opacity var(--glass-focus-duration, 320ms) ease;
}
.workspace-fade-enter-from,
.workspace-fade-leave-to {
  opacity: 0;
}
</style>

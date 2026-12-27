<script setup lang="ts">
import EditLoginDialog from "../../features/auth/EditLoginDialog.vue";
import { useIconHighlight } from '../../features/desktop/useIconHighlight';
useIconHighlight();
import { guestTemplateStatus } from '../../features/sync/guest-template';
import { accountStorage, guestMode } from '../../shared/storage/account';
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue';
import { useDesktopPages } from '../../features/desktop/useDesktopPages';
import WorkspaceOverlay from '../../features/workspace/WorkspaceOverlay.vue';
import DesktopSwitcher from '../../features/wallpaper/DesktopSwitcher.vue';
import ClockWidget from '../../features/clock/ClockWidget.vue';
import SearchBox from '../../features/search/SearchBox.vue';
import { useGlassMode } from '../../features/desktop/glass/preferences';
import { useDockClearance } from '../../features/desktop/useDockClearance';
import DesktopDock from '../../features/desktop/DesktopDock.vue';
import HomeNavigationHint from '../../features/desktop/HomeNavigationHint.vue';
const memoBoard = ref<InstanceType<typeof MemoBoard>>();
const MemoBoard = defineAsyncComponent(() => import('../../features/memo/MemoBoard.vue'));
const SettingsDialog = defineAsyncComponent(() => import('../../features/desktop/SettingsDialog.vue'));
import { settingsPage, settingsOpen } from '../../features/desktop/settings-state';
import ThemeSwitch from '../../features/desktop/ThemeSwitch.vue';
import AccountButton from '../../features/auth/AccountButton.vue';
import BottomWidgets from '../../features/desktop/BottomWidgets.vue';
import WallpaperWheel from '../../features/shortcuts/WallpaperWheel.vue';
import LibraryBoard from '../../features/library/LibraryBoard.vue';
import LibraryPageMenu from '../../features/library/LibraryPageMenu.vue';
import { pageDragActive } from '../../features/library/page-drag';
import type { LibraryPage } from '../../shared/storage/database';
import { dockPages, shortcutActions, type DockPage } from '../../features/shortcuts/actions';
useGlassMode();
const activePage = ref<DockPage>('duoyu-home');
const overlayOpen = computed(() => activePage.value !== 'duoyu-home');
const toolPage = computed(() => activePage.value === 'duoyu-memo');
const overlayLabel = computed(() => toolPage.value
  ? shortcutActions.find((item) => item.id === activePage.value)!.name
  : '工作区');
const workspaceActionsHost = ref<HTMLElement | null>(null);
function navigate(target: DockPage) {
  activePage.value = target;
  if (target === 'duoyu-home' && page.value !== 0) void go(0);
}
function stepDockPage(direction: number) {
  const next = dockPages[dockPages.indexOf(activePage.value) + direction];
  if (next) navigate(next);
}
const { page, root, go } = useDesktopPages(
  () => overlayOpen.value, stepPage, () => navigate('duoyu-workspace'),
);
const libraryPage = ref(
  accountStorage.getItem('duoyu-library-page') || 'default',
);
watch(
  [page, libraryPage],
  ([current, id]) => {
    settingsPage.value = current === 0 ? 'home' : id;
  },
  { immediate: true },
);
watch(libraryPage, (value) =>
  accountStorage.setItem('duoyu-library-page', value),
);
const libraryPageTitle = ref('常用收藏');
const libraryPages = ref<LibraryPage[]>([]);
const homeQuiet = ref(false);
const cornerActions = ref<HTMLElement>();
const aboveDock = useDockClearance(cornerActions, 'left');

const slideDirection = ref(1);
async function clickClock() {
  if (page.value !== 0) {
    homeQuiet.value = false;
    await go(0);
  } else {
    homeQuiet.value = !homeQuiet.value;
    await nextTick();
    document.dispatchEvent(new Event('desktop-page-change'));
  }
}
watch(page, () => {
  homeQuiet.value = false;
});
watch(
  [page, libraryPage],
  async ([current, id], [previous, previousId], cleanup) => {
    let cancelled = false;
    let animation: Animation | undefined;
    cleanup(() => {
      cancelled = true;
      animation?.cancel();
    });
    if (current === previous && (current === 0 || id === previousId)) return;
    await nextTick();
    if (cancelled || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return;
    const content = root.value?.querySelector<HTMLElement>(
      current === 0 ? '.bottom-widgets' : '.desktop-library > .library-board',
    );
    // Forward scrolling brings the next page up from below.
    animation = content?.animate(
      [
        {
          opacity: 0,
          transform: `translateY(${slideDirection.value > 0 ? '32px' : '-32px'})`,
        },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 290, easing: 'cubic-bezier(.2,.75,.25,1)' },
    );
  },
);
function stepPage(direction: number) {
  slideDirection.value = direction;
  const ids = libraryPages.value.map((item) => item.id);
  if (!ids.length) return;
  const current =
    page.value === 0 ? 0 : Math.max(0, ids.indexOf(libraryPage.value)) + 1;
  const next = (current + direction + ids.length + 1) % (ids.length + 1);
  if (next === 0) void go(0);
  else {
    libraryPage.value = ids[next - 1]!;
    void go(1);
  }
}
</script>

<template>
  <Teleport :to="workspaceActionsHost || 'body'">
    <div class="desktop-top-actions">
      <span v-if="guestMode && !toolPage" class="guest-notice">{{ guestTemplateStatus || '官方模板 · 登录后可编辑' }}</span>
      <div
        ref="cornerActions"
        class="desktop-corner-actions"
        :style="aboveDock && !(page === 0 && homeQuiet && !overlayOpen) ? { bottom: aboveDock + 'px' } : undefined"
      >
        <AccountButton />
        <ThemeSwitch />
        <span id="desktop-switch-slot"></span>
      </div>
    </div>
  </Teleport>
  <EditLoginDialog v-if="guestMode" />
  <DesktopSwitcher
    @selected="
      activePage = 'duoyu-home';
      homeQuiet = false;
      go(0);
    "
  />
  <SettingsDialog v-if="settingsOpen" />
  <Teleport to="body">
    <div
      class="desktop-library-backdrop glass-focus-layer"
      :class="{ visible: page === 1 }"
      aria-hidden="true"
    />
  </Teleport>
  <WallpaperWheel @navigate="navigate" />
  <WorkspaceOverlay
    :model-value="overlayOpen"
    :label="overlayLabel"
    :tool-page="toolPage"
    :show-wallpaper="activePage === 'duoyu-memo'"
    @update:model-value="activePage = 'duoyu-home'"
    @home="navigate('duoyu-home')"
    @step="stepDockPage"
    @step-menu="memoBoard?.stepMenu($event)"
  >
    <template #page>
      <MemoBoard ref="memoBoard" v-if="activePage === 'duoyu-memo'" />
    </template>
    <template #toolbar-actions>
      <div ref="workspaceActionsHost" class="workspace-actions-host"></div>
    </template>
  </WorkspaceOverlay>
  <DesktopDock
    :hidden="page === 0 && homeQuiet && !overlayOpen"
    :active-page="page === 0 || overlayOpen ? activePage : undefined"
    @navigate="navigate"
  />
  <main
    ref="root"
    class="newtab desktop-pages"
    :class="{
      'is-apps-page': page === 1,
      'has-raised-actions': !!aboveDock,
      'is-desktop-dragging': pageDragActive,
      'is-home-quiet': page === 0 && homeQuiet,
    }"
    :data-desktop-page="page"
    :style="{ '--page-exit-y': slideDirection > 0 ? '-32px' : '32px' }"
    :inert="overlayOpen"
  >
    <HomeNavigationHint v-if="page === 0 && !homeQuiet && !overlayOpen" />
    <LibraryPageMenu
      v-model="libraryPage"
      :visible="page === 1 || pageDragActive"
      @title="libraryPageTitle = $event"
      @home="go(0)"
      :home-active="page === 0"
      @pages="libraryPages = $event"
      @navigate="go(1)"
    />
    <section class="start-panel" aria-label="桌面">
      <div class="desktop-header">
        <div
          class="clock-action"
          role="button"
          tabindex="0"
          :aria-label="
            page === 1
              ? '返回首页'
              : homeQuiet
                ? '显示首页组件'
                : '隐藏首页组件'
          "
          @pointerdown.stop
          @click.stop="clickClock"
          @keydown.enter.prevent="clickClock"
          @keydown.space.prevent="clickClock"
        >
          <ClockWidget />
        </div>
        <SearchBox />
      </div>
      <div class="desktop-spacer" aria-hidden="true" />
      <div class="desktop-content">
        <BottomWidgets
          :active="page === 0"
          :inert="page === 1 || homeQuiet"
          :aria-hidden="page === 1 || homeQuiet"
        />
        <section
          class="desktop-library"
          :inert="page === 0"
          :aria-hidden="page === 0"
          aria-label="收藏页面内容"
        >
          <LibraryBoard
            v-if="page === 1"
            :key="libraryPage"
            :page-id="libraryPage"
            :title="libraryPageTitle"
            embedded
          />
        </section>
      </div>
    </section>
  </main>
</template>

<style scoped>
.guest-notice {color:white;text-shadow:0 1px 4px #222;font-size:13px;}
.desktop-top-actions {
  position: fixed;
  top: 16px;
  right: 22px;
  z-index: 2147483001;
  display: flex;
  align-items: center;
  gap: 10px;
}
.desktop-corner-actions {
  position: fixed;
  left: max(16px, env(safe-area-inset-left));
  bottom: max(16px, env(safe-area-inset-bottom));
  z-index: 2147483001;
  display: flex;
  align-items: center;
  gap: 8px;
}
.workspace-actions-host {
  min-width: 0;
}
.workspace-actions-host .desktop-top-actions {
  position: static;
}
.workspace-actions-host .guest-notice {
  color: inherit;
  text-shadow: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
#desktop-switch-slot {
  display: flex;
}

.desktop-pages {
  --desktop-menu-width: 107px;
  width: 100%;
  min-width: 0;
  height: 100svh;
  min-height: 0;
  overflow: clip;
  padding: clamp(48px, 6vh, 80px) 32px 100px;
}
.start-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  min-width: 0;
  /* Fit the active grid into the space between the search box and the Dock. */
  grid-template-rows: auto clamp(12px, 2svh, 24px) minmax(0, 1fr);
  align-items: stretch;
  width: 100%;
  height: 100%;
  min-height: 0;
}
.desktop-pages:has(.home-nav-hint.stacked),
.desktop-pages.is-apps-page.has-raised-actions {
  padding-bottom: 138px;
}
.desktop-header {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: clamp(12px, calc(16svh - 104px), 40px);
  transition: transform 290ms var(--motion-enter);
  z-index: 5;
}
.is-apps-page .desktop-header :deep(.search-form) { margin-top: 18px; }
.is-apps-page .desktop-header {
  padding-top: 0;
}
.is-apps-page .desktop-header :deep(.clock-time) {
  font-size: 42px;
}
.desktop-content {
  min-width: 0;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  min-height: 0;
  width: 100%;
  padding-inline: max(0px, calc(var(--desktop-menu-width) + 6px - 32px));
}
.desktop-content > * {
  grid-area: 1 / 1;
  min-width: 0;
  width: 100%;
  min-height: 0;
}
.desktop-content :deep(.library-board) {
  width: 100%;
  max-width: none;
}
.desktop-content :deep(.library-scroll) {
  padding: 0;
}
.desktop-library :deep(.library-scroll) {
  overflow-y: auto;
  scrollbar-width: thin;
}
.desktop-library :deep(.library-grid-container) {
  /* Keep all eight rows reachable when fitting them would shrink their labels. */
  height: auto;
  min-height: 100%;
  max-height: calc(var(--grid-natural-height) * 0.85);
  aspect-ratio: var(--grid-aspect);
}
.desktop-content :deep(.library-search) {
  display: none;
}
.desktop-content :deep(.bottom-widgets),
.desktop-library {
  transition:
    transform 290ms var(--motion-enter),
    opacity 180ms ease;
}
.desktop-library {
  opacity: 0;
  pointer-events: none;
}
.is-apps-page .desktop-library {
  opacity: 1;
  pointer-events: auto;
}
.is-apps-page :deep(.bottom-widgets) {
  transform: translateY(var(--page-exit-y));
  opacity: 0;
  pointer-events: none;
}
.clock-action {
  cursor: pointer;
  border-radius: 16px;
}
.clock-action:focus-visible {
  outline: 2px solid #b1eedc;
  outline-offset: 6px;
}
.is-home-quiet .desktop-header {
  transform: translateY(clamp(48px, 12vh, 120px));
}
.is-home-quiet :deep(.bottom-widgets) {
  opacity: 0;
  transform: translateY(60px);
  pointer-events: none;
}
.desktop-library-backdrop {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--glass-focus-duration) ease,
    visibility 0s var(--glass-focus-duration);
}
.desktop-library-backdrop.visible,
:global(
  body:has(
      .bottom-widgets .ui-draggable-dragging,
      .bottom-widgets .grid-selection-dragging,
      .desktop-transfer-preview
    )
    .desktop-library-backdrop
) {
  opacity: 1;
  visibility: visible;
  transition: opacity var(--glass-focus-duration) ease;
}
@media (max-height: 660px) {
  .desktop-pages {
    padding-top: clamp(12px, calc(33svh - 188px), 32px);
    padding-bottom: 90px;
  }
  .start-panel { grid-template-rows: auto 8px minmax(0, 1fr); }
  .desktop-header { padding-top: 0; }
  .desktop-header :deep(.clock-time) { font-size: 40px; }
  .desktop-header :deep(.search-form) { margin-top: 14px; }
}
@media (max-width: 1185px) {
  .desktop-pages:not(.is-apps-page) .desktop-content { padding-inline: 0; }
  .desktop-pages.is-apps-page .desktop-content { padding-inline-end: 0; }
}
@media (max-width: 699px) {
  .desktop-pages {
    --desktop-menu-width: 54px;
    padding-inline: 12px;
  }
  .desktop-pages.is-apps-page .desktop-header {
    padding-inline-start: calc(var(--desktop-menu-width) + 6px - 12px);
  }
  .desktop-content {
    padding-inline: calc(var(--desktop-menu-width) + 6px - 12px);
  }
}
@media (max-width: 540px) {
  .desktop-pages { padding-top: 40px; }
  .desktop-header { padding-top: 0; }
  .desktop-header :deep(.clock-time) { font-size: clamp(34px, 11vw, 48px); }
  .desktop-header :deep(.search-form) { margin-top: 16px; }
  .desktop-top-actions { top: 8px; right: 12px; }
  .guest-notice { font-size: 11px; max-width: 48vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
@media (max-height: 480px) {
  .desktop-pages { padding-top: 10px; }
  .desktop-header :deep(.clock-date) { display: none; }
  .desktop-pages:has(.home-nav-hint.stacked),
  .desktop-pages.is-apps-page.has-raised-actions { padding-bottom: 130px; }
  .start-panel {
    grid-template-rows: auto 6px minmax(0, 1fr);
  }
  .desktop-pages .desktop-header {
    flex-direction: row;
    justify-content: center;
    gap: clamp(8px, 2vw, 20px);
  }
  .desktop-pages .desktop-header :deep(.clock-time) {
    font-size: clamp(20px, 5vw, 28px);
    margin-bottom: 0.12em;
  }
  .desktop-pages .desktop-header :deep(.search-form) {
    margin-top: 0;
    min-width: 0;
    width: min(60vw, 416px);
  }
  .desktop-header :deep(.search-box) { gap: 6px; }
  .desktop-header :deep(.search-box input) { font-size: 14px; }
  .desktop-top-actions { top: 6px; right: 12px; }
  :global(body:has(.guest-notice, .wallpaper-status) .desktop-pages) { padding-top: 34px; }
}
@media (prefers-reduced-motion: reduce) {
  .desktop-header,
  .desktop-header :deep(.clock-time),
  .desktop-content :deep(.bottom-widgets),
  .desktop-library,
  .desktop-library-backdrop {
    transition: none;
  }
}
</style>

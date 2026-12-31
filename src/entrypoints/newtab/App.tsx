import { lazy, Suspense, useMemo, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement } from '@/shared/react';
import { clsx } from 'clsx';
import Portal, { MovablePortal } from '@/shared/components/base/Portal';
import './App.css';
import DesktopDialogs from '../../features/desktop/DesktopDialogs';
import { useIconHighlight } from '../../features/desktop/useIconHighlight';
import { guestTemplateStatus } from '../../features/sync/guest-template';
import { accountStorage, guestMode } from '../../shared/storage/account';
import { useDesktopPages } from '../../features/desktop/useDesktopPages';
import WorkspaceOverlay from '../../features/workspace/WorkspaceOverlay';
import DesktopSwitcher, {
  type DesktopSwitcherHandle,
} from '../../features/wallpaper/DesktopSwitcher';
import ClockWidget from '../../features/clock/ClockWidget';
import SearchBox from '../../features/search/SearchBox';
import { useGlassMode } from '../../features/desktop/glass/preferences';
import { useDockClearance } from '../../features/desktop/useDockClearance';
import DesktopDock from '../../features/desktop/DesktopDock';
import HomeNavigationHint from '../../features/desktop/HomeNavigationHint';
import { settingsPage } from '../../features/desktop/settings-state';
import ThemeSwitch from '../../features/desktop/ThemeSwitch';
import AccountButton from '../../features/auth/AccountButton';
import BottomWidgets from '../../features/desktop/BottomWidgets';
import WallpaperWheel from '../../features/shortcuts/WallpaperWheel';
import LibraryBoard from '../../features/library/LibraryBoard';
import LibraryPageMenu from '../../features/library/LibraryPageMenu';
import { pageDragActive } from '../../features/library/page-drag';
import type { LibraryPage } from '../../shared/storage/database';
import {
  dockPages,
  shortcutActions,
  type DockPage,
} from '../../features/shortcuts/actions';
const MemoBoard = lazy(() => import('../../features/memo/MemoBoard'));
export default function App() {
  useSignals();
  useIconHighlight();
  const memoBoard = useElement<React.ComponentRef<typeof MemoBoard>>();
  useGlassMode();
  const activePage = useSignal<DockPage>('duoyu-home');
  const overlayOpen = useComputed(() => activePage.value !== 'duoyu-home');
  const toolPage = useComputed(() => activePage.value === 'duoyu-memo');
  const overlayLabel = useComputed(() =>
    toolPage.value
      ? shortcutActions.find((item) => item.id === activePage.value)!.name
      : '工作区',
  );
  const desktopSwitcher = useRef<DesktopSwitcherHandle>(null);
  const workspaceActionsHost = useElement<HTMLElement>();
  function navigate(target: DockPage) {
    activePage.value = target;
    if (target === 'duoyu-home' && page.value !== 0) void go(0);
  }
  function stepDockPage(direction: number) {
    const next = dockPages[dockPages.indexOf(activePage.value) + direction];
    if (next) navigate(next);
  }
  const { page, root, go } = useDesktopPages(
    () => overlayOpen.value,
    stepPage,
    () => navigate('duoyu-workspace'),
  );
  const libraryPage = useSignal(
    useMemo(
      () => accountStorage.getItem('duoyu-library-page') || 'default',
      [],
    ),
  );
  useChange(
    [page.value, libraryPage.value] as const,
    ([current, id]) => {
      settingsPage.value = current === 0 ? 'home' : id;
    },
    { immediate: true },
  );
  useChange(libraryPage.value, (value) =>
    accountStorage.setItem('duoyu-library-page', value),
  );
  const libraryPageTitle = useSignal('常用收藏');
  const libraryPages = useSignal<LibraryPage[]>([]);
  const homeQuiet = useSignal(false);
  const cornerActions = useElement<HTMLElement>();
  const aboveDock = useDockClearance(cornerActions, 'left');
  const slideDirection = useSignal(1);
  async function clickClock() {
    if (page.value !== 0) {
      homeQuiet.value = false;
      await go(0);
    } else {
      homeQuiet.value = !homeQuiet.value;
      await afterLayout();
      document.dispatchEvent(new Event('desktop-page-change'));
    }
  }
  useChange(page.value, () => {
    homeQuiet.value = false;
  });
  useChange(
    [page.value, libraryPage.value] as const,
    async ([current, id], [previous, previousId], cleanup) => {
      let cancelled = false;
      let animation: Animation | undefined;
      cleanup(() => {
        cancelled = true;
        animation?.cancel();
      });
      if (current === previous && (current === 0 || id === previousId)) return;
      await afterLayout();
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
  return (
    <>
      <MovablePortal
        to={workspaceActionsHost.value || document.body}
        className="desktop-top-actions"
      >
        {guestMode && !toolPage.value ? (
          <span className="guest-notice">
            {guestTemplateStatus.value || '官方模板 · 登录后可编辑'}
          </span>
        ) : null}
        <div
          ref={cornerActions.attach}
          className="desktop-corner-actions"
          style={
            aboveDock.value &&
            !(page.value === 0 && homeQuiet.value && !overlayOpen.value)
              ? { bottom: aboveDock.value + 'px' }
              : undefined
          }
        >
          <AccountButton />
          <ThemeSwitch />
          <button
            aria-label="切换桌面"
            title="切换桌面"
            className="desktop-switch-entry glass-control glass-interactive"
            onClick={() => void desktopSwitcher.current?.open()}
          >
            <img src="/images/switch-desktop.png" alt="" />
          </button>
        </div>
      </MovablePortal>
      <DesktopDialogs />
      <DesktopSwitcher
        ref={desktopSwitcher}
        onSelected={() => {
          activePage.value = 'duoyu-home';
          homeQuiet.value = false;
          go(0);
        }}
      />

      <Portal>
        <div
          aria-hidden="true"
          className={clsx('desktop-library-backdrop glass-focus-layer', {
            visible: page.value === 1,
          })}
        />
      </Portal>
      <WallpaperWheel onNavigate={navigate} />
      <WorkspaceOverlay
        page={
          toolPage.value ? (
            <Suspense fallback={null}>
              <MemoBoard ref={memoBoard.attach} />
            </Suspense>
          ) : null
        }
        toolbarActions={
          <div
            ref={workspaceActionsHost.attach}
            className="workspace-actions-host"
          />
        }
        value={overlayOpen.value}
        label={overlayLabel.value}
        toolPage={toolPage.value}
        showWallpaper={activePage.value === 'duoyu-memo'}
        onValueChange={() => {
          activePage.value = 'duoyu-home';
        }}
        onHome={() => {
          navigate('duoyu-home');
        }}
        onStep={stepDockPage}
        onStepMenu={(event) => {
          memoBoard.value?.stepMenu(event);
        }}
      />
      <DesktopDock
        hidden={page.value === 0 && homeQuiet.value && !overlayOpen.value}
        activePage={
          page.value === 0 || overlayOpen.value ? activePage.value : undefined
        }
        onNavigate={navigate}
      />
      <main
        ref={root.attach}
        data-desktop-page={page.value}
        inert={overlayOpen.value}
        className={clsx('newtab desktop-pages', {
          'is-apps-page': page.value === 1,
          'has-raised-actions': !!aboveDock.value,
          'is-desktop-dragging': pageDragActive.value,
          'is-home-quiet': page.value === 0 && homeQuiet.value,
        })}
        style={{ '--page-exit-y': slideDirection.value > 0 ? '-32px' : '32px' }}
      >
        {page.value === 0 && !homeQuiet.value && !overlayOpen.value ? (
          <HomeNavigationHint />
        ) : null}
        <LibraryPageMenu
          value={libraryPage.value}
          visible={page.value === 1 || pageDragActive.value}
          homeActive={page.value === 0}
          onValueChange={(next) => {
            libraryPage.value = next;
          }}
          onTitle={(event) => {
            libraryPageTitle.value = event;
          }}
          onHome={() => {
            go(0);
          }}
          onPages={(event) => {
            libraryPages.value = event;
          }}
          onNavigate={() => {
            go(1);
          }}
        />
        <section aria-label="桌面" className="start-panel">
          <div className="desktop-header">
            <div
              role="button"
              tabIndex={0}
              aria-label={
                page.value === 1
                  ? '返回首页'
                  : homeQuiet.value
                    ? '显示首页组件'
                    : '隐藏首页组件'
              }
              className="clock-action"
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                clickClock();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  clickClock();
                }
                if (event.key === ' ') {
                  event.preventDefault();
                  clickClock();
                }
              }}
            >
              <ClockWidget />
            </div>
            <SearchBox />
          </div>
          <div aria-hidden="true" className="desktop-spacer" />
          <div className="desktop-content">
            <BottomWidgets
              active={page.value === 0}
              inert={page.value === 1 || homeQuiet.value}
              aria-hidden={page.value === 1 || homeQuiet.value}
            />
            <section
              inert={page.value === 0}
              aria-hidden={page.value === 0}
              aria-label="收藏页面内容"
              className="desktop-library"
            >
              {page.value === 1 ? (
                <LibraryBoard
                  key={libraryPage.value}
                  pageId={libraryPage.value}
                  title={libraryPageTitle.value}
                  embedded
                />
              ) : null}
            </section>
          </div>
        </section>
      </main>
    </>
  );
}

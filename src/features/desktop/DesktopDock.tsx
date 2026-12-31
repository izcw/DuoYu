import { useMouseDrag } from '../../shared/useDragSession';
import { useMemo, useLayoutEffect, useRef, Fragment } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import Portal from '@/shared/components/base/Portal';
import './DesktopDock.css';
import { accountDrag } from '../auth/edit-access';
import {
  accountStorage,
  guestMode,
  scopedKey,
} from '../../shared/storage/account';
import { liveQuery } from 'dexie';
import { database, type LibraryItem } from '../../shared/storage/database';
import WorkspaceFavicon from '../workspace/WorkspaceFavicon';
import {
  beginDockDrag,
  cancelPageDrag,
  dockIncomingItemId,
  dockInsertBeforeId,
} from '../library/page-drag';
import { openWebTab } from '../../shared/open-web-tab';
import {
  dockPages,
  isDockPage,
  shortcutActions,
  type DockPage,
} from '../shortcuts/actions';
import BaseDialog from '../../shared/components/base/BaseDialog';
import FolderIconGrid from '../library/FolderIconGrid';
import {
  FOLDER_DIALOG_COLUMNS,
  folderDialogWidth,
  FOLDER_DIALOG_ROWS,
} from '../library/grid-config';
import { useDragLanding } from '../../shared/drag-landing';
import ReorderTransition from '../../shared/components/base/ReorderTransition';

type Props = {
  activePage?: DockPage;
  hidden?: boolean;
  onNavigate?: (page: DockPage) => void;
};
export default function DesktopDock(props: Props) {
  useSignals();
  const activePageInput = useInput(props.activePage);
  const defaults = [...dockPages, 'duoyu-translate'];
  function scrollDock(event: React.WheelEvent) {
    if (
      event.ctrlKey ||
      !event.deltaY ||
      Math.abs(event.deltaX) >= Math.abs(event.deltaY)
    )
      return;
    const items = (event.currentTarget as HTMLElement).querySelector(
      '.dock-items',
    );
    if (!items || items.scrollWidth <= items.clientWidth) return;
    event.preventDefault();
    items.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
  }
  const dragPreview = useDragLanding();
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
  const order = useSignal(useMemo(readOrder, []));
  const savingOrder = useSignal(false);
  function cloudOrder() {
    if (dragged.value || savingOrder.value) return;
    order.value = readOrder();
  }
  useLayoutEffect(() => {
    window.addEventListener('duoyu-sync-preferences', cloudOrder);
  }, []);
  const links = useSignal<LibraryItem[]>([]);
  const dockReady = useRef(false);
  useLayoutEffect(() => {
    const subscription = liveQuery(() =>
      database.libraryItems.where('pageId').equals('__dock').toArray(),
    ).subscribe((value) => {
      // Avoid asking React to measure an unchanged empty link list.
      if (value.length || links.value.length) links.value = value;
      if (!dockReady.current) {
        dockReady.current = true;
        warmWorkspace();
      }
      if (value.some((item) => item.id === dockIncomingItemId.value))
        dockIncomingItemId.value = '';
    });
    return () => subscription.unsubscribe();
  }, []);
  useLayoutEffect(
    () => () => {
      window.removeEventListener('duoyu-sync-preferences', cloudOrder);
      dragPreview.dispose();
    },
    [],
  );
  const dockLinks = useComputed(() => {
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
    for (const children of folders.values())
      children.sort((a, b) => a.order - b.order);
    return { roots, folders };
  });
  const items = useComputed(() =>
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
            icon: !activePageInput.value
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
  const dockEntries = useComputed(() => {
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
  const openedFolder = useSignal('');
  const dockError = useSignal('');
  useChange(openedFolder.value, () => {
    dockError.value = '';
  });
  const folderPage = useSignal(0);
  const folder = useComputed(() => {
    const item = dockLinks.value.roots.get(openedFolder.value);
    return item?.kind === 'folder' ? item : undefined;
  });
  const children = (id: string) => dockLinks.value.folders.get(id) ?? [];
  const folderChildren = useComputed(() => children(openedFolder.value));
  const folderPages = useComputed(() =>
    Math.max(
      1,
      Math.ceil(
        folderChildren.value.length /
          (FOLDER_DIALOG_COLUMNS * FOLDER_DIALOG_ROWS),
      ),
    ),
  );
  useChange(folderPages.value, (count) => {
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
  const dragged = useSignal('');
  const original = useRef<string[]>([]);
  const slots = useRef<{ id: string; center: number }[]>([]);
  const dragScroller = useRef<HTMLElement | undefined>(undefined);
  const suppressClick = useRef(false);
  // Start loading local chunks only when the user approaches a tool.
  // Only warm the local module for returning workspace users. Do not mount the
  // board or query any browser tabs until the user actually opens it.
  const workspaceHint = 'cache:workspace-day';
  const today = () => new Date().toDateString();
  const warmFrame = useRef<number | undefined>(undefined);
  const warmIdle = useRef<number | undefined>(undefined);
  // Wait for the first local Dock result before taking an idle slot.
  function warmWorkspace() {
    if (typeof requestIdleCallback !== 'function') return;
    try {
      if (accountStorage.getItem(workspaceHint) !== today()) return;
    } catch {
      return;
    }
    warmFrame.current = requestAnimationFrame(() => {
      warmIdle.current = requestIdleCallback(() => {
        if (!document.hidden) prepareTool('duoyu-workspace');
      });
    });
  }
  useChange(activePageInput.value, (page) => {
    if (page !== 'duoyu-workspace') return;
    try {
      const day = today();
      if (accountStorage.getItem(workspaceHint) !== day)
        accountStorage.setItem(workspaceHint, day);
    } catch {
      // Intent-based preloading still works without persistent storage.
    }
  });
  useLayoutEffect(
    () => () => {
      if (warmFrame.current !== undefined)
        cancelAnimationFrame(warmFrame.current);
      if (warmIdle.current !== undefined) cancelIdleCallback(warmIdle.current);
    },
    [],
  );
  function prepareTool(id: string) {
    if (id === activePageInput.value || dragged.value) return;
    if (id === 'duoyu-workspace')
      void import('../workspace/WorkspaceBoard').catch(() => {});
    if (id === 'duoyu-memo') void import('../memo/MemoBoard').catch(() => {});
  }
  function activate(item: (typeof items.value)[number]) {
    if (suppressClick.current || dragged.value) return;
    dockError.value = '';
    if (isDockPage(item.id)) props.onNavigate?.(item.id);
    else if (dockLinks.value.roots.get(item.id)?.kind === 'folder') {
      openedFolder.value = item.id;
      folderPage.value = 0;
    } else void openFolderLink(item);
  }
  const trackMouse = useMouseDrag();
  function press(event: React.MouseEvent, id: string) {
    if (guestMode || event.button !== 0 || savingOrder.value || isDockPage(id))
      return;
    const source = event.currentTarget as HTMLElement;
    const dock = source.closest('.desktop-dock')!;
    function move(e: MouseEvent) {
      if (!dragged.value) {
        start(event, id, source);
      }
      if (dock.contains(document.elementFromPoint(e.clientX, e.clientY)))
        over(e);
    }
    function release(e: MouseEvent) {
      if (!dragged.value) return;
      if (dock.contains(document.elementFromPoint(e.clientX, e.clientY)))
        void drop(e);
      else finish();
    }
    trackMouse(event, {
      move,
      release,
      cancel() {
        if (dragged.value) finish();
      },
    });
  }
  function start(
    event: MouseEvent | React.MouseEvent,
    id: string,
    source: HTMLElement,
  ) {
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
    original.current = items.value.map((item) => item.id);
    if (dockLinks.value.roots.has(id)) beginDockDrag(id, source);
    dragScroller.current = source.parentElement!;
    const offset = dragScroller.current.scrollLeft;
    slots.current = [
      ...dragScroller.current.querySelectorAll<HTMLElement>('.dock-entry'),
    ].map((el) => {
      const bounds = el.getBoundingClientRect();
      return {
        id: el.dataset.dockId!,
        center: bounds.left + bounds.width / 2 + offset,
      };
    });
    dragged.value = id;
    suppressClick.current = true;
  }
  function over(event: MouseEvent | React.MouseEvent) {
    if (!dragged.value) return;
    event.preventDefault();
    // Frozen slot positions prevent animated siblings from changing the target.
    const x = event.clientX + (dragScroller.current?.scrollLeft ?? 0);
    const index = slots.current.filter(
      (slot) => slot.id !== dragged.value && x > slot.center,
    ).length;
    const next = original.current.filter((id) => id !== dragged.value);
    next.splice(Math.max(dockPages.length, index), 0, dragged.value);
    if (next.some((id, i) => id !== order.value[i])) order.value = next;
  }
  function finish() {
    dragPreview.dispose();
    cancelPageDrag();
    if (dragged.value) order.value = original.current;
    dragged.value = '';
    slots.current = [];
    dragScroller.current = undefined;
    setTimeout(() => {
      suppressClick.current = false;
    }, 0);
  }
  async function drop(event: MouseEvent | React.MouseEvent) {
    if (!dragged.value || savingOrder.value) return;
    event.preventDefault();
    // Commit the position already shown by dragover, not a second hit test against
    // siblings which may still be animating underneath the pointer.
    const next = [...order.value];
    const previous = [...original.current];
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
  return (
    <>
      <Portal>
        <nav
          inert={props.hidden}
          aria-hidden={props.hidden}
          aria-label="快捷 Dock"
          className={clsx('desktop-dock glass-surface', {
            'dock-hidden': props.hidden,
          })}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onWheel={(event) => {
            event.stopPropagation();
            scrollDock(event);
          }}
          onDragOver={over}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            drop(event);
          }}
        >
          {dockError.value && !folder.value ? (
            <p role="alert" className="dock-error">
              {dockError.value}
            </p>
          ) : null}
          <ReorderTransition className="dock-items">
            {dockEntries.value.map((item) => (
              <Fragment key={item.id}>
                {item.id === '__dock-divider' ? (
                  <span
                    key="dock-divider"
                    aria-hidden="true"
                    className="dock-divider"
                  />
                ) : item.id === '__dock-incoming' ? (
                  <span aria-hidden="true" className="dock-incoming" />
                ) : (
                  <button
                    key={item.id}
                    data-dock-id={item.id}
                    draggable={false}
                    data-drag-handle={
                      (!isDockPage(item.id) && !savingOrder.value) || undefined
                    }
                    aria-label={item.name}
                    title={item.name}
                    aria-current={
                      item.id === props.activePage ? 'page' : undefined
                    }
                    {...accountDrag(!isDockPage(item.id))}
                    className={clsx('dock-entry', {
                      'dock-dragging': dragged.value === item.id,
                    })}
                    onMouseDown={(event) => {
                      if (event.button === 0) {
                        press(event, item.id);
                      }
                    }}
                    onDragStart={(event) => {
                      event.preventDefault();
                    }}
                    onPointerEnter={() => {
                      prepareTool(item.id);
                    }}
                    onFocus={() => {
                      prepareTool(item.id);
                    }}
                    onClick={() => {
                      activate(item);
                    }}
                  >
                    <span className="dock-tile">
                      {dockLinks.value.roots.get(item.id)?.kind === 'folder' ? (
                        <span className="dock-folder-preview">
                          {children(item.id)
                            .slice(0, 9)
                            .map((child) => (
                              <WorkspaceFavicon
                                key={child.id}
                                src={child.icon}
                                pageUrl={child.url}
                                title={child.name}
                              />
                            ))}
                        </span>
                      ) : dockLinks.value.roots.has(item.id) ? (
                        <WorkspaceFavicon
                          src={item.icon}
                          pageUrl={item.url}
                          title={item.name}
                        />
                      ) : (
                        <img src={item.icon} alt="" draggable="false" />
                      )}
                    </span>
                    <span
                      className={clsx('dock-dot', {
                        active: item.id === props.activePage,
                      })}
                    />
                  </button>
                )}
              </Fragment>
            ))}
          </ReorderTransition>
        </nav>
      </Portal>
      <BaseDialog
        open={!!folder.value}
        width={folderDialogWidth(folderChildren.value.length)}
        folder
        title={folder.value?.name || '文件夹'}
        onOpenChange={() => {
          openedFolder.value = '';
        }}
      >
        <div className="dock-folder-content">
          {dockError.value ? <p role="alert">{dockError.value}</p> : null}
          <FolderIconGrid
            items={folderChildren.value}
            columns={FOLDER_DIALOG_COLUMNS}
            rows={FOLDER_DIALOG_ROWS}
            page={Math.min(folderPage.value, folderPages.value - 1)}
            labels
            disabled={false}
            onOpen={openFolderLink}
            onEscape={() => {
              openedFolder.value = '';
            }}
          />
        </div>
        {folderPages.value > 1 ? (
          <nav aria-label="文件夹翻页" className="dock-folder-pages">
            {Array.from({ length: folderPages.value }, (_, i) => i + 1).map(
              (n) => (
                <button
                  key={n}
                  aria-pressed={folderPage.value === n - 1}
                  onClick={() => {
                    folderPage.value = n - 1;
                  }}
                >
                  {n}
                </button>
              ),
            )}
          </nav>
        ) : null}
      </BaseDialog>
    </>
  );
}

import { useLayoutEffect, useRef, lazy, Suspense } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement, useInput } from '@/shared/react';
import Portal from '@/shared/components/base/Portal';
import './LibraryBoard.css';
import { requireAccount } from '../auth/edit-access';
import type { WidgetSize } from '../../shared/storage/database';
import MenuAdd from '@icon-park/react/es/icons/Add';
import MenuFolder from '@icon-park/react/es/icons/Folder';
import MenuAllApplication from '@icon-park/react/es/icons/AllApplication';
import MenuApplicationMenu from '@icon-park/react/es/icons/ApplicationMenu';
import MenuPicture from '@icon-park/react/es/icons/Picture';
import MenuSearch from '@icon-park/react/es/icons/Search';
import MenuSetting from '@icon-park/react/es/icons/Setting';
import { accountStorage } from '../../shared/storage/account';
import { truncateLinkTitle } from './link-title';
import { liveQuery } from 'dexie';
import { browser } from 'wxt/browser';
import { database, type LibraryItem } from '../../shared/storage/database';
import { webUrl } from '../workspace/collections';
import {
  saveLibraryItem,
  moveLibraryItem,
  deleteLibraryItem,
  type LibraryDraft,
} from './library';
import './library.css';
import { isWallpaperBlank } from '../wallpaper/blank-area';
const EditorDialog = lazy(
  () => import('../../shared/components/base/EditorDialog'),
);
const ConfirmDialog = lazy(
  () => import('../../shared/components/base/ConfirmDialog'),
);
import { openSettings } from '../desktop/settings-state';
import LibraryGrid from './LibraryGrid';
import { LIBRARY_GRID_ROWS } from './grid-config';
import { mergeLibraryLinks } from './library';
import { requireLibraryPage } from './pages';
import { normalizeSize } from './grid-layout';
const DesktopTools = lazy(() => import('../desktop/DesktopTools'));
const LinkIconEditor = lazy(() => import('./LinkIconEditor'));
type Props = {
  onClose?: () => void;
  pageId?: string;
  embedded?: boolean;
  title?: string;
  rows?: number;
  alignment?: 'center' | 'end';
};
export default function LibraryBoard(props: Props) {
  useSignals();
  const pageIdInput = useInput(props.pageId ?? 'default');
  const embeddedInput = useInput(props.embedded ?? false);
  const rowsInput = useInput(props.rows ?? LIBRARY_GRID_ROWS);
  const alignmentInput = useInput(props.alignment ?? 'center');
  const board = useElement<HTMLElement>();
  const gridView = useElement<React.ComponentRef<typeof LibraryGrid>>();
  const insertionCell = useSignal<{ column: number; row: number }>();
  const tool = useSignal<'' | 'widgets' | 'wallpaper' | 'search'>('');
  const automatic = useSignal(
    accountStorage.getItem('duoyu-layout-' + pageIdInput.value) === 'auto',
  );
  useChange(automatic.value, (value) =>
    accountStorage.setItem(
      'duoyu-layout-' + pageIdInput.value,
      value ? 'auto' : 'free',
    ),
  );
  function cloudLayout() {
    automatic.value =
      accountStorage.getItem('duoyu-layout-' + pageIdInput.value) === 'auto';
  }
  useLayoutEffect(() => {
    window.addEventListener('duoyu-sync-preferences', cloudLayout);

    return () => {
      window.removeEventListener('duoyu-sync-preferences', cloudLayout);
    };
  }, []);
  function newPosition(width: number, height: number) {
    return gridView.value!.placement(insertionCell.value, width, height);
  }
  const context = useSignal<{ x: number; y: number }>();
  const contextMenu = useElement<HTMLElement>();
  function containInteraction(event: React.MouseEvent) {
    if (!isWallpaperBlank(event.target, event)) event.stopPropagation();
  }
  async function showContext(event: React.MouseEvent) {
    if (isWallpaperBlank(event.target, event)) return;
    event.stopPropagation();
    if ((event.target as Element).closest('input, textarea, select')) return;
    event.preventDefault();
    insertionCell.value = gridView.value?.cellAt(event.clientX, event.clientY);
    context.value = {
      x: Math.max(8, Math.min(event.clientX, innerWidth - 196)),
      y: Math.max(8, Math.min(event.clientY, innerHeight - 390)),
    };
    await afterLayout();
    contextMenu.value?.focus({ preventScroll: true });
  }
  function dismissContext(event?: Event) {
    if (
      event?.target instanceof Element &&
      event.target.closest('.library-context-menu')
    )
      return;
    context.value = undefined;
  }
  function contextKey(event: KeyboardEvent) {
    if (!context.value) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      context.value = undefined;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = [
        ...(contextMenu.value?.querySelectorAll<HTMLButtonElement>(
          'button:not(:disabled)',
        ) || []),
      ];
      const current = buttons.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      buttons[
        current < 0
          ? event.key === 'ArrowDown'
            ? 0
            : buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) %
            buttons.length
      ]?.focus({ preventScroll: true });
    } else if (event.key === 'Tab') context.value = undefined;
  }
  function contextAction(
    action:
      | 'link'
      | 'folder'
      | 'widgets'
      | 'layout'
      | 'wallpaper'
      | 'search'
      | 'settings',
  ) {
    context.value = undefined;
    if (action === 'layout' && !requireAccount()) return;
    if (action === 'layout') automatic.value = !automatic.value;
    else if (action === 'settings') openSettings('general', pageIdInput.value);
    else if (action === 'link' || action === 'folder')
      void edit(undefined, action);
    else tool.value = action;
  }
  useLayoutEffect(() => {
    document.addEventListener('pointerdown', dismissContext, true);
    document.addEventListener('keydown', contextKey, true);
    window.addEventListener('blur', dismissContext);
    window.addEventListener('resize', dismissContext);
    document.addEventListener('wheel', dismissContext, { passive: true });

    return () => {
      document.removeEventListener('pointerdown', dismissContext, true);
      document.removeEventListener('keydown', contextKey, true);
      window.removeEventListener('blur', dismissContext);
      window.removeEventListener('resize', dismissContext);
      document.removeEventListener('wheel', dismissContext);
    };
  }, []);
  async function addWidget(
    widget: 'calendar' | 'weather' | 'note',
    size?: WidgetSize,
  ) {
    const { width, height } = normalizeSize(
      size?.width ?? 3,
      size?.height ?? (widget === 'weather' ? 1 : 2),
      'widget',
      size,
    );
    const pageId = pageIdInput.value;
    const item = {
      ...newPosition(width, height),
      id: crypto.randomUUID(),
      kind: 'widget' as const,
      widget,
      pageId,
      name:
        widget === 'calendar' ? '日历' : widget === 'weather' ? '天气' : '便签',
      parent: '',
      url: '',
      icon: '',
      width,
      height,
      ...(size ? { widgetSize: size } : {}),
      order: Math.max(-1, ...items.value.map((i) => i.order)) + 1,
      updatedAt: Date.now(),
    };
    await database.transaction(
      'rw',
      database.libraryPages,
      database.libraryItems,
      async () => {
        await requireLibraryPage(pageId);
        await database.libraryItems.add(item);
      },
    );
  }
  // Each liveQuery notification replaces the whole snapshot. Edits use a separate draft.
  const items = useSignal<LibraryItem[]>([]);
  const folder = useSignal('');
  const query = useSignal('');
  const managing = useSignal(false);
  const loading = useSignal(true);
  const busy = useSignal(false);
  const error = useSignal('');
  const editing = useSignal(false);
  const editingId = useSignal<string>();
  const nameInput = useElement<HTMLInputElement>();
  const removing = useSignal<LibraryItem>();
  const draft = useSignal<LibraryDraft>({
    kind: 'link',
    name: '',
    url: '',
    icon: '',
    parent: '',
  });
  const dragging = useSignal('');
  const dropTarget = useSignal('');
  const subscription = useRef<{ unsubscribe(): void } | undefined>(undefined);
  const current = useComputed(() =>
    items.value.find((i) => i.id === folder.value),
  );
  const visible = useComputed(() => {
    const q = query.value.trim().toLocaleLowerCase();
    return items.value.filter((i) =>
      q
        ? `${i.name} ${i.url}`.toLocaleLowerCase().includes(q)
        : i.parent === folder.value,
    );
  });
  async function run(action: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      await action();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '操作失败，请重试';
    } finally {
      busy.value = false;
    }
  }
  async function edit(item?: LibraryItem, kind: 'link' | 'folder' = 'link') {
    if (!requireAccount()) return;
    if (item && item.kind !== 'link') return;
    if (!item && kind === 'folder') {
      await run(async () => {
        await saveLibraryItem({
          ...newPosition(3, 2),
          kind: 'folder',
          name: '新文件夹',
          url: '',
          icon: '',
          parent: '',
          pageId: pageIdInput.value,
        });
        folder.value = '';
        query.value = '';
        editing.value = false;
        removing.value = undefined;
      });
      return;
    }

    editingId.value = item?.id;
    draft.value = item
      ? {
          kind: item.kind,
          name: item.name,
          url: item.url,
          icon: item.icon,
          parent: item.parent,
        }
      : {
          kind,
          name: '',
          url: '',
          icon: '',
          parent: kind === 'folder' ? '' : folder.value,
        };
    titleNotice.value = '';
    editing.value = true;
    error.value = '';
    removing.value = undefined;
    await afterLayout();
    if (!item) urlInput.value?.focus({ preventScroll: true });
    else nameInput.value?.focus({ preventScroll: true });
  }
  function truncateName(event: React.SyntheticEvent) {
    if ((event.nativeEvent as InputEvent).isComposing) return;
    const input = event.target as HTMLInputElement;
    input.value = truncateLinkTitle(input.value);
    draft.value = { ...draft.value, name: input.value };
  }
  const urlInput = useElement<HTMLInputElement>();
  const metadataTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useLayoutEffect(
    () => () => {
      clearTimeout(metadataTimer.current);
    },
    [],
  );
  function urlChanged() {
    clearTimeout(metadataTimer.current);
    metadataTimer.current = setTimeout(() => {
      if (!editing.value) return;
      void fetchTitle();
      void iconEditor.value?.refreshAutomatic(false);
    }, 450);
  }
  const titleNotice = useSignal('');
  const fetchingTitle = useSignal(false);
  const fetchingMetadata = useSignal(false);
  const iconEditor = useElement<React.ComponentRef<typeof LinkIconEditor>>();
  async function fetchMetadata() {
    if (fetchingMetadata.value || fetchingTitle.value || busy.value) return;
    try {
      const url = new URL(draft.value.url.trim());
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error();
    } catch {
      titleNotice.value = '请输入完整的 http:// 或 https:// 网址';
      return;
    }
    fetchingMetadata.value = true;
    try {
      await Promise.all([
        fetchTitle(true),
        iconEditor.value?.refreshAutomatic(),
      ]);
    } finally {
      fetchingMetadata.value = false;
    }
  }
  const titleRequest = useRef(0);
  const lastAutoTitle = useRef('');
  const pendingTitleUrl = useRef('');
  async function fetchTitle(force = false) {
    const url = draft.value.url;
    if (
      draft.value.kind !== 'link' ||
      (!force &&
        draft.value.name.trim() &&
        draft.value.name !== lastAutoTitle.current)
    )
      return;
    try {
      const parsed = new URL(url);
      if (
        !['https:', 'http:'].includes(parsed.protocol) ||
        !parsed.hostname.includes('.')
      )
        return;
    } catch {
      return;
    }
    if (!force && fetchingTitle.value && pendingTitleUrl.current === url)
      return;
    pendingTitleUrl.current = url;
    const request = ++titleRequest.current;
    const previousName = draft.value.name;
    fetchingTitle.value = true;
    try {
      const origin = new URL(url).origin;
      const granted = await browser.permissions.contains({
        origins: [origin + '/*'],
      });
      if (!granted) {
        titleNotice.value =
          '网站访问权限未开启，请在扩展管理中允许访问所有网站，或手动填写名称';
        return;
      }
      titleNotice.value = '正在获取标题…';
      const result = await browser.runtime.sendMessage({
        type: 'website-title',
        url,
      });
      if (
        request !== titleRequest.current ||
        draft.value.url !== url ||
        draft.value.name !== previousName
      )
        return;
      const decoder = document.createElement('textarea');
      decoder.innerHTML = result?.title || '';
      const fetchedName = truncateLinkTitle(decoder.value.trim());
      if (fetchedName) {
        draft.value = { ...draft.value, name: fetchedName };
        lastAutoTitle.current = fetchedName;
      }
      titleNotice.value = fetchedName
        ? ''
        : result?.error ||
          '网页没有提供标题；可先打开网址，再重新填写网址以读取标签页标题';
    } catch {
      if (request === titleRequest.current)
        titleNotice.value = '标题获取失败，可手动填写';
    } finally {
      if (request === titleRequest.current) fetchingTitle.value = false;
    }
  }
  async function submit() {
    // Acquire the busy guard before any asynchronous title lookup or write.
    // saveLibraryItem resolves an empty title itself, using the submitted snapshot.
    await run(async () => {
      await saveLibraryItem(
        {
          ...draft.value,
          ...(!editingId.value && !draft.value.parent ? newPosition(1, 1) : {}),
          pageId: pageIdInput.value,
        },
        editingId.value,
      );
      editing.value = false;
    });
  }
  function open(item: LibraryItem) {
    if (managing.value) {
      void edit(item);
      return;
    }
    if (item.kind === 'folder') {
      folder.value = item.id;
      query.value = '';
    } else
      void run(async () => {
        const url = webUrl(item.url);
        if (url) await browser.tabs.create({ url });
      });
  }
  function drag(event: DragEvent, item: LibraryItem) {
    if (query.value || editing.value) {
      event.preventDefault();
      return;
    }
    dragging.value = item.id;
    event.dataTransfer?.setData('text/plain', item.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }
  function endDrag() {
    dragging.value = '';
    dropTarget.value = '';
  }
  function drop(item?: LibraryItem, intent: 'sort' | 'merge' = 'merge') {
    const id = dragging.value;
    endDrag();
    if (!id || id === item?.id) return;
    const dragged = items.value.find((i) => i.id === id);
    if (
      intent === 'merge' &&
      item?.kind === 'link' &&
      dragged?.kind === 'link'
    ) {
      void run(() => mergeLibraryLinks(id, item.id));
      return;
    }
    const intoFolder =
      intent === 'merge' && item?.kind === 'folder' && dragged?.kind === 'link';
    void run(() =>
      moveLibraryItem(
        id,
        intoFolder ? item.id : (item?.parent ?? folder.value),
        intoFolder ? undefined : item?.id,
      ),
    );
  }
  function key(event: React.KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (
      editing.value ||
      removing.value ||
      folder.value ||
      query.value ||
      managing.value
    ) {
      event.stopPropagation();
      event.preventDefault();
      if (editing.value) editing.value = false;
      else if (removing.value) removing.value = undefined;
      else if (query.value) query.value = '';
      else if (folder.value) folder.value = '';
      else managing.value = false;
    }
  }
  useChange(folder.value, () => {
    managing.value = false;
  });
  useLayoutEffect(() => {
    subscription.current = liveQuery(() => {
      const pageId = pageIdInput.value;
      // Legacy imports can have no pageId. Only the default page owns those rows.
      if (pageId === 'default')
        return database.libraryItems
          .orderBy('order')
          .filter((item) => !item.pageId || item.pageId === pageId)
          .toArray();
      return database.libraryItems
        .where('pageId')
        .equals(pageId)
        .sortBy('order');
    }).subscribe({
      next(value) {
        items.value = value;
        loading.value = false;
        if (folder.value && !value.some((i) => i.id === folder.value))
          folder.value = '';
      },
      error() {
        error.value = '无法读取收藏库，请重新打开后重试';
        loading.value = false;
      },
    });

    return () => {
      subscription.current?.unsubscribe();
    };
  }, []);
  return (
    <section
      ref={board.attach}
      aria-label="网址收藏库"
      className="library-board"
      onClick={containInteraction}
      onPointerDown={containInteraction}
      onContextMenu={showContext}
      onKeyDown={key}
      onDragEnd={endDrag}
    >
      {!embeddedInput.value ? (
        <button
          aria-label="关闭收藏库"
          className="library-close glass-control glass-interactive"
          onClick={() => {
            props.onClose?.();
          }}
        >
          {' × '}
        </button>
      ) : null}
      <label className="library-search glass-surface">
        <span aria-hidden="true">⌕</span>
        <input
          value={query.value}
          aria-label="搜索收藏"
          placeholder="搜索收藏名称或网址"
          type="search"
          onChange={(event) => {
            query.value = event.target.value;
          }}
        />
      </label>
      {folder.value ? (
        <nav aria-label="文件夹导航" className="library-actions">
          <button
            className="glass-control glass-interactive"
            onClick={() => {
              folder.value = '';
              query.value = '';
            }}
            onDragOver={(event) => {
              event.preventDefault();
              dropTarget.value = 'root';
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              run(() => moveLibraryItem(dragging.value, '')).finally(endDrag);
            }}
          >
            {' 返回收藏页 '}
          </button>
          <span>{current.value?.name}</span>
        </nav>
      ) : null}
      {editing.value && (
        <Suspense fallback={null}>
          <EditorDialog
            feedback={
              <> {error.value ? <p role="alert">{error.value}</p> : null}</>
            }
            open={editing.value}
            title={editingId.value ? '编辑网址' : '添加网址'}
            formLabel="编辑收藏"
            submitLabel="保存"
            disabled={busy.value}
            onClose={() => {
              editing.value = false;
            }}
            onSubmit={submit}
          >
            {draft.value.kind === 'link' ? (
              <label>
                网址
                <span className="title-input-row">
                  <span className="input-with-icon">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      aria-hidden="true"
                      className="input-leading-icon"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <ellipse cx="12" cy="12" rx="4" ry="9" />
                      <path d="M3 12h18" />
                    </svg>
                    <input
                      value={draft.value.url}
                      aria-label="收藏网址"
                      ref={urlInput.attach}
                      data-autofocus
                      placeholder="https://"
                      type="url"
                      required
                      onChange={(event) => {
                        draft.value = {
                          ...draft.value!,
                          url: event.target.value,
                        };
                      }}
                      onInput={urlChanged}
                    />
                  </span>
                  <button
                    type="button"
                    disabled={
                      fetchingMetadata.value ||
                      fetchingTitle.value ||
                      busy.value ||
                      !draft.value.url.trim()
                    }
                    className="fetch-title"
                    onClick={fetchMetadata}
                  >
                    {fetchingMetadata.value ? '正在获取' : '获取标题和图标'}
                  </button>
                </span>
              </label>
            ) : null}
            <div className="title-field">
              <label htmlFor="library-link-title">名称</label>
              <div className="title-input-row">
                <span className="input-with-icon">
                  <span aria-hidden="true" className="input-leading-icon">
                    T
                  </span>
                  <input
                    id="library-link-title"
                    ref={nameInput.attach}
                    value={draft.value.name}
                    aria-label="收藏名称"
                    placeholder="留空自动获取"
                    onChange={(event) => {
                      draft.value = {
                        ...draft.value!,
                        name: event.target.value,
                      };
                    }}
                    onInput={truncateName}
                    onCompositionEnd={truncateName}
                  />
                </span>
              </div>
              {titleNotice.value ? (
                <p role="status" className="title-status">
                  {titleNotice.value}
                </p>
              ) : null}
            </div>
            {draft.value.kind === 'link' ? (
              <Suspense fallback={null}>
                <LinkIconEditor
                  ref={iconEditor.attach}
                  value={draft.value.icon}
                  url={draft.value.url}
                  title={draft.value.name}
                  onValueChange={(next) => {
                    draft.value = { ...draft.value!, icon: next };
                  }}
                />
              </Suspense>
            ) : null}
          </EditorDialog>
        </Suspense>
      )}
      {removing.value ? (
        <Suspense fallback={null}>
          <ConfirmDialog
            title="确认删除"
            busy={busy.value}
            error={error.value}
            onCancel={() => {
              removing.value = undefined;
            }}
            onConfirm={() =>
              run(async () => {
                await deleteLibraryItem(removing.value!.id);
                removing.value = undefined;
              })
            }
          >
            删除「{removing.value.name}」？
            {removing.value.kind === 'folder' && '其中的网址会移回全部收藏。'}
          </ConfirmDialog>
        </Suspense>
      ) : null}
      {error.value && !removing.value ? (
        <p role="alert" className="library-error">
          {error.value}
        </p>
      ) : null}
      <div
        className="library-scroll"
        onDragOver={(event) => {
          event.preventDefault();
        }}
        onDrop={(event) => {
          if (event.target === event.currentTarget) {
            event.preventDefault();
            drop();
          }
        }}
      >
        {loading.value ? (
          <p className="library-empty">正在读取收藏…</p>
        ) : !visible.value.length && query.value ? (
          <p className="library-empty">{' 没有找到匹配的收藏 '}</p>
        ) : (
          <LibraryGrid
            ref={gridView.attach}
            automatic={automatic.value}
            rows={rowsInput.value}
            alignment={alignmentInput.value}
            items={visible.value}
            all={items.value}
            managing={managing.value}
            disabled={!!query.value || editing.value || busy.value}
            onOpen={open}
            onEdit={(event) => {
              edit(event);
            }}
            onRemove={(event) => {
              if (requireAccount()) removing.value = event;
              editing.value = false;
            }}
            onDrag={drag}
            onDragCancel={endDrag}
            onDrop={drop}
            onError={(event) => {
              error.value = event;
            }}
          />
        )}
      </div>
      {tool.value ? (
        <Suspense fallback={null}>
          <DesktopTools
            error={error.value}
            tool={tool.value}
            automatic={automatic.value}
            onClose={() => {
              tool.value = '';
            }}
            onLayout={(event) => {
              automatic.value = event;
            }}
            onAdd={(kind, size) =>
              run(async () => {
                await addWidget(kind, size);
                tool.value = '';
              })
            }
            onFolder={() => {
              tool.value = '';
              edit(undefined, 'folder');
            }}
          />
        </Suspense>
      ) : null}
      <Portal>
        {context.value ? (
          <div
            ref={contextMenu.attach}
            tabIndex={-1}
            role="menu"
            aria-label="收藏页菜单"
            className="library-context-menu glass-surface"
            style={{
              left: `${context.value.x}px`,
              top: `${context.value.y}px`,
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <button
              role="menuitem"
              disabled={loading.value || busy.value}
              className="glass-control glass-interactive"
              onClick={() => {
                contextAction('link');
              }}
            >
              <MenuAdd
                size={18}
                strokeWidth={2}
                fill="currentColor"
                aria-hidden="true"
              />
              <span>添加网址</span>
            </button>
            <button
              role="menuitem"
              disabled={loading.value || busy.value}
              className="glass-control glass-interactive"
              onClick={() => {
                contextAction('folder');
              }}
            >
              <MenuFolder
                size={18}
                strokeWidth={2}
                fill="currentColor"
                aria-hidden="true"
              />
              <span>新建文件夹</span>
            </button>
            {(
              [
                { id: 'search', name: '图标搜索', icon: MenuSearch },
                { id: 'widgets', name: '组件商店', icon: MenuAllApplication },
                { id: 'wallpaper', name: '壁纸商店', icon: MenuPicture },
                {
                  id: 'layout',
                  name: automatic.value ? '自由布局' : '自动布局',
                  icon: MenuApplicationMenu,
                },
                { id: 'settings', name: '设置', icon: MenuSetting },
              ] as const
            ).map((action) => (
              <button
                key={action.id}
                role="menuitem"
                disabled={busy.value}
                className="glass-control glass-interactive"
                onClick={() => {
                  contextAction(action.id);
                }}
              >
                <action.icon
                  size={18}
                  strokeWidth={2}
                  fill="currentColor"
                  aria-hidden="true"
                />
                <span>{action.name}</span>
              </button>
            ))}
          </div>
        ) : null}
      </Portal>
    </section>
  );
}

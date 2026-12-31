import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import Portal from '@/shared/components/base/Portal';
import { accountEdit } from '../auth/edit-access';
import { liveQuery } from 'dexie';
import { connectPageDrag, pageDragError } from './page-drag';
import { seedLibraryDemo } from './library';
import { database, type LibraryPage } from '../../shared/storage/database';
import '../../shared/side-menu.css';
import DesktopMenu from '../../shared/components/base/DesktopMenu';
const MenuEditorDialog = lazy(
  () => import('../../shared/components/base/MenuEditorDialog'),
);
import {
  ensureLibraryPage,
  addLibraryPage,
  removeLibraryPage,
  orderLibraryPages,
} from './pages';

type Props = {
  value: string;
  onValueChange: (next: string) => void;
  homeActive?: boolean;
  visible?: boolean;
  onTitle?: (value: string) => void;
  onHome?: () => void;
  onNavigate?: () => void;
  onPages?: (value: LibraryPage[]) => void;
};
export default function LibraryPageMenu(props: Props) {
  useSignals();
  const active = useInput(props.value);
  const pages = useSignal<LibraryPage[]>([]);
  const error = useSignal('');
  const editing = useSignal('');
  const name = useSignal('');
  const icon = useSignal('Bookmark');
  const busy = useSignal(false);
  const context = useSignal<{ page: LibraryPage; x: number; y: number }>();
  const contextPanel = useElement<HTMLElement>();
  function closeContext() {
    context.value = undefined;
  }
  function outsideContext(event: PointerEvent) {
    if (!contextPanel.value?.contains(event.target as Node)) closeContext();
  }
  function showContext(event: React.MouseEvent, page: LibraryPage) {
    if (busy.value) return;
    context.value = {
      page,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 188)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 100)),
    };
  }
  useChange(context.value, (menu) => {
    if (menu) contextPanel.value?.focus({ preventScroll: true });
  });
  function editPage() {
    if (!context.value) return;
    editing.value = context.value.page.id;
    name.value = context.value.page.name;
    icon.value = context.value.page.icon || 'Bookmark';
    error.value = '';
    closeContext();
  }
  function deletePage() {
    if (!context.value) return;
    remove(context.value.page.id);
    closeContext();
  }
  const disconnectDrag = useRef<(() => void) | undefined>(undefined);
  const disposed = useRef(false);
  const subscription = useRef<{ unsubscribe(): void } | undefined>(undefined);
  function select(page: LibraryPage) {
    props.onValueChange(page.id);
    props.onTitle?.(page.name);
  }
  async function run(action: () => Promise<unknown>) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      await action();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存失败';
    } finally {
      busy.value = false;
    }
  }
  function add() {
    closeContext();
    editing.value = '__new';
    let n = 1;
    while (pages.value.some((page) => page.name === `收藏页 ${n}`)) n++;
    name.value = `收藏页 ${n}`;
    icon.value = 'Bookmark';
    error.value = '';
  }
  function remove(id: string) {
    void run(async () => {
      const fallback = await removeLibraryPage(id);
      if (active.value === id) props.onValueChange(fallback);
    });
  }
  function rename() {
    if (!name.value.trim()) return;
    void run(async () => {
      if (editing.value === '__new') {
        props.onValueChange(await addLibraryPage(name.value, icon.value));
        props.onTitle?.(name.value.trim());
        props.onNavigate?.();
      } else {
        const updated = await database.libraryPages.update(editing.value, {
          name: name.value.trim().slice(0, 30),
          icon: icon.value,
        });
        if (!updated) throw new Error('该收藏页已被删除，请重新选择');
        if (active.value === editing.value) props.onTitle?.(name.value.trim());
      }
      editing.value = '';
    });
  }
  function choose(id: string) {
    if (id === 'home') return props.onHome?.();
    const page = pages.value.find((p) => p.id === id);
    if (page) {
      select(page);
      props.onNavigate?.();
    }
  }
  function reorder(ids: string[]) {
    if (busy.value) return;
    const original = pages.value;
    pages.value = ids.flatMap((id) => original.filter((p) => p.id === id));
    void run(async () => {
      try {
        await orderLibraryPages(ids);
      } catch (e) {
        pages.value = await database.libraryPages.orderBy('order').toArray();
        throw e;
      }
    });
  }
  useLayoutEffect(() => {
    void (async () => {
      document.addEventListener('pointerdown', outsideContext, true);
      window.addEventListener('resize', closeContext);
      window.addEventListener('blur', closeContext);
      window.addEventListener('wheel', closeContext);
      disconnectDrag.current = connectPageDrag((id) => {
        if (id === 'home') {
          props.onHome?.();
          return;
        }
        const page = pages.value.find((p) => p.id === id);
        if (page) {
          select(page);
          props.onNavigate?.();
        }
      });
      try {
        await ensureLibraryPage();
        await seedLibraryDemo();
      } catch (e) {
        error.value = String(e);
        return;
      }
      if (disposed.current) return;
      subscription.current = liveQuery(() =>
        database.libraryPages.orderBy('order').toArray(),
      ).subscribe({
        next(value) {
          pages.value = value;
          props.onPages?.(value);
          const selected = value.find((p) => p.id === active.value) || value[0];
          if (selected) select(selected);
        },
        error(e) {
          error.value = String(e);
        },
      });
    })();

    return () => {
      document.removeEventListener('pointerdown', outsideContext, true);
      window.removeEventListener('resize', closeContext);
      window.removeEventListener('blur', closeContext);
      window.removeEventListener('wheel', closeContext);
      disconnectDrag.current?.();
      disposed.current = true;
      subscription.current?.unsubscribe();
    };
  }, []);
  return (
    <>
      <DesktopMenu
        notice={
          <>
            {' '}
            {pageDragError.value || error.value ? (
              <p role="alert">{pageDragError.value || error.value}</p>
            ) : null}
          </>
        }
        library
        label="收藏页面"
        addLabel="添加收藏页"
        pinned={{ id: 'home', name: '首页', icon: 'Home' }}
        items={pages.value}
        active={props.homeActive ? 'home' : active.value}
        visible={props.visible || !!context.value}
        disabled={!!editing.value || busy.value}
        onSelect={choose}
        onAdd={add}
        onContext={(event, id) => {
          const p = pages.value.find((p) => p.id === id);
          if (p) showContext(event, p);
        }}
        onReorder={reorder}
      />
      <Portal>
        {context.value ? (
          <div
            ref={contextPanel.attach}
            role="menu"
            aria-label="收藏页操作"
            tabIndex={-1}
            className="page-context-menu side-menu-context glass-surface"
            style={{
              left: context.value.x + 'px',
              top: context.value.y + 'px',
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                closeContext();
              }
            }}
          >
            <button
              role="menuitem"
              disabled={busy.value}
              {...accountEdit}
              className="glass-control glass-interactive"
              onClick={editPage}
            >
              {' 修改名称和图标 '}
            </button>
            <button
              role="menuitem"
              disabled={pages.value.length < 2 || busy.value}
              title="删除页面，收藏移至其他页面"
              {...accountEdit}
              className="glass-control glass-interactive"
              onClick={deletePage}
            >
              {' 删除页面 '}
            </button>
          </div>
        ) : null}
      </Portal>
      {!!editing.value && (
        <Suspense fallback={null}>
          <MenuEditorDialog
            open={!!editing.value}
            title={editing.value === '__new' ? '添加收藏页' : '编辑收藏页'}
            adding={editing.value === '__new'}
            name={name.value}
            icon={icon.value}
            busy={busy.value}
            error={error.value}
            onNameChange={(next) => {
              name.value = next;
            }}
            onIconChange={(next) => {
              icon.value = next;
            }}
            onClose={() => {
              editing.value = '';
            }}
            onSubmit={rename}
          />
        </Suspense>
      )}
    </>
  );
}

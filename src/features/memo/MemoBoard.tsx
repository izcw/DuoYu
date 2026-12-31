import { useState, useLayoutEffect, useRef, useImperativeHandle } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement } from '@/shared/react';
import { clsx } from 'clsx';
import { liveQuery } from 'dexie';
import { database, type Memo } from '../../shared/storage/database';
import { guestMode } from '../../shared/storage/account';
import { syncState } from '../sync/client';
import { requireAccount } from '../auth/edit-access';
import DesktopMenu from '../../shared/components/base/DesktopMenu';
import PageIcon from '../../shared/components/base/PageIcon';
import MenuEditorDialog from '../../shared/components/base/MenuEditorDialog';
import ReorderTransition from '../../shared/components/base/ReorderTransition';
import { useDragLanding } from '../../shared/drag-landing';
import ConfirmDialog from '../../shared/components/base/ConfirmDialog';
import Archive from '@icon-park/react/es/icons/FolderDownload';
import Search from '@icon-park/react/es/icons/Search';
import NotesIcon from '@icon-park/react/es/icons/Notes';
import { minZoom, useMemoCanvas } from './useMemoCanvas';
import MemoOverview from './MemoOverview';
import MemoCard from './MemoCard';
import { memoSearchText } from './markdown';
import {
  archiveMemos,
  readMemoView,
  bringToFront,
  createMemo,
  memoColors,
  reorderArchive,
  updateMemo,
} from './memos';
import '../../shared/board-search.css';
import '../../shared/side-menu.css';
import './memo.css';
type Gesture = {
  id: string;
  pointer: number;
  action: 'move' | 'resize' | 'sort';
  startX: number;
  startY: number;
  origin: Pick<Memo, 'x' | 'y' | 'width' | 'height'>;
  moved: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  members: Set<string>;
  target: string;
  after: boolean;
};
export type MemoBoardHandle = { stepMenu: (direction: number) => void };

type Props = { ref?: React.Ref<MemoBoardHandle> };
export default function MemoBoard(props: Props) {
  useSignals();
  const views = [
    { id: 'wall', name: '便签墙', icon: 'Notes' },
    { id: 'archive', name: '归档', icon: 'Folder' },
  ] as const;
  const view = useSignal('wall');
  const pages = useSignal<import('../../shared/storage/database').MemoPage[]>(
    [],
  );
  const pageForm = useSignal(false);
  const pageEditing = useSignal('');
  const pageName = useSignal('');
  const pageIcon = useSignal('Notes');
  const pageBusy = useSignal(false);
  const pageError = useSignal('');
  const activeMenu = useComputed(() =>
    [...views, ...pages.value].find((item) => item.id === view.value),
  );
  useLayoutEffect(() => {
    const pageSubscription = liveQuery(() =>
      database.memoPages.orderBy('order').toArray(),
    ).subscribe({
      next: (value) => {
        pages.value = value;
      },
      error: () => {
        error.value = '便签菜单读取失败';
      },
    });
    return () => pageSubscription.unsubscribe();
  }, []);
  function editPage(id = '') {
    if (!requireAccount()) return;
    const page = pages.value.find((item) => item.id === id);
    pageName.value = page?.name ?? '';
    pageIcon.value = page?.icon ?? 'Notes';
    pageEditing.value = id;
    pageError.value = '';
    pageForm.value = true;
  }
  async function savePage() {
    const name = pageName.value.trim();
    if (!name || pageBusy.value || !requireAccount()) return;
    pageBusy.value = true;
    try {
      const id = pageEditing.value || crypto.randomUUID();
      await database.transaction('rw', database.memoPages, async () => {
        if (pageEditing.value)
          await database.memoPages.update(id, { name, icon: pageIcon.value });
        else {
          const last = await database.memoPages.orderBy('order').last();
          await database.memoPages.add({
            id,
            name,
            icon: pageIcon.value,
            order: (last?.order ?? -1) + 1,
          });
        }
      });
      changeView(id);
      pageForm.value = false;
    } catch (e) {
      pageError.value = e instanceof Error ? e.message : '菜单保存失败';
    } finally {
      pageBusy.value = false;
    }
  }
  function sortPages(ids: string[]) {
    void run(() =>
      database.transaction('rw', database.memoPages, () =>
        Promise.all(
          ids.map((id, order) => database.memoPages.update(id, { order })),
        ),
      ),
    );
  }
  const [dates] = useState(
    () =>
      new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }),
  );
  const visibleNotes = useSignal<Memo[]>([]);
  const loaded = useSignal(false);
  const query = useSignal('');
  const pending = useSignal(false);
  useLayoutEffect(() => {
    const queueSubscription = guestMode
      ? undefined
      : liveQuery(() => database.syncOutbox.count()).subscribe((count) => {
          pending.value = count > 0;
        });
    return () => queueSubscription?.unsubscribe();
  }, []);
  const syncLabel = useComputed(() => {
    if (guestMode) return '访客只读';
    const { status } = syncState.value;
    if (status === '正在同步') return status;
    if (pending.value || status === '待同步' || status === '有更改待处理')
      return '';
    return status === '未登录' ? '等待同步' : status;
  });
  const searchField = useElement<HTMLInputElement>();
  const searchResults = useElement<HTMLElement>();
  const needle = useComputed(() => query.value.trim().toLowerCase());
  const searchEntries = useComputed(() =>
    visibleNotes.value.map((note) => {
      const text = note.html ? note.body : memoSearchText(note.body);
      const heading = note.title || text.split('\n', 1)[0] || '空白便签';
      return { note, text, heading, lowercase: text.toLowerCase() };
    }),
  );
  const matches = useComputed(() =>
    searchEntries.value.flatMap(({ note, text, heading, lowercase }) => {
      const index = lowercase.indexOf(needle.value);
      if (index < 0 && !heading.toLowerCase().includes(needle.value)) return [];
      const start = Math.max(0, index - 20);
      const snippet =
        heading === text && !start
          ? ''
          : (start ? '…' : '') + text.slice(start, start + 120);
      return [{ note, heading, snippet }];
    }),
  );
  const viewport = useElement<HTMLElement>();
  const menuEl = useElement<HTMLElement>();
  const canvas = useMemoCanvas(view, viewport, visibleNotes);
  const { ids, camera, spaceHeld, rectangle } = canvas;
  const gridStep = useComputed(() => {
    const spacing = 24 * camera.value.scale;
    return spacing * 2 ** Math.ceil(Math.log2(16 / spacing));
  });
  const distantView = useComputed(
    () => view.value !== 'archive' && camera.value.scale < minZoom,
  );
  const deleting = useSignal<string[]>();
  const selectedIds = useComputed(() =>
    visibleNotes.value
      .filter((note) => ids.value.has(note.id))
      .map((note) => note.id),
  );
  const error = useSignal('');
  const [cardRefs] = useState(
    () => new Map<string, React.ComponentRef<typeof MemoCard>>(),
  );
  useChange(
    view.value,
    (page, _, cleanup) => {
      visibleNotes.value = [];
      loaded.value = false;
      const subscription = liveQuery(() => readMemoView(page)).subscribe({
        next(value) {
          visibleNotes.value = value;
          loaded.value = true;
        },
        error() {
          error.value = '便签读取失败';
        },
      });
      cleanup(() => subscription.unsubscribe());
    },
    { immediate: true },
  );
  async function run(action: () => Promise<unknown>) {
    if (!requireAccount()) return false;
    try {
      error.value = '';
      await action();
      return true;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '便签保存失败';
      return false;
    }
  }
  const menu = useSignal<{
    id?: string;
    left: number;
    top: number;
    x: number;
    y: number;
  }>();
  const selected = useComputed(() =>
    visibleNotes.value.find((note) => note.id === menu.value?.id),
  );
  function openMenu(event: React.MouseEvent, note?: Memo) {
    if (!viewport.value || (view.value === 'archive' && !note)) return;
    if (note && !ids.value.has(note.id)) ids.value = new Set([note.id]);
    if (!note) ids.value = new Set();
    const anchor = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const left =
      event.detail === 0 && event.type === 'click'
        ? anchor.left
        : event.clientX;
    const top =
      event.detail === 0 && event.type === 'click'
        ? anchor.bottom
        : event.clientY;
    menu.value = {
      id: note?.id,
      left,
      top,
      ...canvas.world(canvas.local({ clientX: left, clientY: top })),
    };
    void afterLayout(() => {
      if (!menu.value || !menuEl.value) return;
      const panel = menuEl.value.getBoundingClientRect();
      menu.value = {
        ...menu.value,
        left: Math.max(6, Math.min(left, innerWidth - panel.width - 6)),
        top: Math.max(6, Math.min(top, innerHeight - panel.height - 6)),
      };
      menuEl.value.querySelector('button')?.focus({ preventScroll: true });
    });
  }
  function closeOutside(event: PointerEvent) {
    if (!menuEl.value?.contains(event.target as Node)) menu.value = undefined;
  }
  function menuKeys(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      const card = menu.value?.id && cardRefs.get(menu.value.id);
      const origin = card
        ? (card.element!.querySelector('.memo-options') ?? card.element!)
        : viewport.value;
      menu.value = undefined;
      if (origin instanceof HTMLElement) origin.focus({ preventScroll: true });
      return;
    }
    if (
      !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = Array.from(menuEl.value?.querySelectorAll('button') ?? []);
    const from = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[
      (from +
        (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1) +
        buttons.length) %
        buttons.length
    ]?.focus();
  }
  const pendingFocus = useRef('');
  const adding = useSignal(false);
  async function add() {
    const space = viewport.value;
    const point = menu.value;
    if (!space || view.value === 'archive' || adding.value) return;
    menu.value = undefined;
    const width = Math.max(180, Math.min(264, space.clientWidth - 20));
    const edge = canvas.world({ x: space.clientWidth, y: space.clientHeight });
    const origin = canvas.world({ x: 0, y: 0 });
    // A context menu supplies an anchor. The empty-state button centers the first note.
    const left = point?.x ?? (origin.x + edge.x - width) / 2;
    const top = point?.y ?? (origin.y + edge.y - 212) / 2;
    const x = Math.max(origin.x, Math.min(left, edge.x - width));
    const y = Math.max(origin.y, Math.min(top, edge.y - 212));
    const page = view.value;
    ids.value = new Set();
    adding.value = true;
    try {
      await run(async () => {
        pendingFocus.current = await createMemo(x, y, width, page);
        await afterLayout();
        await focusNew();
      });
    } finally {
      adding.value = false;
    }
  }
  async function focusNew() {
    if (!pendingFocus.current) return;
    const note = visibleNotes.value.find(
      (item) => item.id === pendingFocus.current,
    );
    if (!note) return;
    pendingFocus.current = '';
    if (distantView.value || !cardRefs.has(note.id)) {
      canvas.revealNote(note);
      await afterLayout();
    }
    cardRefs.get(note.id)?.focusBody();
  }
  useChange(visibleNotes.value, () => afterLayout(focusNew));
  async function locate(note: Memo) {
    query.value = '';
    ids.value = new Set([note.id]);
    await afterLayout();
    if (view.value === 'archive') {
      cardRefs.get(note.id)?.element!.scrollIntoView({ block: 'nearest' });
    } else {
      canvas.revealNote(note);
    }
    viewport.value?.focus({ preventScroll: true });
  }
  function searchKeys(event: React.KeyboardEvent, index = -1) {
    if (
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const key = event.key;
    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (index >= 0) searchField.value?.focus();
      else if (query.value) query.value = '';
      else viewport.value?.focus({ preventScroll: true });
      return;
    }
    if (!needle.value || !matches.value.length) return;
    if (index === -1 && key === 'Enter') {
      event.preventDefault();
      void locate(matches.value[0]!.note);
      return;
    }
    const count = matches.value.length;
    let next: number;
    if (key === 'ArrowDown') next = (index + 1) % count;
    else if (key === 'ArrowUp') next = index <= 0 ? count - 1 : index - 1;
    else if (index >= 0 && key === 'Home') next = 0;
    else if (index >= 0 && key === 'End') next = count - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    searchResults.value?.getElementsByTagName('button').item(next)?.focus();
  }
  function changeColor(color: Memo['color']) {
    const targets = selectedIds.value;
    menu.value = undefined;
    void run(() =>
      database.memos
        .where('id')
        .anyOf(targets)
        .modify({ color, updatedAt: Date.now() }),
    );
  }
  function archive() {
    const targets = selectedIds.value;
    const toArchive = view.value !== 'archive';
    menu.value = undefined;
    void run(() => archiveMemos(targets, toArchive));
  }
  function askDelete() {
    menu.value = undefined;
    if (selectedIds.value.length && requireAccount())
      deleting.value = [...selectedIds.value];
  }
  async function confirmDelete() {
    const targets = deleting.value;
    if (targets)
      await run(async () => {
        await database.memos.bulkDelete(targets);
        deleting.value = undefined;
      });
  }
  const drag = useSignal<Gesture>();
  const viewportSize = useSignal({ width: 0, height: 0 });
  useChange(viewport.value, (el, _, cleanup) => {
    if (!el) return;
    const measure = () => {
      const old = viewportSize.value;
      const size = { width: el.clientWidth, height: el.clientHeight };
      viewportSize.value = size;
      if (
        view.value === 'archive' ||
        !old.width ||
        !size.width ||
        (size.width >= old.width && size.height >= old.height)
      )
        return;
      const { x, y, scale } = camera.value;
      const inside = (n: Memo, area: typeof size) =>
        (n.x + n.width) * scale + x > 0 &&
        n.x * scale + x < area.width &&
        (n.y + n.height) * scale + y > 0 &&
        n.y * scale + y < area.height;
      const only =
        visibleNotes.value.length === 1 ? visibleNotes.value[0] : undefined;
      if (
        only &&
        inside(only, old) &&
        (only.width * scale > size.width - 16 ||
          only.height * scale > size.height - 16)
      ) {
        canvas.revealNote(only);
        return;
      }
      if (visibleNotes.value.some((n) => inside(n, size))) return;
      const note = visibleNotes.value.find((n) => inside(n, old));
      if (note) canvas.revealNote(note);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    cleanup(() => observer.disconnect());
  });
  useChange(
    [loaded.value, viewportSize.value, visibleNotes.value] as const,
    ([ready]) => {
      if (ready) canvas.frameFirstView();
    },
  );
  const focusedNote = useSignal('');
  const landing = useDragLanding();
  const slots = useRef<{ id: string; rect: DOMRect }[]>([]);
  const scrollY = useRef(0);
  const displayedNotes = useComputed(() => {
    const d = drag.value;
    const notes = visibleNotes.value;
    if (view.value !== 'archive') {
      const { x, y, scale } = camera.value;
      const { width, height } = viewportSize.value;
      const pad = 120;
      return notes.filter(
        (n) =>
          n.id === focusedNote.value ||
          d?.members.has(n.id) ||
          ((n.x + n.width) * scale + x >= -pad &&
            n.x * scale + x <= width + pad &&
            (n.y + n.height) * scale + y >= -pad &&
            n.y * scale + y <= height + pad),
      );
    }
    if (d?.action !== 'sort' || !d.target) return notes;
    const moved = notes.find((n) => n.id === d.id);
    const rest = notes.filter((n) => n.id !== d.id);
    const index = rest.findIndex((n) => n.id === d.target);
    if (!moved || index < 0) return notes;
    rest.splice(index + Number(d.after), 0, moved);
    return rest;
  });
  function cancelDrag() {
    canvas.cancel();
    if (landing.committing) return;
    drag.value = undefined;
    landing.dispose();
  }
  function cancelKey(event: KeyboardEvent) {
    const target = event.target as Element | null;
    if (event.isComposing || event.keyCode === 229) return;
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 'f' &&
      !document.querySelector('dialog[open],.base-dialog-backdrop') &&
      !menu.value
    ) {
      event.preventDefault();
      searchField.value?.focus();
      searchField.value?.select();
      return;
    }
    if (
      pageForm.value ||
      deleting.value ||
      menu.value ||
      document.querySelector('dialog[open],.base-dialog-backdrop') ||
      target?.closest(
        'input,textarea,select,[contenteditable="true"],[role="menu"],.memo-results',
      )
    )
      return;
    if (
      event.code === 'Space' &&
      view.value !== 'archive' &&
      !target?.closest('button')
    ) {
      event.preventDefault();
      spaceHeld.value = true;
    } else if (
      event.key === 'Escape' &&
      (drag.value || canvas.gesture.value || selectedIds.value.length)
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (drag.value || canvas.gesture.value) cancelDrag();
      else ids.value = new Set();
    } else if (
      ['Delete', 'Backspace'].includes(event.key) &&
      selectedIds.value.length
    ) {
      event.preventDefault();
      askDelete();
    }
  }
  function releaseSpace(event: KeyboardEvent) {
    if (event.code === 'Space') spaceHeld.value = false;
  }
  function blurWindow() {
    spaceHeld.value = false;
    cancelDrag();
  }
  function cardPress(event: React.PointerEvent, note: Memo) {
    if (event.button !== 0 || !event.isPrimary) return;
    const el = event.target as Element;
    if (el.matches('.memo-distant-card')) return;
    if (
      (event.shiftKey || event.metaKey || event.ctrlKey) &&
      !el.closest('button, a[href], textarea, [contenteditable=true]') &&
      document.activeElement !== el
    ) {
      const next = new Set(ids.value);
      if (!next.delete(note.id)) next.add(note.id);
      ids.value = next;
      event.preventDefault();
      event.stopPropagation();
      viewport.value?.focus({ preventScroll: true });
      return;
    }
    if (!ids.value.has(note.id)) ids.value = new Set([note.id]);
    if (view.value === 'archive') return;
    if (
      ids.value.size > 1 &&
      !el.closest(
        'button, a[href], .memo-resize, input, textarea, [contenteditable=true]',
      )
    ) {
      event.stopPropagation();
      start(event, note, 'move');
    } else if (!guestMode) void run(() => bringToFront(note.id));
  }
  function wheel(event: React.WheelEvent) {
    if (view.value === 'archive' || drag.value || canvas.gesture.value) return;
    if (
      !event.ctrlKey &&
      (event.target as Element).closest('.memo-text:focus-within')
    )
      return;
    event.preventDefault();
    const pixels =
      event.deltaY *
      (event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? viewport.value!.clientHeight
          : 1);
    canvas.zoom(
      camera.value.scale * Math.exp(-pixels * 0.002),
      canvas.local(event),
    );
  }
  function start(
    event: React.PointerEvent,
    note: Memo,
    action: Gesture['action'],
  ) {
    const space = viewport.value;
    if (
      !space ||
      event.button !== 0 ||
      !event.isPrimary ||
      drag.value ||
      landing.committing ||
      (event.target as Element).closest(
        'input, textarea, button, a[href], [contenteditable=true]',
      ) ||
      !requireAccount()
    )
      return;
    event.preventDefault();
    menu.value = undefined;
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    const { x, y, width, height } = note;
    drag.value = {
      id: note.id,
      pointer: event.pointerId,
      action,
      origin: { x, y, width, height },
      x,
      y,
      width,
      height,
      startX: event.clientX + space.scrollLeft,
      startY: event.clientY + space.scrollTop,
      moved: false,
      members: new Set(action === 'move' ? selectedIds.value : [note.id]),
      target: '',
      after: false,
    };
    if (action === 'sort') {
      scrollY.current = space.scrollTop;
      slots.current = Array.from(
        space.querySelectorAll<HTMLElement>('[data-memo-id]'),
        (el) => ({ id: el.dataset.memoId!, rect: el.getBoundingClientRect() }),
      );
    }
    space.setPointerCapture(event.pointerId);
  }
  function move(event: React.PointerEvent) {
    if (canvas.gesture.value) return canvas.move(event.nativeEvent);
    const d = drag.value,
      space = viewport.value;
    if (!d || !space || event.pointerId !== d.pointer) return;
    const dx = event.clientX + space.scrollLeft - d.startX,
      dy = event.clientY + space.scrollTop - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved && d.action === 'sort') {
      const selector = '[data-memo-id="' + CSS.escape(d.id) + '"]';
      const source = space.querySelector<HTMLElement>(selector);
      if (!source) return cancelDrag();
      landing.capture(
        new MouseEvent('mousedown', {
          clientX: d.startX - space.scrollLeft,
          clientY: d.startY - scrollY.current,
        }),
        source,
        selector,
      );
    }
    d.moved = true;
    if (d.action === 'move') {
      d.x = d.origin.x + Math.round(dx / camera.value.scale);
      d.y = d.origin.y + Math.round(dy / camera.value.scale);
    } else if (d.action === 'resize') {
      d.width = Math.max(
        180,
        Math.round(d.origin.width + dx / camera.value.scale),
      );
      d.height = Math.max(
        140,
        Math.round(d.origin.height + dy / camera.value.scale),
      );
    } else {
      landing.track(event);
      const bounds = space.getBoundingClientRect();
      const x = event.clientX,
        y = event.clientY;
      if (
        x < bounds.left ||
        x > bounds.right ||
        y < bounds.top ||
        y > bounds.bottom
      ) {
        drag.value = { ...d, target: '' };
        return;
      }
      if (y > bounds.bottom - 24) space.scrollTop += 12;
      else if (y < bounds.top + 24) space.scrollTop -= 12;
      const slotY = y + space.scrollTop - scrollY.current;
      const index = slots.current.findIndex(
        ({ rect }, i) =>
          slotY < rect.top ||
          (slotY <= rect.bottom &&
            (x <= rect.right || slots.current[i + 1]?.rect.top !== rect.top)),
      );
      const to = index < 0 ? slots.current.length - 1 : index;
      const from = slots.current.findIndex((slot) => slot.id === d.id);
      d.target = to === from ? '' : (slots.current[to]?.id ?? '');
      d.after = to > from;
    }
    drag.value = { ...d };
  }
  async function end(event: React.PointerEvent) {
    if (canvas.finish(event.nativeEvent)) return;
    const d = drag.value;
    if (!d || event.pointerId !== d.pointer) return;
    move(event);
    if (!d.moved) {
      drag.value = undefined;
      return;
    }
    if (d.action === 'sort') {
      if (!d.target) return cancelDrag();
      await run(() =>
        landing.commit(
          async () => {
            await reorderArchive(d.id, d.target, d.after);
          },
          () => {
            drag.value = undefined;
          },
          async () => {
            visibleNotes.value = await readMemoView('archive');
            await afterLayout();
          },
        ),
      );
    } else {
      drag.value = undefined;
      if (d.action === 'resize')
        await run(() => updateMemo(d.id, { width: d.width, height: d.height }));
      else {
        const page = view.value;
        await run(() =>
          database.memos
            .where('id')
            .anyOf([...d.members])
            .modify((note) => {
              if (
                note.archivedAt === null &&
                (note.pageId || 'wall') === page
              ) {
                note.x += d.x - d.origin.x;
                note.y += d.y - d.origin.y;
                note.updatedAt = Date.now();
              }
            }),
        );
      }
    }
  }
  function noteBox(note: Memo) {
    const d = drag.value;
    const moving = d?.action === 'move' && d.members.has(note.id);
    const box = d?.id === note.id ? d : note;
    return {
      x: note.x + (moving ? d.x - d.origin.x : 0),
      y: note.y + (moving ? d.y - d.origin.y : 0),
      width: box.width,
      height: box.height,
    };
  }
  const layerOrder = useComputed(() =>
    [...visibleNotes.value].sort((a, b) => a.layer - b.layer),
  );
  const mapNotes = useComputed(() =>
    layerOrder.value.map((note) => ({
      id: note.id,
      color: note.color,
      layer: note.layer,
      ...noteBox(note),
    })),
  );
  function cardStyle(note: Memo) {
    if (view.value === 'archive') return;
    const box = noteBox(note);
    return {
      left: box.x + 'px',
      top: box.y + 'px',
      width: box.width + 'px',
      height: box.height + 'px',
      zIndex: note.layer,
    };
  }
  const archiveScroll = useRef(0);
  function changeView(id: string) {
    if (id === view.value || landing.committing) return;
    if (view.value === 'archive')
      archiveScroll.current = viewport.value?.scrollTop ?? 0;
    cancelDrag();
    ids.value = new Set();
    menu.value = undefined;
    pendingFocus.current = '';
    query.value = '';
    focusedNote.value = '';
    view.value = id;
    canvas.restoreCamera();
    afterLayout(() =>
      viewport.value?.scrollTo(0, id === 'archive' ? archiveScroll.current : 0),
    );
  }
  function stepMenu(direction: number) {
    if (
      pageForm.value ||
      menu.value ||
      deleting.value ||
      drag.value ||
      canvas.gesture.value ||
      landing.committing ||
      document.documentElement.classList.contains('mouse-sorting')
    )
      return;
    const order = ['wall', ...pages.value.map((page) => page.id), 'archive'];
    changeView(
      order[
        (order.indexOf(view.value) + direction + order.length) % order.length
      ]!,
    );
  }
  useImperativeHandle(props.ref, () => ({ stepMenu }), []);
  useLayoutEffect(() => {
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('keydown', cancelKey, true);
    window.addEventListener('blur', blurWindow);
    document.addEventListener('keyup', releaseSpace);

    return () => {
      landing.dispose();
      window.removeEventListener('blur', blurWindow);
      document.removeEventListener('keyup', releaseSpace);
      document.removeEventListener('keydown', cancelKey, true);
      document.removeEventListener('pointerdown', closeOutside, true);
    };
  }, []);
  const EmptyIcon = view.value === 'archive' ? Archive : NotesIcon;
  const ListContainer = view.value === 'archive' ? ReorderTransition : 'div';
  return (
    <section aria-label="便签" className="memo-board">
      <DesktopMenu
        label="便签菜单"
        addLabel="新建菜单"
        pinned={views[0]}
        bottomItem={views[1]}
        items={pages.value}
        active={view.value}
        visible
        onSelect={changeView}
        onAdd={() => {
          editPage();
        }}
        onContext={(_, id) => editPage(id)}
        onReorder={sortPages}
      />
      <MenuEditorDialog
        open={pageForm.value}
        title={pageEditing.value ? '编辑菜单' : '新建菜单'}
        adding={!pageEditing.value}
        nameLabel="菜单名称"
        busy={pageBusy.value}
        error={pageError.value}
        name={pageName.value}
        icon={pageIcon.value}
        onNameChange={(next) => {
          pageName.value = next;
        }}
        onIconChange={(next) => {
          pageIcon.value = next;
        }}
        onClose={() => {
          pageForm.value = false;
        }}
        onSubmit={savePage}
      />
      <section className="memo-main">
        <header className="memo-toolbar">
          <div className="memo-heading">
            <div className="workspace-heading-copy">
              <PageIcon
                name={activeMenu.value?.icon || 'Notes'}
                active
                size={24}
              />
              <h2>{activeMenu.value?.name}</h2>
            </div>
            <span className="memo-meta">
              {loaded.value ? (
                <span className="memo-total">
                  {visibleNotes.value.length}
                  {' 张'}
                </span>
              ) : null}
              {syncLabel.value ? (
                <span
                  title={syncState.value.error || '账号同步状态'}
                  className="memo-status"
                >
                  {syncLabel.value}
                </span>
              ) : null}
            </span>
          </div>
          <label className="workspace-search memo-search glass-surface">
            <Search size={18} aria-hidden="true" />
            <input
              ref={searchField.attach}
              value={query.value}
              type="search"
              aria-label="搜索当前页便签"
              placeholder="搜索当前页"
              onChange={(event) => {
                query.value = event.target.value;
              }}
              onKeyDown={(event) => {
                searchKeys(event);
              }}
            />
            {!query.value ? (
              <kbd aria-hidden="true">⌘ / Ctrl F</kbd>
            ) : (
              <button
                type="button"
                aria-label="清空便签搜索"
                className="workspace-icon glass-control glass-interactive"
                onClick={() => {
                  query.value = '';
                  searchField.value?.focus();
                }}
              >
                {' × '}
              </button>
            )}
          </label>
        </header>
        {needle.value ? (
          <section
            ref={searchResults.attach}
            aria-label="便签搜索结果"
            className="memo-results"
          >
            <p role="status">
              {matches.value.length
                ? '找到 ' + matches.value.length + ' 张便签'
                : '没有找到匹配的便签'}
            </p>
            {matches.value.map(({ note, heading, snippet }, index) => (
              <button
                key={note.id}
                data-color={note.color}
                className="glass-surface glass-interactive"
                onKeyDown={(event) => {
                  searchKeys(event, index);
                }}
                onClick={() => {
                  locate(note);
                }}
              >
                <span aria-hidden="true" className="memo-result-dot" />
                <span>
                  {heading}
                  {snippet ? <small>{snippet}</small> : null}
                </span>
                <span aria-hidden="true">↗</span>
              </button>
            ))}
          </section>
        ) : null}
        <div
          ref={viewport.attach}
          role="region"
          aria-label={view.value === 'archive' ? '归档便签' : '便签画布'}
          tabIndex={view.value === 'archive' ? -1 : 0}
          className={clsx('memo-viewport', {
            'is-archive': view.value === 'archive',
            'is-hand':
              view.value !== 'archive' &&
              (spaceHeld.value || canvas.gesture.value?.pan),
          })}
          style={{
            ...{ display: !needle.value ? undefined : 'none' },
            ...{
              '--memo-grid-step': gridStep.value + 'px',
              '--memo-grid-x': (camera.value.x % gridStep.value) + 'px',
              '--memo-grid-y': (camera.value.y % gridStep.value) + 'px',
            },
          }}
          onPointerDownCapture={(event) => {
            !drag.value &&
              !landing.committing &&
              canvas.start(event.nativeEvent);
          }}
          onWheel={wheel}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openMenu(event);
          }}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
        >
          {loaded.value && !visibleNotes.value.length ? (
            <div className="memo-empty">
              <EmptyIcon size={38} aria-hidden="true" />
              <strong>
                {view.value === 'archive'
                  ? '还没有归档便签'
                  : '这面便签墙还是空的'}
              </strong>
              {view.value === 'archive' ? (
                <span>归档后，可以在这里查看和还原。</span>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={adding.value}
                    className="memo-create"
                    onClick={add}
                  >
                    <span aria-hidden="true">＋</span>
                    {' 新建便签 '}
                  </button>
                  <span className="memo-create-hint">
                    也可以右键点击空白处新建
                  </span>
                </>
              )}
            </div>
          ) : null}
          <ListContainer
            className="memo-surface"
            style={
              view.value === 'archive'
                ? undefined
                : {
                    '--memo-camera-scale': camera.value.scale,
                    transform:
                      'translate(' +
                      camera.value.x +
                      'px,' +
                      camera.value.y +
                      'px) scale(' +
                      camera.value.scale +
                      ')',
                  }
            }
          >
            {displayedNotes.value.map((note) => (
              <MemoCard
                key={note.id}
                ref={(el) => {
                  if (el)
                    cardRefs.set(
                      note.id,
                      el as React.ComponentRef<typeof MemoCard>,
                    );
                  else cardRefs.delete(note.id);
                }}
                note={note}
                compact={distantView.value && focusedNote.value !== note.id}
                saveBody={(body) =>
                  run(() =>
                    updateMemo(note.id, {
                      title: '',
                      body,
                      html: undefined,
                    }),
                  )
                }
                className={clsx({
                  'is-selected': ids.value.has(note.id),
                  'sort-source':
                    drag.value?.action === 'sort' &&
                    drag.value.moved &&
                    drag.value.id === note.id,
                })}
                style={cardStyle(note)}
                onFocus={(event) => {
                  event.target !== event.currentTarget &&
                    (focusedNote.value = note.id);
                }}
                onBlur={() => {
                  focusedNote.value = '';
                }}
                onReveal={() => {
                  locate(note);
                }}
                onPointerDownCapture={(event) => {
                  cardPress(event, note);
                }}
                onGesture={(event, action) => start(event, note, action)}
                onMenu={(event) => {
                  openMenu(event, note);
                }}
              />
            ))}
          </ListContainer>
          {rectangle.value ? (
            <div
              aria-hidden="true"
              className="memo-marquee"
              style={{
                left: rectangle.value.x + 'px',
                top: rectangle.value.y + 'px',
                width: rectangle.value.width + 'px',
                height: rectangle.value.height + 'px',
              }}
            />
          ) : null}
        </div>
        {view.value !== 'archive' &&
        !needle.value &&
        visibleNotes.value.length ? (
          <MemoOverview
            key={view.value}
            viewport={viewport.value}
            notes={mapNotes.value}
            camera={camera.value}
            minimumScale={canvas.minimumScale.value}
            selected={ids.value}
            onZoom={(event) => {
              canvas.zoom(event);
            }}
            onNavigate={canvas.centerOn}
            onFit={canvas.fitNotes}
          />
        ) : null}
      </section>
      {menu.value ? (
        <div
          ref={menuEl.attach}
          role="menu"
          aria-label="便签操作"
          className="memo-menu"
          style={{ left: menu.value.left + 'px', top: menu.value.top + 'px' }}
          onKeyDown={menuKeys}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {selected.value ? (
            <>
              {selectedIds.value.length === 1 ? (
                <div className="memo-dates">
                  <span>
                    {'创建 '}
                    {dates.format(selected.value.createdAt)}
                  </span>
                  <span>
                    {'修改 '}
                    {dates.format(selected.value.updatedAt)}
                  </span>
                  {selected.value.archivedAt !== null ? (
                    <span>
                      {'归档 '}
                      {dates.format(selected.value.archivedAt)}
                    </span>
                  ) : null}
                </div>
              ) : null}
              <div className="memo-palette">
                {Object.entries(memoColors).map(([color, name]) => (
                  <button
                    key={color}
                    data-color={color}
                    role="menuitemradio"
                    aria-checked={selected.value?.color === color}
                    aria-label={name}
                    title={name}
                    onClick={() => {
                      changeColor(color as keyof typeof memoColors);
                    }}
                  />
                ))}
              </div>
              <button
                role="menuitem"
                onClick={() => {
                  archive();
                }}
              >
                {selected.value.archivedAt !== null ? '移回便签墙' : '归档'}
              </button>
              <button
                role="menuitem"
                className="memo-danger"
                onClick={() => {
                  askDelete();
                }}
              >
                {' 删除 '}
              </button>
            </>
          ) : !menu.value.id ? (
            <button role="menuitem" onClick={add}>
              {' ＋ 新建便签 '}
            </button>
          ) : null}
        </div>
      ) : null}
      {error.value ? (
        <p role="alert" className="memo-error">
          {error.value}{' '}
          <button
            aria-label="关闭提示"
            onClick={() => {
              error.value = '';
            }}
          >
            ×
          </button>
        </p>
      ) : null}
      {deleting.value && (
        <ConfirmDialog
          title="删除便签？"
          confirmLabel="删除"
          error={error.value}
          onCancel={() => {
            deleting.value = undefined;
          }}
          onConfirm={confirmDelete}
        >
          将删除 {deleting.value.length} 张便签。
        </ConfirmDialog>
      )}
    </section>
  );
}

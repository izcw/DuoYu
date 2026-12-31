import {
  useState,
  useLayoutEffect,
  useRef,
  useImperativeHandle,
  Fragment,
} from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement } from '@/shared/react';
import { clsx } from 'clsx';
import { requireAccount, accountEdit } from '../auth/edit-access';
import { guestMode } from '../../shared/storage/account';
import { useMouseSort } from '../../shared/useMouseSort';
import PageIcon from '../../shared/components/base/PageIcon';
import {
  collectionColors,
  collectionColor,
} from '../../shared/collection-colors';
import Search from '@icon-park/react/es/icons/Search';
import { accountStorage } from '../../shared/storage/account';
import { browser } from 'wxt/browser';
import {
  createCollection,
  updateSavedTab,
  moveSavedTab,
  renameCollection,
  setCollectionColor,
  reorderCollection,
} from './collections';
import { useWorkspace } from './useWorkspace';
import { useWorkspaceSelection } from './useWorkspaceSelection';
import { useDragLanding } from '../../shared/drag-landing';
import { createSavedCardDrag } from './saved-card-drag';
import { createOpenTabDrag } from './open-tab-drag';
import ReorderTransition from '../../shared/components/base/ReorderTransition';
import WorkspaceCardMain from './WorkspaceCardMain';
import { useWorkspaceLayoutMotion } from './useWorkspaceLayoutMotion';
import WorkspaceFavicon from './WorkspaceFavicon';
import MenuEditorDialog from '../../shared/components/base/MenuEditorDialog';
import DesktopMenu from '../../shared/components/base/DesktopMenu';
import ConfirmDialog from '../../shared/components/base/ConfirmDialog';
import EditorDialog from '../../shared/components/base/EditorDialog';
import type { SavedTab, TabCollection } from '../../shared/storage/database';
import '../../shared/board-search.css';
import './workspace.css';
import '../../shared/side-menu.css';
import { saveSpace, deleteSpace, orderSpaces } from './spaces';
type Drag =
  | { kind: 'tab'; id: number; index: number }
  | { kind: 'saved'; group: string; id: string }
  | { kind: 'collection'; id: string; spaceId: string };
type GroupAnchor = { id?: number; tabId?: number; center: number };
export type WorkspaceBoardHandle = {
  stepSpace: (direction: number) => void;
  focusSearch: () => void;
};

type Props = {
  onClose?: () => void;
  ref?: React.Ref<WorkspaceBoardHandle>;
  toolbarActions?: React.ReactNode;
};
export default function WorkspaceBoard(props: Props) {
  useSignals();
  const pressSort = useMouseSort();
  const {
    spaces,
    syncAfterDrop,
    syncCollections,
    isMarkedSpace,
    activeSpace,
    currentSpace,
    collections,
    visibleCollections,
    openTabUrls,
    visibleTabs,
    windowOptions,
    tabGroups,
    loading,
    tabsLoading,
    needsTabPermission,
    tabTitle,
    query,
    selectedWindow,
    destination,
    notice,
    showNotice,
    dismissNotice,
    error,
    busy,
    undo,
    run,
    saveAndCloseTab,
    activate,
    toggleBrowserGroup,
    saveBrowserGroup,
    openSavedCard,
    openCollection,
    removeGroup,
    removeTab,
    undoDelete,
  } = useWorkspace();
  const {
    browserSelection,
    selectedOpenTabs,
    selectedBrowserTabs,
    actOnBrowserSelection,
    closeOpenTab,
    savedSelection,
    selectedEntries,
    allSelectedMarked,
    toggleSelectedMarks,
    isSelected,
    toggleSelected,
    copiedTimers,
    copyLinks,
  } = useWorkspaceSelection({
    visibleTabs,
    visibleCollections,
    selectedWindow,
    activeSpace,
    showNotice,
    error,
    run,
  });
  const menu = useSignal('');
  useChange(activeSpace.value, () => {
    menu.value = '';
  });
  const editTabOpen = useSignal(false);
  const editTabTarget = useSignal<{ group: string; id: string }>();
  const tabName = useSignal('');
  const tabUrl = useSignal('');
  const editTabError = useSignal('');
  function editTab(group: string, tab: SavedTab) {
    menu.value = '';
    editTabTarget.value = { group, id: tab.id };
    tabName.value = tab.title;
    tabUrl.value = tab.url;
    editTabError.value = '';
    editTabOpen.value = true;
  }
  function submitTab() {
    void run(async () => {
      if (!editTabTarget.value) return;
      try {
        await updateSavedTab(
          editTabTarget.value.group,
          editTabTarget.value.id,
          {
            title: tabName.value,
            url: tabUrl.value,
          },
        );
        editTabOpen.value = false;
        showNotice('标签页已修改');
      } catch (e) {
        editTabError.value = e instanceof Error ? e.message : '修改失败';
      }
    });
  }
  const searchInput = useElement<HTMLInputElement>();
  const viewKey = 'duoyu-workspace-view';
  const viewMode = useSignal<'grid' | 'list'>(
    accountStorage.getItem(viewKey) === 'list' ? 'list' : 'grid',
  );
  useChange(viewMode.value, (mode) => {
    if (!guestMode) accountStorage.setItem(viewKey, mode);
  });
  const sortingSpaces = useSignal(false);
  function switchSpace(id: string) {
    activeSpace.value = id;
    spaceForm.value = false;
    deletingSpace.value = undefined;
    closeSpaceMenu();
  }
  function stepSpace(direction: number) {
    if (
      busy.value ||
      loading.value ||
      sortingSpaces.value ||
      drag.value ||
      landing.committing ||
      menu.value ||
      spaceMenu.value
    )
      return;
    const ids = ['marked', ...spaces.value.map((space) => space.id)];
    const current = ids.indexOf(activeSpace.value);
    switchSpace(ids[(current + direction + ids.length) % ids.length]!);
  }
  function focusSearch() {
    searchInput.value?.focus();
    searchInput.value?.select();
  }
  useImperativeHandle(props.ref, () => ({ stepSpace, focusSearch }), []);
  async function reorderSpaces(ids: string[]) {
    sortingSpaces.value = true;
    try {
      await run(() => orderSpaces(ids));
    } finally {
      sortingSpaces.value = false;
    }
  }
  function workspaceKey(event: React.KeyboardEvent) {
    if (event.key.toLowerCase() === 'f' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      focusSearch();
    } else if (
      event.key === 'Escape' &&
      (menu.value || spaceMenu.value || query.value)
    ) {
      event.stopPropagation();
      if (spaceMenu.value) closeSpaceMenu();
      else if (menu.value) menu.value = '';
      else {
        query.value = '';
        searchInput.value?.focus();
      }
    }
  }
  const spaceMenu = useSignal<{ id: string; x: number; y: number }>();
  const spaceMenuPanel = useElement<HTMLElement>();
  function closeSpaceMenu() {
    spaceMenu.value = undefined;
  }
  function outsideSpaceMenu(event: PointerEvent) {
    if (!spaceMenuPanel.value?.contains(event.target as Node)) closeSpaceMenu();
  }
  async function showSpaceMenu(event: React.MouseEvent, id: string) {
    if (busy.value) return;
    spaceMenu.value = {
      id,
      x: Math.max(8, Math.min(event.clientX, innerWidth - 188)),
      y: Math.max(8, Math.min(event.clientY, innerHeight - 112)),
    };
    await afterLayout();
    spaceMenuPanel.value?.focus();
  }
  async function manageSpace(action: 'rename' | 'delete') {
    if (!requireAccount()) {
      closeSpaceMenu();
      return;
    }
    if (!spaceMenu.value) return;
    const target = spaceMenu.value.id;
    activeSpace.value = target;
    closeSpaceMenu();
    await afterLayout();
    if (activeSpace.value !== target) return;
    if (action === 'rename') void editSpace();
    else deletingSpace.value = target;
  }
  useLayoutEffect(() => {
    document.addEventListener('pointerdown', outsideSpaceMenu, true);
    window.addEventListener('resize', closeSpaceMenu);
    window.addEventListener('blur', closeSpaceMenu);

    return () => {
      document.removeEventListener('pointerdown', outsideSpaceMenu, true);
      window.removeEventListener('resize', closeSpaceMenu);
      window.removeEventListener('blur', closeSpaceMenu);
    };
  }, []);
  const spaceForm = useSignal(false);
  const spaceEditing = useSignal<string>();
  const spaceName = useSignal('');
  const deletingSpace = useSignal<string>();
  const spaceIcon = useSignal('Bookmark');
  async function addSpace() {
    spaceEditing.value = undefined;
    spaceIcon.value = 'Bookmark';
    let n = 1;
    while (spaces.value.some((s) => s.name === '新空间' + n)) n++;
    spaceName.value = '新空间' + n;
    spaceForm.value = true;
    await afterLayout();
  }
  async function editSpace() {
    spaceEditing.value = activeSpace.value;
    spaceIcon.value = currentSpace.value?.icon || 'Bookmark';
    spaceName.value = currentSpace.value?.name || '';
    spaceForm.value = true;
    deletingSpace.value = undefined;
    await afterLayout();
  }
  function submitSpace() {
    void run(async () => {
      activeSpace.value = await saveSpace(
        spaceName.value,
        spaceEditing.value,
        spaceIcon.value,
      );
      spaceForm.value = false;
    });
  }
  const editing = useSignal('');
  const editName = useSignal('');
  const editInput = useElement<HTMLInputElement>();
  const deleting = useSignal('');
  const collapsed = useSignal(new Set<string>());
  const allCollapsed = useComputed(() =>
    collections.value.every((group) => collapsed.value.has(group.id)),
  );
  const collapseAction = useComputed(() =>
    allCollapsed.value ? '展开全部' : '收起全部',
  );
  function toggleAllCollections() {
    collapsed.value = allCollapsed.value
      ? new Set()
      : new Set(collections.value.map((group) => group.id));
  }
  const landing = useDragLanding();
  const [savedCardDrag] = useState(() => createSavedCardDrag());
  const [openTabDrag] = useState(() => createOpenTabDrag());
  useChange(
    [visibleCollections.value, viewMode.value] as const,
    savedCardDrag.invalidate,
  );
  useChange(tabGroups.value, openTabDrag.reconcile);
  useLayoutEffect(
    () => () => {
      clearTimeout(dragVisualTimer.current);
      savedCardDrag.stop();
      openTabDrag.clear();
      landing.dispose();
    },
    [],
  );
  function commitDrop(action: () => Promise<void>) {
    clearCollectionFold();
    foldedDragKey.value = undefined;
    void landing
      .commit(
        () => run(action),
        () => endDrag(true),
        syncAfterDrop,
      )
      .catch((e) => {
        showNotice(e instanceof Error ? e.message : '拖拽失败', 'alert');
      });
  }
  const drag = useSignal<Drag>();
  const dragVisualActive = useSignal(false);
  const dragVisualTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function hideDragSource() {
    clearTimeout(dragVisualTimer.current);
    // Let the browser capture its native drag image before collapsing the source.
    dragVisualTimer.current = setTimeout(() => {
      dragVisualActive.value = true;
    }, 0);
  }
  type BrowserSection = (typeof tabGroups.value)[number];
  const draggedGroup = useSignal<BrowserSection>();
  const foldedDragKey = useSignal<string>();
  const groupDrop = useSignal<{
    id?: number;
    tabId?: number;
    end?: boolean;
    after: boolean;
  }>();
  const groupAnchors = useRef<GroupAnchor[]>([]);
  const groupScroll = useRef(0);
  const previewBrowserGroups = useComputed(() => {
    const groups = tabGroups.value,
      target = groupDrop.value;
    const source = groups.find((g) => g.key === draggedGroup.value?.key);
    if (!source || !target) return groups;
    const rest = groups.filter((g) => g !== source);
    if (target.end) return [...rest, source];
    const index = rest.findIndex((g) =>
      target.tabId === undefined
        ? g.id === target.id
        : g.tabs.some((t) => t.id === target.tabId),
    );
    if (index < 0) return groups;
    const g = rest[index]!;
    if (target.tabId === undefined)
      rest.splice(index + Number(target.after), 0, source);
    else {
      const cut =
        g.tabs.findIndex((t) => t.id === target.tabId) + Number(target.after);
      const sections = [g.tabs.slice(0, cut), g.tabs.slice(cut)].map((tabs) =>
        tabs.length ? [{ ...g, key: 'ungrouped-' + tabs[0]!.id, tabs }] : [],
      );
      rest.splice(index, 1, ...sections[0]!, source, ...sections[1]!);
    }
    return rest;
  });
  function startGroupDrag(event: React.DragEvent, group: BrowserSection) {
    if (!requireAccount()) {
      event.preventDefault();
      return;
    }
    if (landing.committing || busy.value || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    const source = (event.currentTarget as HTMLElement).closest<HTMLElement>(
      '.workspace-browser-group',
    );
    const panel = source?.closest<HTMLElement>('.workspace-open-tabs');
    const heading = source?.querySelector<HTMLElement>(
      '.workspace-window-label',
    );
    if (!source || !heading || !panel) {
      event.preventDefault();
      return;
    }
    foldedDragKey.value = group.key;
    // Measure drop targets in their folded layout before React's next render.
    source.dataset.dragFolded = '';
    landing.capture(
      event,
      heading,
      `[data-section-key="${group.key}"] > .workspace-window-label`,
    );
    groupScroll.current = panel.scrollTop;
    const win = group.tabs[0]?.windowId;
    groupAnchors.current = [];
    for (const section of panel.querySelectorAll<HTMLElement>(
      '[data-group-id]',
    )) {
      const gid = Number(section.dataset.groupId);
      if (section === source) continue;
      for (const row of gid === -1
        ? section.querySelectorAll<HTMLElement>('[data-browser-tab-id]')
        : [section]) {
        const tabId = Number(row.dataset.browserTabId);
        const tab = visibleTabs.value.find((t) =>
          gid === -1 ? t.id === tabId : t.groupId === gid,
        );
        if (!tab || tab.windowId !== win || tab.pinned) continue;
        const r = row.getBoundingClientRect();
        groupAnchors.current.push({
          ...(gid === -1 ? { tabId } : { id: gid }),
          center: r.top + r.height / 2,
        });
      }
    }
    draggedGroup.value = group;
    hideDragSource();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-duoyu-group', group.key);
  }
  function trackGroup(event: React.DragEvent) {
    if (draggedGroup.value === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const panel = event.currentTarget as HTMLElement;
    const y = event.clientY + panel.scrollTop - groupScroll.current;
    const before = groupAnchors.current.find((a) => y < a.center);
    const last = groupAnchors.current.at(-1);
    const anchor = before ?? last;
    if (
      anchor &&
      groupDrop.value &&
      !groupDrop.value.end &&
      groupDrop.value.id === anchor.id &&
      groupDrop.value.tabId === anchor.tabId &&
      groupDrop.value.after === !before
    )
      return;
    groupDrop.value = before
      ? { ...before, after: false }
      : last
        ? { ...last, after: true }
        : undefined;
  }
  function finishGroup(event: React.DragEvent) {
    if (draggedGroup.value === undefined) return;
    trackGroup(event);
    dropGroup();
  }
  function dropGroup() {
    const source = draggedGroup.value,
      target = groupDrop.value;
    if (source === undefined || !target) {
      endDrag();
      return;
    }
    commitDrop(async () => {
      const windowId = source.tabs[0]?.windowId;
      if (windowId === undefined) return;
      const tabs = (await browser.tabs.query({ windowId })).sort(
        (a, b) => a.index - b.index,
      );
      const sourceIds = new Set(source.tabs.map((tab) => tab.id));
      const members = tabs.filter(
        (tab) =>
          tab.groupId === source.id &&
          (source.id !== -1 || (sourceIds.has(tab.id) && !tab.pinned)),
      );
      const remaining = tabs.filter((tab) => !members.includes(tab));
      const targetTabs = remaining.filter((tab) =>
        target.tabId !== undefined
          ? tab.id === target.tabId
          : tab.groupId === target.id,
      );
      const edge = target.after ? targetTabs.at(-1) : targetTabs[0];
      if (!target.end && !edge) return;
      const index = Math.max(
        remaining.filter((tab) => tab.pinned).length,
        target.end
          ? remaining.length
          : remaining.indexOf(edge!) + (target.after ? 1 : 0),
      );
      if (source.id !== -1) {
        await browser.tabGroups.move(source.id, { index });
      } else if (edge?.id !== undefined) {
        // Insert each tab against the live edge; moving a tab can shift its index.
        for (const member of target.after ? members.reverse() : members) {
          if (member.id === undefined) continue;
          const [tab, anchor] = await Promise.all([
            browser.tabs.get(member.id),
            browser.tabs.get(edge.id),
          ]);
          if (
            tab.windowId !== windowId ||
            anchor.windowId !== windowId ||
            tab.groupId !== -1 ||
            tab.pinned
          )
            continue;
          await browser.tabs.move(member.id, {
            index:
              anchor.index -
              Number(tab.index < anchor.index) +
              Number(target.after),
          });
        }
      }
    });
  }
  const insertion = useSignal<{ group: string; before?: string }>();
  const collectionSlots = useRef<{ id: string; center: number }[]>([]);
  const initialScroll = useRef(0);
  const foldedCollection = useRef<HTMLElement | undefined>(undefined);
  function clearCollectionFold() {
    foldedCollection.current?.removeAttribute('data-drag-folded');
    foldedCollection.current = undefined;
  }
  const previewGroups = useComputed(() => {
    const groups = [...visibleCollections.value];
    const d = drag.value;
    if (d?.kind !== 'collection' || !insertion.value) return groups;
    const rest = groups.filter((g) => g.id !== d.id);
    const item = groups.find((g) => g.id === d.id);
    if (item) {
      const i = rest.findIndex((g) => g.id === insertion.value?.before);
      rest.splice(i < 0 ? rest.length : i, 0, item);
    }
    return rest;
  });
  const pendingMove = useSignal<{
    source: string;
    target: string;
    tab: SavedTab;
    before?: string;
  }>();
  function previewTabs(group: TabCollection): SavedTab[] {
    const move = pendingMove.value;
    if (move && (group.id === move.source || group.id === move.target)) {
      const tabs = group.tabs.filter((tab) => tab.id !== move.tab.id);
      if (group.id === move.target) {
        const index = tabs.findIndex((tab) => tab.id === move.before);
        tabs.splice(index < 0 ? tabs.length : index, 0, move.tab);
      }
      return tabs;
    }
    return group.tabs;
  }
  function sortOpenTab(event: React.DragEvent, group: BrowserSection) {
    const source = drag.value;
    if (source?.kind !== 'tab' || !(event.target instanceof Element)) return;
    if (
      group.collapsed ||
      (group.id !== -1 && event.target.closest('.workspace-window-label'))
    ) {
      openTabDrag.clear();
      if (group.id !== -1) return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const target = group.collapsed
      ? { id: group.tabs.at(-1)?.id, after: true }
      : openTabDrag.hover(
          event.currentTarget as HTMLElement,
          event.clientY,
          source.id,
          source.index < group.tabs[0]!.index,
        );
    if (event.type === 'drop') {
      if (target?.id !== undefined && target.id !== source.id)
        dropOnTab(source.id, target.id, target.after);
      else endDrag();
    }
  }
  function startDrag(event: React.DragEvent, value: Drag) {
    if (!requireAccount()) {
      event.preventDefault();
      return;
    }
    if (
      landing.committing ||
      isMarkedSpace.value ||
      !event.dataTransfer ||
      busy.value
    ) {
      event.preventDefault();
      return;
    }
    const attr =
      value.kind === 'saved'
        ? 'data-saved-id'
        : value.kind === 'collection'
          ? 'data-collection-id'
          : 'data-browser-tab-id';
    const selector = `[${attr}="${value.id}"]`;
    const source = (event.currentTarget as HTMLElement).closest<HTMLElement>(
      selector,
    );
    if (value.kind === 'collection' && source) {
      foldedCollection.current = source;
      source.dataset.dragFolded = '';
      const heading = source.querySelector<HTMLElement>(
        '.workspace-collection-heading',
      )!;
      landing.capture(
        event,
        heading,
        selector + ' > .workspace-collection-heading',
      );
      initialScroll.current =
        source.closest('.workspace-collections')?.scrollTop || 0;
      collectionSlots.current = Array.from(
        source.parentElement!.querySelectorAll<HTMLElement>(
          '[data-collection-id]',
        ),
        (el) => {
          const r = el.getBoundingClientRect();
          return { id: el.dataset.collectionId!, center: r.top + r.height / 2 };
        },
      );
    } else if (source) {
      landing.capture(event, source, selector);
      if (value.kind === 'saved') savedCardDrag.start(source);
    }
    drag.value = value;
    if (value.kind === 'collection') hideDragSource();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(
      'application/x-duoyu-tab',
      JSON.stringify(value),
    );
  }
  function endDrag(force = false) {
    clearCollectionFold();
    foldedDragKey.value = undefined;
    if (landing.committing && force !== true) return;
    if (!landing.committing) landing.dispose();
    clearTimeout(dragVisualTimer.current);
    dragVisualActive.value = false;
    draggedGroup.value = undefined;
    groupDrop.value = undefined;
    drag.value = undefined;
    insertion.value = undefined;
    openTabDrag.clear();
    savedCardDrag.stop();
  }
  function over(event: React.DragEvent) {
    if (isMarkedSpace.value || !drag.value) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const el = event.currentTarget as HTMLElement;
    if (drag.value.kind === 'collection') {
      const y =
        event.clientY +
        (el.closest('.workspace-collections')?.scrollTop || 0) -
        initialScroll.current;
      const before = collectionSlots.current.find(
        (s) => s.id !== drag.value?.id && y < s.center,
      )?.id;
      if (!insertion.value || insertion.value.before !== before)
        insertion.value = { group: '', before };
      return;
    }
    if (drag.value.kind === 'saved') {
      const group = el.closest<HTMLElement>('[data-collection-id]');
      if (group) savedCardDrag.hover(group, event, viewMode.value === 'list');
    }
  }
  function handleCollectionListEnd(event: React.DragEvent) {
    if (drag.value?.kind !== 'saved' || !(event.target instanceof Element))
      return;
    if (event.target.closest('[data-collection-id]')) return;
    const last = collectionList.value?.querySelector<HTMLElement>(
      '.workspace-collection:last-child',
    );
    const group = last?.dataset.collectionId;
    if (!group || !last || event.clientY < last.getBoundingClientRect().bottom)
      return;
    event.preventDefault();
    savedCardDrag.hover(last, event, viewMode.value === 'list', true);
    if (event.type === 'drop') drop(group);
  }
  function drop(group: string, before?: string, event?: React.DragEvent) {
    const value = drag.value;
    if (!value) {
      endDrag();
      return;
    }
    if (event && value.kind === 'saved') over(event);
    const slot =
      value.kind === 'saved' ? savedCardDrag.position : insertion.value;
    const target = slot?.group ?? group;
    if (value.kind === 'saved') {
      const tab = collections.value
        .find((entry) => entry.id === value.group)
        ?.tabs.find((entry) => entry.id === value.id);
      if (tab && !busy.value) {
        const position = slot ? slot.before : before;
        pendingMove.value = {
          source: value.group,
          target,
          tab,
          before: position,
        };
        endDrag();
        void run(async () => {
          try {
            await moveSavedTab(value.group, tab.id, target, position);
            await syncCollections();
          } finally {
            pendingMove.value = undefined;
          }
        });
      } else endDrag();
      return;
    }
    commitDrop(async () => {
      if (value.kind === 'tab') {
        const tab = await browser.tabs.get(value.id);
        await saveAndCloseTab(tab, activeSpace.value, group, before);
        landing.setTarget(
          `[data-collection-id="${group}"] .workspace-saved-tab:has(.workspace-link[title="${CSS.escape(tab.pendingUrl || tab.url || '')}"])`,
        );
      } else if (slot)
        await reorderCollection(value.id, slot.before, value.spaceId);
    });
  }
  function dropIntoSpace(event: React.DragEvent) {
    const source = draggedGroup.value;
    const single = drag.value;
    if (!source && single?.kind !== 'tab') return;
    if (!(event.target instanceof Element)) return;
    if (
      single?.kind === 'tab' &&
      !event.target.closest('.workspace-browser-group')
    )
      openTabDrag.clear();
    const spaceRow = event.target.closest<HTMLElement>(
      '.desktop-menu [data-menu-row]',
    );
    const library = event.target.closest('.workspace-library');
    if (!spaceRow && (!library || isMarkedSpace.value)) return;
    // A single tab on a collection uses that collection's insertion handler.
    if (!source && library && event.target.closest('[data-collection-id]'))
      return;
    const space = spaceRow?.dataset.menuRow ?? activeSpace.value;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (event.type !== 'drop') return;
    commitDrop(async () => {
      if (source) {
        const collectionId = await saveBrowserGroup(
          source.id,
          source.tabs,
          space,
        );
        if (collectionId)
          landing.setTarget(`[data-collection-id="${collectionId}"]`);
      } else if (single?.kind === 'tab') {
        const tab = await browser.tabs.get(single.id);
        const collectionId = await saveAndCloseTab(tab, space);
        landing.setTarget(`[data-collection-id="${collectionId}"]`);
        switchSpace(space);
      }
    });
  }
  function handleTabListEnd(event: React.DragEvent) {
    const source = drag.value;
    if (source?.kind !== 'tab' || !(event.target instanceof Element)) return;
    if (
      !event.target.matches(
        '.workspace-tabs, .workspace-open-tabs, .workspace-browser-group-order',
      )
    )
      return;
    const panel = event.currentTarget as HTMLElement;
    const last = panel.querySelector('.workspace-browser-group:last-child');
    if (!last || event.clientY < last.getBoundingClientRect().bottom) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (event.type !== 'drop') return;
    const windowId = selectedWindow.value;
    commitDrop(async () => {
      const tab = await browser.tabs.get(source.id);
      if (tab.windowId !== windowId || tab.pinned) return;
      if ((tab.groupId ?? -1) !== -1) await browser.tabs.ungroup(source.id);
      await browser.tabs.move(source.id, { index: -1 });
    });
  }
  function dropOutsideGroup(groupId: number, after: boolean) {
    const source = drag.value;
    if (source?.kind !== 'tab') return;
    commitDrop(async () => {
      const group = await browser.tabGroups.get(groupId);
      const tab = await browser.tabs.get(source.id);
      if (tab.windowId !== group.windowId || tab.pinned) return;
      if ((tab.groupId ?? -1) !== -1) await browser.tabs.ungroup(source.id);
      const tabs = (await browser.tabs.query({ windowId: group.windowId }))
        .filter((item) => item.id !== source.id)
        .sort((a, b) => a.index - b.index);
      const members = tabs.filter((item) => item.groupId === groupId);
      const edge = after ? members.at(-1) : members[0];
      if (edge)
        await browser.tabs.move(source.id, {
          index: tabs.indexOf(edge) + Number(after),
        });
    });
  }
  function dropOnTab(sourceId: number, targetId: number, after: boolean) {
    commitDrop(async () => {
      const [source, target] = await Promise.all([
        browser.tabs.get(sourceId),
        browser.tabs.get(targetId),
      ]);
      if (source.groupId !== target.groupId) {
        if ((target.groupId ?? -1) === -1) await browser.tabs.ungroup(sourceId);
        else
          await browser.tabs.group({
            groupId: target.groupId,
            tabIds: [sourceId],
          });
      }
      const remaining = (
        await browser.tabs.query({ windowId: target.windowId })
      )
        .filter((item) => item.id !== sourceId)
        .sort((a, b) => a.index - b.index);
      const anchor = remaining.findIndex((item) => item.id === targetId);
      if (anchor < 0) return;
      await browser.tabs.move(sourceId, {
        ...(source.windowId !== target.windowId
          ? { windowId: target.windowId }
          : {}),
        index: anchor + Number(after),
      });
    });
  }
  const collectionList = useElement<HTMLElement>();
  const layoutMotion = useWorkspaceLayoutMotion(collectionList);
  useChange(
    [activeSpace.value, query.value, dragVisualActive.value] as const,
    layoutMotion.stop,
  );
  function switchView(mode: 'grid' | 'list') {
    if (viewMode.value === mode) return;
    void layoutMotion.changeLayout(() => {
      viewMode.value = mode;
    });
  }
  const createdCollection = useSignal('');
  const creationSpace = useComputed(() => activeSpace.value || 'default');
  useChange(creationSpace.value, () => {
    createdCollection.value = '';
  });
  useChange(
    [createdCollection.value, collections.value] as const,
    ([id, groups]) => {
      if (!id || !groups.some((group) => group.id === id)) return;
      createdCollection.value = '';
      destination.value = id;
      query.value = '';
      collectionList.value?.scrollTo({ top: 0 });
    },
  );
  function showCreate() {
    if (isMarkedSpace.value) return;
    void run(async () => {
      const space = creationSpace.value;
      const id = await createCollection('', [], space);
      if (creationSpace.value === space) createdCollection.value = id;
    });
  }
  async function edit(group: TabCollection) {
    editing.value = group.id;
    editName.value = group.name;
    await afterLayout();
    editInput.value?.focus();
    editInput.value?.select();
  }
  async function rename(id: string) {
    if (editing.value !== id) return;
    const name = editName.value.trim();
    editing.value = '';
    if (
      !name ||
      collections.value.find((group) => group.id === id)?.name === name
    )
      return;
    try {
      await renameCollection(id, name);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : '集合名称保存失败', 'alert');
    }
  }
  function collapse(id: string) {
    const next = new Set(collapsed.value);
    if (!next.delete(id)) next.add(id);
    collapsed.value = next;
  }
  return (
    <section
      aria-label="标签页管理"
      className={clsx('workspace-board', {
        'is-list-view': viewMode.value === 'list',
        'is-sorting-collections':
          drag.value?.kind === 'saved' || drag.value?.kind === 'collection',
      })}
      onMouseDown={(event) => {
        !guestMode && pressSort(event);
      }}
      onClick={(event) => {
        event.stopPropagation();
        menu.value = '';
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onContextMenu={(event) => {
        event.stopPropagation();
      }}
      onDragOverCapture={dropIntoSpace}
      onDropCapture={(event) => {
        landing.track(event);
        dropIntoSpace(event);
      }}
      onDragEnd={() => {
        endDrag();
      }}
      onKeyDown={(event) => {
        workspaceKey(event);
        if (event.key === 'Escape') {
          endDrag();
        }
      }}
    >
      <DesktopMenu
        label="我的空间"
        addLabel="新建空间"
        pinned={{ id: 'marked', name: '标记', icon: 'Star' }}
        items={spaces.value}
        active={activeSpace.value}
        visible
        disabled={busy.value || loading.value || !!sortingSpaces.value}
        onSelect={switchSpace}
        onAdd={addSpace}
        onContext={showSpaceMenu}
        onReorder={reorderSpaces}
      />
      <MenuEditorDialog
        open={spaceForm.value}
        space
        title={spaceEditing.value ? '编辑空间' : '添加空间'}
        adding={!spaceEditing.value}
        name={spaceName.value}
        icon={spaceIcon.value}
        busy={busy.value}
        error={error.value}
        onNameChange={(next) => {
          spaceName.value = next;
        }}
        onIconChange={(next) => {
          spaceIcon.value = next;
        }}
        onClose={() => {
          spaceForm.value = false;
        }}
        onSubmit={submitSpace}
      />
      {spaceMenu.value ? (
        <div
          ref={spaceMenuPanel.attach}
          role="menu"
          aria-label="空间操作"
          tabIndex={-1}
          className="workspace-space-menu side-menu-context glass-surface"
          style={{
            left: spaceMenu.value.x + 'px',
            top: spaceMenu.value.y + 'px',
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              closeSpaceMenu();
            }
          }}
        >
          <button
            role="menuitem"
            className="workspace-button glass-control glass-interactive"
            onClick={() => {
              manageSpace('rename');
            }}
          >
            {' 重命名空间 '}
          </button>
          <button
            role="menuitem"
            disabled={spaceMenu.value.id === 'default' || busy.value}
            className="workspace-button glass-control glass-interactive"
            onClick={() => {
              manageSpace('delete');
            }}
          >
            {' 删除空间 '}
          </button>
        </div>
      ) : null}
      {deletingSpace.value && (
        <ConfirmDialog
          title="删除空间"
          confirmLabel="确认删除空间"
          busy={busy.value}
          error={error.value}
          onCancel={() => {
            deletingSpace.value = undefined;
          }}
          onConfirm={() =>
            run(async () => {
              const id = deletingSpace.peek();
              if (id) await deleteSpace(id);
              deletingSpace.value = undefined;
            })
          }
        >
          删除此空间？集合会移回默认空间，保留其中的标签页。
        </ConfirmDialog>
      )}
      <header className="workspace-toolbar">
        <div className="workspace-heading">
          <button
            aria-label="返回桌面"
            title="返回桌面"
            className="workspace-back glass-control glass-interactive"
            onClick={() => {
              props.onClose?.();
            }}
          >
            <img
              src="/images/back.png"
              alt=""
              width="20"
              height="20"
              draggable="false"
            />
          </button>
          <div className="workspace-heading-copy">
            <PageIcon
              name={
                isMarkedSpace.value
                  ? 'Star'
                  : currentSpace.value?.icon || 'Bookmark'
              }
              active
              size={24}
            />
            <h1>
              {isMarkedSpace.value
                ? '标记'
                : currentSpace.value?.name || '我的空间'}
            </h1>
          </div>
        </div>
        {props.toolbarActions}
        <label className="workspace-search glass-surface">
          <Search aria-hidden="true" size="18" />
          <input
            ref={searchInput.attach}
            value={query.value}
            type="search"
            placeholder="搜索集合、标签页或网址"
            aria-label="搜索工作区"
            onChange={(event) => {
              query.value = event.target.value;
            }}
          />
          {!query.value ? <kbd aria-hidden="true">⌘ / Ctrl F</kbd> : null}
          {query.value ? (
            <button
              aria-label="清空工作区搜索"
              className="workspace-icon glass-control glass-interactive"
              onClick={() => {
                query.value = '';
              }}
            >
              {' × '}
            </button>
          ) : null}
        </label>
      </header>
      <div className="workspace-columns">
        <section aria-label="已保存的集合" className="workspace-library">
          <header className="workspace-section-heading">
            <div
              role="group"
              aria-label="集合视图"
              className="workspace-view-controls"
            >
              <div className="workspace-layout-switch glass-mode-switch glass-surface">
                <button
                  aria-label="网格"
                  title="网格"
                  aria-pressed={viewMode.value === 'grid'}
                  className="glass-control glass-interactive"
                  onClick={() => {
                    switchView('grid');
                  }}
                >
                  <img
                    src="/images/workspace/grid.png"
                    alt=""
                    draggable="false"
                    className="workspace-action-icon"
                  />
                </button>
                <button
                  aria-label="列表"
                  title="列表"
                  aria-pressed={viewMode.value === 'list'}
                  className="glass-control glass-interactive"
                  onClick={() => {
                    switchView('list');
                  }}
                >
                  <img
                    src="/images/workspace/list.png"
                    alt=""
                    draggable="false"
                    className="workspace-action-icon"
                  />
                </button>
              </div>
              <button
                aria-label={collapseAction.value}
                title={collapseAction.value}
                disabled={!collections.value.length}
                className="workspace-button glass-control glass-interactive"
                onClick={toggleAllCollections}
              >
                <img
                  src="/images/workspace/chevron.png"
                  alt=""
                  draggable="false"
                  className="workspace-action-icon"
                  style={{
                    transform: allCollapsed.value
                      ? undefined
                      : 'rotate(180deg)',
                  }}
                />
              </button>
            </div>
            {selectedEntries.value.length ? (
              <div className="workspace-selection glass-surface">
                <span>
                  {'选择 '}
                  {selectedEntries.value.length}
                  {' 项'}
                </span>
                <button
                  className="glass-control glass-interactive"
                  onClick={() => {
                    savedSelection.selectAll();
                  }}
                >
                  {' 全选 '}
                </button>
                <button
                  className="glass-control glass-interactive"
                  onClick={() => {
                    savedSelection.clear();
                  }}
                >
                  {' 取消选择 '}
                </button>
                <button
                  disabled={busy.value}
                  className="glass-control glass-interactive"
                  onClick={() => {
                    copyLinks(selectedEntries.value.map((e) => e.tab));
                  }}
                >
                  {' 复制所选链接 '}
                </button>
                <button
                  disabled={busy.value}
                  {...accountEdit}
                  className="glass-control glass-interactive"
                  onClick={toggleSelectedMarks}
                >
                  {allSelectedMarked.value ? '取消标记所选' : '标记所选'}
                </button>
              </div>
            ) : null}
            {!isMarkedSpace.value ? (
              <button
                disabled={busy.value || loading.value}
                {...accountEdit}
                className="workspace-button glass-control glass-interactive"
                onClick={showCreate}
              >
                <PageIcon name="Add" size={16} />
                {' 新建集合 '}
              </button>
            ) : null}
          </header>
          <div
            ref={collectionList.attach}
            aria-busy={loading.value}
            className="workspace-collections"
            onDragOver={handleCollectionListEnd}
            onDrop={handleCollectionListEnd}
          >
            {loading.value ? (
              <p className="workspace-empty">正在读取收藏…</p>
            ) : isMarkedSpace.value && !collections.value.length ? (
              <div className="workspace-empty">
                {' 暂无标记的标签页，点击卡片上的收藏图标后会显示在这里。 '}
              </div>
            ) : !collections.value.length && !query.value.trim() ? (
              <div className="workspace-intro">
                <PageIcon name="Bookmark" size={32} />
                <strong>这个空间还没有集合</strong>
                <span>
                  {guestMode
                    ? '登录后即可在这里整理和保存标签页。'
                    : '点击「新建集合」，再把打开的标签页拖进来。'}
                </span>
              </div>
            ) : !visibleCollections.value.length ? (
              <p className="workspace-empty">{' 没有找到匹配的收藏 '}</p>
            ) : null}
            <ReorderTransition
              key={activeSpace.value}
              className="workspace-collection-order"
            >
              {previewGroups.value.map((group) => (
                <article
                  key={group.id}
                  data-collection-id={group.id}
                  className={clsx('workspace-collection', {
                    'is-drag-source':
                      dragVisualActive.value &&
                      drag.value?.kind === 'collection' &&
                      drag.value.id === group.id,
                  })}
                  onDragOver={over}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    drop(group.id, undefined, event);
                  }}
                >
                  <header className="workspace-collection-heading">
                    {!isMarkedSpace.value ? (
                      <button
                        {...accountEdit}
                        draggable={!isMarkedSpace.value}
                        aria-label={`拖动集合 ${group.name}`}
                        title="拖动集合排序"
                        className="workspace-icon collection-handle glass-control glass-interactive"
                        style={{
                          backgroundColor:
                            collectionColors[collectionColor(group.color)][1],
                          color: 'white',
                        }}
                        onDragStart={(event) => {
                          event.stopPropagation();
                          startDrag(event, {
                            kind: 'collection',
                            id: group.id,
                            spaceId: activeSpace.value,
                          });
                        }}
                      >
                        <img
                          src="/images/workspace/drag-handle.svg"
                          width="12"
                          height="12"
                          alt=""
                          draggable="false"
                        />
                      </button>
                    ) : null}
                    {editing.value === group.id ? (
                      <form
                        className="workspace-rename"
                        onSubmit={(event) => {
                          event.preventDefault();
                          rename(group.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.stopPropagation();
                            editing.value = '';
                          }
                        }}
                      >
                        <input
                          ref={editInput.attach}
                          value={editName.value}
                          maxLength={80}
                          aria-label="重命名集合"
                          onChange={(event) => {
                            editName.value = event.target.value;
                          }}
                          onBlur={() => {
                            rename(group.id);
                          }}
                        />
                      </form>
                    ) : (
                      <button
                        aria-expanded={!collapsed.value.has(group.id)}
                        className="workspace-collection-name"
                        onClick={() => {
                          collapse(group.id);
                        }}
                      >
                        <span>
                          {isMarkedSpace.value
                            ? `${spaces.value.find((s) => s.id === (group.spaceId || 'default'))?.name || '个人空间'} / ${group.name}`
                            : group.name}
                        </span>
                        <img
                          src="/images/workspace/chevron.png"
                          alt=""
                          draggable="false"
                          className={clsx('workspace-action-icon', {
                            folded: collapsed.value.has(group.id),
                          })}
                        />
                      </button>
                    )}
                    {!isMarkedSpace.value ? (
                      <div className="workspace-collection-actions">
                        <small>{group.tabs.length}</small>
                        <button
                          disabled={busy.value || !group.tabs.length}
                          aria-label={`打开集合 ${group.name} 的全部标签页`}
                          title="全部打开"
                          className="workspace-icon glass-control glass-interactive"
                          onClick={() => {
                            run(() => openCollection(group.id));
                          }}
                        >
                          <img
                            src="/images/workspace/open-all.png"
                            alt=""
                            draggable="false"
                            className="workspace-action-icon"
                          />
                        </button>
                        <button
                          aria-label="更多集合操作"
                          title="更多集合操作"
                          aria-expanded={
                            menu.value === 'collection:' + group.id
                          }
                          className="workspace-icon glass-control glass-interactive"
                          onClick={(event) => {
                            event.stopPropagation();
                            menu.value =
                              menu.value === 'collection:' + group.id
                                ? ''
                                : 'collection:' + group.id;
                          }}
                        >
                          <img
                            src="/images/workspace/more.png"
                            alt=""
                            draggable="false"
                            className="workspace-action-icon"
                          />
                        </button>
                        {menu.value === 'collection:' + group.id ? (
                          <div className="collection-more workspace-more-panel">
                            <div
                              role="group"
                              aria-label="集合颜色"
                              className="collection-palette"
                              onClick={(event) => {
                                event.stopPropagation();
                              }}
                            >
                              {Object.entries(collectionColors).map(
                                ([color, swatch]) => (
                                  <button
                                    key={color}
                                    type="button"
                                    title={swatch[0]}
                                    aria-label={swatch[0]}
                                    aria-pressed={
                                      collectionColor(group.color) === color
                                    }
                                    disabled={busy.value}
                                    {...accountEdit}
                                    style={{ backgroundColor: swatch[1] }}
                                    onClick={() => {
                                      run(() =>
                                        setCollectionColor(
                                          group.id,
                                          color as keyof typeof collectionColors,
                                        ),
                                      );
                                    }}
                                  />
                                ),
                              )}
                            </div>
                            <button
                              {...accountEdit}
                              className="glass-control glass-interactive"
                              onClick={() => {
                                edit(group);
                                menu.value = '';
                              }}
                            >
                              {' 重命名 '}
                            </button>
                            <button
                              disabled={busy.value}
                              {...accountEdit}
                              className="glass-control glass-interactive collection-delete"
                              onClick={() => {
                                deleting.value = group.id;
                                menu.value = '';
                              }}
                            >
                              {' 删除集合 '}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </header>
                  {deleting.value === group.id ? (
                    <div
                      role="alert"
                      className="workspace-confirm glass-surface"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.stopPropagation();
                          deleting.value = '';
                        }
                      }}
                    >
                      <span>删除此集合和其中的收藏？</span>
                      <button
                        disabled={busy.value}
                        className="workspace-button glass-control glass-interactive"
                        onClick={() => {
                          run(async () => {
                            await removeGroup(group.id);
                            deleting.value = '';
                          });
                        }}
                      >
                        {' 确认删除'}
                      </button>
                      <button
                        className="workspace-button glass-control glass-interactive"
                        onClick={() => {
                          deleting.value = '';
                        }}
                      >
                        {' 取消 '}
                      </button>
                    </div>
                  ) : null}
                  {!collapsed.value.has(group.id) ? (
                    <div className="workspace-saved-tabs">
                      {previewTabs(group).map((tab) => (
                        <Fragment key={tab.id}>
                          <div
                            data-saved-id={tab.id}
                            draggable={!isMarkedSpace.value}
                            className={clsx(
                              'workspace-saved-tab glass-surface',
                              {
                                'is-selected': isSelected(group.id, tab.id),
                              },
                            )}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              menu.value = tab.id;
                            }}
                            onDragStart={(event) => {
                              event.stopPropagation();
                              startDrag(event, {
                                kind: 'saved',
                                group: group.id,
                                id: tab.id,
                              });
                            }}
                            onDragOver={(event) => {
                              event.stopPropagation();
                              over(event);
                            }}
                            onDrop={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              drop(group.id, tab.id, event);
                            }}
                          >
                            <WorkspaceCardMain
                              checkbox={
                                <>
                                  {' '}
                                  <input
                                    type="checkbox"
                                    checked={isSelected(group.id, tab.id)}
                                    aria-label={`选择标签页 ${tab.title}`}
                                    className="workspace-card-checkbox"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                    }}
                                    onDragStart={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                    }}
                                    onChange={() => {
                                      toggleSelected(group.id, tab.id);
                                    }}
                                  />
                                </>
                              }
                              title={tab.title}
                              url={tab.url}
                              icon={tab.icon}
                              openUrls={openTabUrls.value}
                              onOpen={() => {
                                run(() => openSavedCard(tab));
                              }}
                            >
                              <button
                                {...accountEdit}
                                aria-label={`标记收藏 ${tab.title}`}
                                aria-pressed={!!tab.starred}
                                disabled={busy.value}
                                title="标记收藏"
                                className="workspace-bookmark"
                                onDragStart={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  run(() =>
                                    updateSavedTab(group.id, tab.id, {
                                      starred: !tab.starred,
                                    }),
                                  );
                                }}
                              >
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <path
                                    d="M6 4h12v16l-6-4-6 4Z"
                                    fill={tab.starred ? 'currentColor' : 'none'}
                                  />
                                </svg>
                              </button>
                            </WorkspaceCardMain>
                            <div
                              className="workspace-card-actions"
                              onClick={(event) => {
                                event.stopPropagation();
                              }}
                              onDragStart={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                              }}
                            >
                              <button
                                aria-label={`${copiedTimers.value.has(tab.id) ? '已复制' : '复制链接'} ${tab.title}`}
                                title={
                                  copiedTimers.value.has(tab.id)
                                    ? '已复制'
                                    : '复制链接'
                                }
                                className="glass-control glass-interactive"
                                onClick={() => {
                                  copyLinks([tab], tab.id);
                                }}
                              >
                                {copiedTimers.value.has(tab.id) ? (
                                  <img
                                    src="/images/workspace/copy-check.png"
                                    alt=""
                                    draggable="false"
                                    className="workspace-action-icon"
                                  />
                                ) : (
                                  <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <rect
                                      x="8"
                                      y="8"
                                      width="12"
                                      height="13"
                                      rx="2"
                                    />
                                    <path d="M15 8V3H3v13h5" />
                                  </svg>
                                )}
                              </button>
                              <button
                                aria-label={`更多 ${tab.title}`}
                                aria-expanded={menu.value === tab.id}
                                title="更多"
                                className="glass-control glass-interactive"
                                onClick={() => {
                                  menu.value =
                                    menu.value === tab.id ? '' : tab.id;
                                }}
                              >
                                <img
                                  src="/images/workspace/more.png"
                                  alt=""
                                  draggable="false"
                                  className="workspace-action-icon"
                                />
                              </button>
                              {menu.value === tab.id ? (
                                <div
                                  className="workspace-card-menu workspace-more-panel"
                                  onKeyDown={(event) => {
                                    if (event.key === 'Escape') {
                                      event.stopPropagation();
                                      menu.value = '';
                                    }
                                  }}
                                >
                                  <button
                                    disabled={busy.value}
                                    {...accountEdit}
                                    className="glass-control glass-interactive"
                                    onClick={() => {
                                      editTab(group.id, tab);
                                    }}
                                  >
                                    {' 修改 '}
                                  </button>
                                  <button
                                    disabled={busy.value}
                                    {...accountEdit}
                                    aria-label={`移除收藏 ${tab.title}`}
                                    className="glass-control glass-interactive"
                                    onClick={() => {
                                      menu.value = '';
                                      run(() => removeTab(group.id, tab.id));
                                    }}
                                  >
                                    {' 删除 '}
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </Fragment>
                      ))}
                      {!group.tabs.length && !previewTabs(group).length ? (
                        <p key="empty" className="workspace-drop-hint">
                          {' 拖入右侧标签页即可保存 '}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              ))}
            </ReorderTransition>
          </div>
        </section>
        <aside
          aria-label="浏览器打开的标签页"
          className="workspace-tabs glass-surface"
          onDragOver={handleTabListEnd}
          onDrop={handleTabListEnd}
        >
          <header className="workspace-section-heading">
            <div>
              <h2>
                {' 打开的标签页 '}
                <span>{visibleTabs.value.length}</span>
              </h2>
            </div>
          </header>
          <div
            role="group"
            aria-label="标签页范围"
            className="workspace-tab-scope glass-surface"
          >
            {windowOptions.value.map((window) => (
              <button
                key={window.id}
                aria-pressed={selectedWindow.value === window.id}
                className="glass-control glass-interactive"
                onClick={() => {
                  selectedWindow.value = window.id;
                }}
              >
                {window.label}
              </button>
            ))}
          </div>
          <div
            aria-busy={tabsLoading.value}
            className="workspace-open-tabs"
            onDragOverCapture={trackGroup}
            onDropCapture={finishGroup}
          >
            {needsTabPermission.value ? (
              <div role="status" className="workspace-empty">
                <p>请重新加载扩展并允许标签页权限，以读取网页标题和图标。</p>
              </div>
            ) : null}
            {tabsLoading.value ? (
              <p className="workspace-empty">正在读取标签页…</p>
            ) : !visibleTabs.value.length ? (
              <p className="workspace-empty">
                {query.value
                  ? '没有匹配的打开标签页'
                  : '这个窗口暂无其他标签页'}
              </p>
            ) : null}
            <ReorderTransition className="workspace-browser-group-order">
              {previewBrowserGroups.value.map((group, index) => (
                <ReorderTransition
                  tag="section"
                  key={group.key}
                  data-section-key={group.key}
                  data-drag-folded={
                    foldedDragKey.value === group.key ? '' : undefined
                  }
                  data-group-color={group.color}
                  data-group-id={group.id}
                  aria-label={group.label}
                  className={clsx('workspace-browser-group', {
                    'is-collapsed': group.collapsed,
                    'is-drag-source':
                      dragVisualActive.value &&
                      draggedGroup.value?.key === group.key,
                  })}
                  onDragOver={(event) => {
                    sortOpenTab(event, group);
                  }}
                  onDrop={(event) => {
                    sortOpenTab(event, group);
                  }}
                >
                  {drag.value?.kind === 'tab' && group.id !== -1 ? (
                    <>
                      {index === 0 ? (
                        <div
                          key="before"
                          aria-hidden="true"
                          className="workspace-group-edge before"
                          onDragOver={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            openTabDrag.clear();
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            dropOutsideGroup(group.id, false);
                          }}
                        />
                      ) : null}
                      {previewBrowserGroups.value[index + 1]?.id !== -1 ? (
                        <div
                          key="after"
                          aria-hidden="true"
                          className="workspace-group-edge after"
                          onDragOver={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            openTabDrag.clear();
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            dropOutsideGroup(group.id, true);
                          }}
                        />
                      ) : null}
                    </>
                  ) : null}
                  <h3 key="heading" className="workspace-window-label">
                    <button
                      {...accountEdit}
                      draggable="true"
                      disabled={busy.value}
                      aria-label={`拖动群组 ${group.label}`}
                      title="拖动群组排序"
                      className="workspace-icon workspace-group-handle glass-control glass-interactive"
                      style={{
                        backgroundColor: 'var(--group-color)',
                        color: 'white',
                      }}
                      onDragStart={(event) => {
                        event.stopPropagation();
                        startGroupDrag(event, group);
                      }}
                    >
                      <img
                        src="/images/workspace/drag-handle.svg"
                        width="12"
                        height="12"
                        alt=""
                        draggable="false"
                      />
                    </button>
                    <button
                      aria-label={`折叠群组 ${group.label}`}
                      aria-expanded={
                        !group.collapsed && foldedDragKey.value !== group.key
                      }
                      disabled={busy.value}
                      className="workspace-group-toggle"
                      onClick={() => {
                        (group.id === -1 || requireAccount()) &&
                          run(() => toggleBrowserGroup(group.id, group.key));
                      }}
                    >
                      {group.label}{' '}
                      <img
                        src="/images/workspace/chevron.png"
                        alt=""
                        draggable="false"
                        className={clsx('workspace-action-icon', {
                          folded: group.collapsed,
                        })}
                      />
                    </button>
                    <span>{group.tabs.length}</span>
                    <button
                      {...accountEdit}
                      aria-label={`保存群组 ${group.label} 为集合`}
                      title="保存为集合并关闭已保存的标签页"
                      disabled={busy.value || loading.value}
                      className="workspace-group-save glass-control glass-interactive"
                      onClick={(event) => {
                        event.stopPropagation();
                        run(async () => {
                          await saveBrowserGroup(group.id, group.tabs);
                          collectionList.value?.scrollTo({ top: 0 });
                        });
                      }}
                    >
                      <img
                        src="/images/workspace/save-group.png"
                        alt=""
                        draggable="false"
                        className="workspace-action-icon"
                      />
                    </button>
                  </h3>
                  {(group.collapsed ? [] : group.tabs).map((tab) => (
                    <div
                      key={tab.id}
                      data-browser-tab-id={tab.id}
                      draggable={!isMarkedSpace.value}
                      className={clsx('workspace-open-tab glass-surface', {
                        'is-drag-source':
                          drag.value?.kind === 'tab' &&
                          drag.value.id === tab.id,
                        'is-selected':
                          tab.id !== undefined &&
                          selectedBrowserTabs.value.has(tab.id),
                      })}
                      onDragStart={(event) => {
                        event.stopPropagation();
                        tab.id !== undefined &&
                          startDrag(event, {
                            kind: 'tab',
                            id: tab.id,
                            index: tab.index,
                          });
                      }}
                    >
                      <span className="workspace-icon-slot">
                        <WorkspaceFavicon
                          src={tab.favIconUrl}
                          pageUrl={tab.pendingUrl || tab.url}
                          title={tabTitle(tab)}
                        />
                        <input
                          type="checkbox"
                          aria-label={`选择打开的标签页 ${tabTitle(tab)}`}
                          checked={
                            tab.id !== undefined &&
                            selectedBrowserTabs.value.has(tab.id)
                          }
                          disabled={busy.value || tab.id === undefined}
                          className="workspace-card-checkbox"
                          onClick={(event) => {
                            event.stopPropagation();
                          }}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                          }}
                          onDragStart={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          onChange={() => {
                            browserSelection.toggle(tab.id);
                          }}
                        />
                      </span>
                      <button
                        title={tabTitle(tab)}
                        className="workspace-link glass-control"
                        onClick={() => {
                          run(() => activate(tab));
                        }}
                      >
                        <span>
                          <strong>{tabTitle(tab)}</strong>
                          <small title={tab.pendingUrl || tab.url}>
                            {tab.pendingUrl || tab.url}
                          </small>
                        </span>
                      </button>
                      <button
                        {...accountEdit}
                        type="button"
                        aria-label={`关闭标签页 ${tabTitle(tab)}`}
                        title="关闭标签页"
                        disabled={busy.value || tab.id === undefined}
                        className="workspace-open-tab-close"
                        onPointerDown={(event) => {
                          event.stopPropagation();
                        }}
                        onDragStart={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          closeOpenTab(tab.id);
                        }}
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </div>
                  ))}
                </ReorderTransition>
              ))}
            </ReorderTransition>
          </div>
          {selectedOpenTabs.value.length ? (
            <div
              aria-label="所选浏览器标签页操作"
              className="workspace-browser-selection glass-surface"
            >
              <span>
                {'已选择 '}
                {selectedOpenTabs.value.length}
                {' 项'}
              </span>
              <button
                disabled={busy.value}
                className="glass-control glass-interactive"
                onClick={() => {
                  browserSelection.selectAll();
                }}
              >
                {' 全选标签页 '}
              </button>
              <button
                disabled={busy.value}
                {...accountEdit}
                className="glass-control glass-interactive"
                onClick={() => {
                  run(() => actOnBrowserSelection('group'));
                }}
              >
                {' 新建群组 '}
              </button>
              {selectedOpenTabs.value.some(
                (tab) => tab.groupId !== undefined && tab.groupId !== -1,
              ) ? (
                <button
                  disabled={busy.value}
                  {...accountEdit}
                  className="glass-control glass-interactive"
                  onClick={() => {
                    run(() => actOnBrowserSelection('ungroup'));
                  }}
                >
                  {' 取消群组 '}
                </button>
              ) : null}
              <button
                disabled={busy.value}
                title="关闭所选浏览器标签页"
                {...accountEdit}
                className="glass-control glass-interactive"
                onClick={() => {
                  run(() => actOnBrowserSelection('close'));
                }}
              >
                {' 删除所选 '}
              </button>
              <button
                disabled={busy.value}
                className="glass-control glass-interactive"
                onClick={() => {
                  browserSelection.clear();
                }}
              >
                {' 取消选择标签页 '}
              </button>
            </div>
          ) : null}
        </aside>
      </div>
      <EditorDialog
        open={editTabOpen.value}
        title="修改标签页"
        submitLabel="保存修改"
        disabled={busy.value}
        onClose={() => {
          if (!busy.value) editTabOpen.value = false;
        }}
        onSubmit={submitTab}
        feedback={
          editTabError.value && <p role="alert">{editTabError.value}</p>
        }
      >
        <label>
          名称
          <input
            data-autofocus
            value={tabName.value}
            required
            maxLength={200}
            disabled={busy.value}
            onChange={(event) => {
              tabName.value = event.currentTarget.value;
            }}
          />
        </label>
        <label>
          网址
          <input
            value={tabUrl.value}
            required
            placeholder="https://example.com"
            disabled={busy.value}
            onChange={(event) => {
              tabUrl.value = event.currentTarget.value;
            }}
          />
        </label>
      </EditorDialog>
      {notice.value || error.value ? (
        <div
          role={error.value ? 'alert' : 'status'}
          className="workspace-message glass-surface"
        >
          <span>{error.value || notice.value}</span>
          {undo.value ? (
            <button
              disabled={busy.value}
              className="workspace-button glass-control glass-interactive"
              onClick={() => {
                run(undoDelete);
              }}
            >
              {' 撤销删除'}
            </button>
          ) : null}
          <button
            aria-label="关闭提示"
            className="workspace-icon glass-control glass-interactive"
            onClick={dismissNotice}
          >
            {' × '}
          </button>
        </div>
      ) : null}
    </section>
  );
}

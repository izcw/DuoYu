import { useLayoutEffect, useRef } from 'react';
import { useComputed, useSignal } from '@preact/signals-react';
import { browser } from 'wxt/browser';
import { useVisibleSelection } from '@/shared/useVisibleSelection';
import type { SavedTab } from '@/shared/storage/database';
import { setSavedTabsStarred } from './collections';
import type { useWorkspace } from './useWorkspace';

type Workspace = Pick<
  ReturnType<typeof useWorkspace>,
  | 'visibleTabs'
  | 'visibleCollections'
  | 'selectedWindow'
  | 'activeSpace'
  | 'showNotice'
  | 'error'
  | 'run'
>;

function entryId(group: string, id: string) {
  return JSON.stringify([group, id]);
}

export function useWorkspaceSelection({
  visibleTabs,
  visibleCollections,
  selectedWindow,
  activeSpace,
  showNotice,
  error,
  run,
}: Workspace) {
  const browserSelection = useVisibleSelection(
    selectedWindow.value,
    visibleTabs.value,
    function* (tabs) {
      for (const tab of tabs) if (tab.id !== undefined) yield tab.id;
    },
  );
  const selectedBrowserTabs = browserSelection.ids;
  const selectedOpenTabs = useComputed(() =>
    selectedBrowserTabs.value.size
      ? visibleTabs.value.filter(
          (tab) =>
            tab.id !== undefined && selectedBrowserTabs.value.has(tab.id),
        )
      : [],
  );

  function closeOpenTab(id: number | undefined) {
    if (id !== undefined) return run(() => browser.tabs.remove(id));
  }
  async function actOnBrowserSelection(action: 'group' | 'ungroup' | 'close') {
    const windowId = selectedWindow.value;
    const requested = selectedBrowserTabs.peek();
    if (windowId === undefined) return;
    // Recheck live membership so closed or moved tabs are never acted on from stale UI state.
    const ids = (await browser.tabs.query({ windowId }))
      .filter((tab) => tab.id !== undefined && requested.has(tab.id))
      .map((tab) => tab.id!);
    if (!ids.length) {
      if (selectedBrowserTabs.peek() === requested) browserSelection.clear();
      return;
    }
    const tabIds = ids as [number, ...number[]];
    if (action === 'close') {
      await browser.tabs.remove(ids);
      showNotice(`已关闭 ${ids.length} 个标签页`);
    } else if (action === 'ungroup') {
      await browser.tabs.ungroup(tabIds);
      showNotice('已取消所选标签页的群组');
    } else {
      const groups = await browser.tabGroups.query({ windowId });
      const next =
        groups.reduce(
          (n, group) =>
            Math.max(
              n,
              Number(/^群组(\d+)$/.exec(group.title || '')?.[1] || 0),
            ),
          0,
        ) + 1;
      const groupId = await browser.tabs.group({
        tabIds,
        createProperties: { windowId },
      });
      await browser.tabGroups.update(groupId, {
        title: `群组${String(next).padStart(2, '0')}`,
        color: 'blue',
      });
      showNotice(`已将 ${ids.length} 个标签页加入新群组`);
    }
    if (selectedBrowserTabs.peek() === requested) browserSelection.clear();
  }

  const savedSelection = useVisibleSelection(
    activeSpace.value,
    visibleCollections.value,
    function* (groups) {
      for (const group of groups)
        for (const tab of group.tabs) yield entryId(group.id, tab.id);
    },
  );
  function isSelected(group: string, id: string) {
    const selected = savedSelection.ids.value;
    return selected.size > 0 && selected.has(entryId(group, id));
  }
  const selectedEntries = useComputed(() =>
    savedSelection.ids.value.size
      ? visibleCollections.value.flatMap((group) =>
          group.tabs
            .filter((tab) => isSelected(group.id, tab.id))
            .map((tab) => ({ group: group.id, tab })),
        )
      : [],
  );
  const allSelectedMarked = useComputed(
    () =>
      selectedEntries.value.length > 0 &&
      selectedEntries.value.every(({ tab }) => tab.starred),
  );
  function toggleSelectedMarks() {
    const entries = selectedEntries.value.map(({ group, tab }) => ({
      group,
      id: tab.id,
    }));
    const starred = !allSelectedMarked.value;
    return run(() => setSavedTabsStarred(entries, starred));
  }
  const copiedTimers = useSignal(new Map<string, number>());
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      copiedTimers.value.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);
  async function copyLinks(tabs: SavedTab[], cardId?: string) {
    error.value = '';
    try {
      await navigator.clipboard.writeText(tabs.map((t) => t.url).join('\n'));
      if (!mounted.current) return;
      if (cardId) {
        window.clearTimeout(copiedTimers.value.get(cardId));
        copiedTimers.value = new Map(copiedTimers.value).set(
          cardId,
          window.setTimeout(() => {
            const next = new Map(copiedTimers.value);
            next.delete(cardId);
            copiedTimers.value = next;
          }, 1000),
        );
      } else {
        showNotice(
          tabs.length > 1 ? `已复制 ${tabs.length} 个链接` : '链接已复制',
        );
      }
    } catch (e) {
      showNotice(
        e instanceof Error ? e.message : '复制链接失败，请重试',
        'alert',
      );
    }
  }

  return {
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
    toggleSelected: (group: string, id: string) =>
      savedSelection.toggle(entryId(group, id)),
    copiedTimers,
    copyLinks,
  };
}

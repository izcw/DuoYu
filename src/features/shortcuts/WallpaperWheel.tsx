import { useLayoutEffect, useRef } from 'react';
import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { afterLayout, useElement } from '@/shared/react';
import Portal from '@/shared/components/base/Portal';
import './WallpaperWheel.css';
import { requireAccount } from '../auth/edit-access';
import { useStoredShortcuts } from './useStoredShortcuts';
import { guestMode } from '../../shared/storage/account';
import { openWebTab } from '../../shared/open-web-tab';
import AddShortcutDialog from './components/AddShortcutDialog';
import RadialWheel from '../../shared/components/composite/RadialWheel';
import { database, type ShortcutItem } from '../../shared/storage/database';
import {
  shortcutActions as actions,
  isDockPage,
  type DockPage,
} from './actions';
import { isWallpaperBlank as blank } from '../wallpaper/blank-area';

type Props = { onNavigate?: (page: DockPage) => void };
export default function WallpaperWheel(props: Props) {
  useSignals();
  const defaults: ShortcutItem[] = [
    {
      id: 'weread',
      name: '微信读书',
      url: 'https://weread.qq.com/',
      icon: '/images/shortcuts/weread.png',
    },
    {
      id: 'lumehub',
      name: 'LumeHub',
      url: 'https://lumehub.duoyu.link/',
      icon: '/images/shortcuts/lumehub.ico',
    },
    {
      id: 'sspai',
      name: '少数派',
      url: 'https://sspai.com/',
      icon: '/images/shortcuts/sspai.ico',
    },
    ...actions,
    { id: 'add', name: '添加网址', icon: '/images/add.png' },
  ];
  const items = useSignal(defaults);
  const visible = useSignal(false);
  const mounted = useSignal(false);
  const center = useSignal({ x: 0, y: 0 });
  const radius = useSignal(112);
  const wheel = useElement<React.ComponentRef<typeof RadialWheel>>();
  const interaction = { clickButton: 2, holdButton: 2, dragButton: 0 } as const;
  const dialog = useSignal(false);
  const notice = useSignal('');
  const saving = useSignal(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const gesture = useRef<
    { id: number; x: number; y: number; holding: boolean } | undefined
  >(undefined);
  const ignoreContext = useRef(false);
  const ready = useRef(false);
  const writeQueue = useRef(Promise.resolve());
  function wheelEntries(stored?: ShortcutItem[]): ShortcutItem[] {
    // 旧版游客配置和账号同步数据都可能包含已下线的画布入口。
    const savedItems = stored?.filter((item) => item.id !== 'duoyu-canvas');
    const addEntry = defaults[defaults.length - 1]!;
    if (guestMode) {
      const entries = savedItems ?? actions;
      return entries.some((item) => item.id === 'add')
        ? entries
        : [...entries, addEntry];
    }
    const retired = [
      'duoyu-library',
      'bilibili',
      'xiaohongshu',
      'deepseek',
      'mail',
      'translate',
      'translation',
      'baidu-translate',
    ];
    const entries = (savedItems ?? defaults).filter(
      (item) =>
        !retired.includes(item.id) &&
        (item.id === 'duoyu-translate' ||
          !item.url?.startsWith('https://fanyi.baidu.com/')),
    );
    if (!entries.some((item) => item.id === 'add')) entries.push(addEntry);
    for (const action of actions) {
      const index = entries.findIndex((item) => item.id === action.id);
      if (index >= 0) entries[index] = action;
      else
        entries.splice(
          entries.findIndex((item) => item.id === 'add'),
          0,
          action,
        );
    }
    return entries;
  }
  function save(edit: (current: ShortcutItem[]) => ShortcutItem[]) {
    writeQueue.current = writeQueue.current
      .then(() =>
        database.transaction('rw', database.shortcuts, async () => {
          const row = await database.shortcuts.get('wallpaper');
          const entries = edit(wheelEntries(row?.items));
          await database.shortcuts.put({ id: 'wallpaper', items: entries });
          items.value = entries;
        }),
      )
      .catch(() => {
        notice.value = '保存失败，请重试';
      });
    return writeQueue.current;
  }
  function reorder(ids: string[]) {
    const order = new Map(ids.map((id, index) => [id, index]));
    void save((entries) =>
      entries.sort(
        (a, b) =>
          (order.get(a.id) ?? ids.length) - (order.get(b.id) ?? ids.length),
      ),
    );
  }
  function open(x: number, y: number) {
    if (!ready.current || dialog.value) return;
    clearTimeout(closeTimer.current);
    radius.value = Math.min(
      Math.max(112, items.value.length * 9),
      window.innerWidth / 2 - 34,
      window.innerHeight / 2 - 34,
    );
    const margin = radius.value + 30;
    center.value = {
      x: Math.max(margin, Math.min(innerWidth - margin, x)),
      y: Math.max(margin, Math.min(innerHeight - margin, y)),
    };
    mounted.value = true;
    void afterLayout(() => {
      requestAnimationFrame(() => {
        visible.value = true;
      });
    });
  }
  function close() {
    visible.value = false;
    clearTimeout(holdTimer.current);
    gesture.current = undefined;
    closeTimer.current = setTimeout(() => {
      mounted.value = false;
    }, 220);
  }
  function select(id: string) {
    const item = items.value.find((entry) => entry.id === id);
    if (!item) return;
    close();
    if (isDockPage(id)) {
      setTimeout(() => {
        props.onNavigate?.(id);
      }, 220);
    } else if (id === 'add') {
      if (!requireAccount()) return;
      dialog.value = true;
    } else if (item.url) {
      void openWebTab(item.url).catch((error) => {
        notice.value = error instanceof Error ? error.message : '无法打开网页';
      });
    }
  }
  function contextMenu(event: MouseEvent) {
    if (event.defaultPrevented) return;
    if (ignoreContext.current) {
      event.preventDefault();
      return;
    }
    if (!blank(event.target, event) || dialog.value) return;
    event.preventDefault();
    if (visible.value) {
      close();
      return;
    }
    open(event.clientX, event.clientY);
  }
  function down(event: PointerEvent) {
    if (dialog.value || !event.isPrimary || event.defaultPrevented) return;
    const target = event.target as Element;
    if (event.button === interaction.clickButton) {
      ignoreContext.current = false;
      if (visible.value) {
        event.preventDefault();
        ignoreContext.current = true;
        close();
        return;
      }
      if (!blank(target, event)) return;
      event.preventDefault();
      ignoreContext.current = true;
      gesture.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        holding: false,
      };
      holdTimer.current = setTimeout(() => {
        if (!gesture.current) return;
        gesture.current.holding = true;
        open(gesture.current.x, gesture.current.y);
      }, 180);
    } else if (
      event.button === 0 &&
      visible.value &&
      !target.closest('.radial-wheel')
    ) {
      close();
    }
  }
  function outsidePointer(event: PointerEvent) {
    if (
      visible.value &&
      event.target instanceof Element &&
      !event.target.closest('.wallpaper-wheel')
    ) {
      // Capture closes the wheel before the bubbling gesture handler runs. Consume
      // a blank right click so that the same release cannot reopen it elsewhere.
      if (
        event.button === interaction.clickButton &&
        blank(event.target, event)
      ) {
        event.preventDefault();
        ignoreContext.current = true;
      }
      close();
    }
  }
  function move(event: PointerEvent) {
    if (gesture.current?.id === event.pointerId && gesture.current.holding)
      wheel.value?.preview(event.clientX, event.clientY);
  }
  function up(event: PointerEvent) {
    if (!gesture.current || gesture.current.id !== event.pointerId) return;
    clearTimeout(holdTimer.current);
    const finished = gesture.current;
    gesture.current = undefined;
    if (finished.holding) {
      if (
        Math.hypot(event.clientX - finished.x, event.clientY - finished.y) >
          8 &&
        Math.hypot(
          event.clientX - center.value.x,
          event.clientY - center.value.y,
        ) > 22
      )
        wheel.value?.selectAt(event.clientX, event.clientY);
      close();
    } else open(finished.x, finished.y);
  }
  function cancel() {
    close();
  }
  function keydown(event: KeyboardEvent) {
    if (
      event.key === 'Escape' &&
      (visible.value || gesture.current || dialog.value)
    ) {
      event.preventDefault();
      if (dialog.value) dialog.value = false;
      cancel();
    }
  }
  async function add(item: ShortcutItem) {
    if (saving.value) return;
    saving.value = true;
    await save((entries) => {
      entries.splice(
        entries.findIndex((entry) => entry.id === 'add'),
        0,
        { ...item },
      );
      return entries;
    });
    saving.value = false;
    dialog.value = false;
  }
  useStoredShortcuts(
    'wallpaper',
    (stored) => {
      items.value = wheelEntries(stored);
      ready.current = true;
    },
    () => {
      notice.value = '本地存储暂不可用';
      ready.current = true;
    },
  );
  useLayoutEffect(() => {
    document.addEventListener('contextmenu', contextMenu);
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerdown', outsidePointer, true);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', keydown);
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    return () => {
      clearTimeout(holdTimer.current);
      clearTimeout(closeTimer.current);
      document.removeEventListener('contextmenu', contextMenu);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerdown', outsidePointer, true);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('keydown', keydown);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
    };
  }, []);
  return (
    <Portal>
      {mounted.value ? (
        <RadialWheel
          ref={wheel.attach}
          items={items.value}
          open={visible.value}
          center={center.value}
          radius={radius.value}
          interaction={interaction}
          clearSelectionInCenter
          label="壁纸快捷网址"
          className="wallpaper-wheel"
          onSelect={select}
          onReorder={reorder}
          onClose={close}
        />
      ) : null}
      <AddShortcutDialog
        open={dialog.value}
        busy={saving.value}
        onOpenChange={(next) => {
          dialog.value = next;
        }}
        onSubmit={add}
      />
      {notice.value ? (
        <p
          role="status"
          className="shortcut-notice glass-surface"
          onClick={() => {
            notice.value = '';
          }}
        >
          {notice.value}
        </p>
      ) : null}
    </Portal>
  );
}

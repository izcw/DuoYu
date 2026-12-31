import { useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { afterLayout, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import Portal from '@/shared/components/base/Portal';
import './EngineSelector.css';
import { requireAccount } from '../auth/edit-access';
import {
  SEARCH_ENGINES,
  getSearchEngine,
  type SearchEngineId,
} from './engines';
import RadialWheel from '../../shared/components/composite/RadialWheel';
import { useStoredShortcuts } from '../shortcuts/useStoredShortcuts';
import { database } from '../../shared/storage/database';

type Props = {
  value: SearchEngineId;
  onValueChange?: (value: SearchEngineId) => void;
  onVisibilityChange?: (visible: boolean) => void;
  onAddEngine?: () => void;
};
export default function EngineSelector(props: Props) {
  useSignals();
  const modelValueInput = useInput(props.value);
  const defaults = [
    ...SEARCH_ENGINES,
    { id: 'add', name: '添加搜索引擎', icon: '/images/add.png' },
  ];
  const items = useSignal([...defaults]);
  const expanded = useSignal(false);
  const current = useComputed(() => getSearchEngine(modelValueInput.value));
  const trigger = useElement<HTMLButtonElement>();
  const wheel = useElement<React.ComponentRef<typeof RadialWheel>>();
  const center = useSignal({ x: 0, y: 0 });
  const interaction = { clickButton: 0, holdButton: 0, dragButton: 0 } as const;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const hold = useRef<{ id: number; active: boolean } | undefined>(undefined);
  const suppress = useRef(false);
  const saveQueue = useRef(Promise.resolve());
  function close() {
    if (expanded.value && document.activeElement?.closest('.engine-wheel'))
      trigger.value?.focus();
    clearTimeout(timer.current);
    hold.current = undefined;
    expanded.value = false;
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(
      () => props.onVisibilityChange?.(false),
      220,
    );
  }
  function open() {
    const bounds = trigger.value?.getBoundingClientRect();
    if (!bounds) return;
    center.value = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
    clearTimeout(closeTimer.current);
    expanded.value = true;
    props.onVisibilityChange?.(true);
    // On narrow screens the parent shifts the search field to make room for
    // the wheel. Position it against the resulting layout, not the old pivot.
    void afterLayout(() => {
      if (!expanded.value) return;
      const moved = trigger.value?.getBoundingClientRect();
      if (moved)
        center.value = {
          x: moved.x + moved.width / 2,
          y: moved.y + moved.height / 2,
        };
    });
  }
  function toggle() {
    if (expanded.value) close();
    else open();
  }
  function down(event: React.PointerEvent) {
    if (event.button !== interaction.holdButton || !event.isPrimary) return;
    clearTimeout(timer.current);
    suppress.current = false;
    hold.current = { id: event.pointerId, active: false };
    timer.current = setTimeout(() => {
      if (!hold.current) return;
      hold.current.active = true;
      suppress.current = true;
      open();
    }, 150);
  }
  function up(event: PointerEvent) {
    if (hold.current?.id !== event.pointerId) return;
    clearTimeout(timer.current);
    const active = hold.current.active;
    hold.current = undefined;
    if (active) wheel.value?.selectAt(event.clientX, event.clientY);
  }
  function click(event: React.MouseEvent) {
    if (suppress.current && event.detail !== 0) {
      suppress.current = false;
      return;
    }
    toggle();
  }
  function select(id: string) {
    if (!requireAccount()) {
      close();
      return;
    }
    if (id === 'add') props.onAddEngine?.();
    else if (SEARCH_ENGINES.some((item) => item.id === id))
      props.onValueChange?.(id as SearchEngineId);
    close();
    trigger.value?.focus();
  }
  function reorder(ids: string[]) {
    items.value = ids.map((id) => defaults.find((item) => item.id === id)!);
    const snapshot = items.value.map((item) => ({ ...item }));
    saveQueue.current = saveQueue.current
      .then(async () => {
        await database.shortcuts.put({ id: 'engines', items: snapshot });
      })
      .catch(() => console.warn('搜索引擎顺序保存失败'));
  }
  function outside(event: PointerEvent) {
    if (!(event.target instanceof Element)) return;
    if (!event.target.closest('.engine-selector, .engine-wheel')) close();
  }
  function key(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      close();
      trigger.value?.focus();
    } else if (
      event.target === trigger.value &&
      ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
    ) {
      event.preventDefault();
      open();
      void afterLayout(() => wheel.value?.focusFirst());
    }
  }
  useStoredShortcuts('engines', (stored) => {
    const ids = [...new Set(stored?.map((item) => item.id))];
    items.value = [
      ...ids
        .map((id) => defaults.find((item) => item.id === id))
        .filter((item): item is (typeof defaults)[number] => !!item),
      ...defaults.filter((item) => !ids.includes(item.id)),
    ];
  });
  useLayoutEffect(() => {
    document.addEventListener('pointerdown', outside);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', close);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      clearTimeout(timer.current);
      clearTimeout(closeTimer.current);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, []);
  return (
    <div
      className={clsx('engine-selector', { expanded: expanded.value })}
      onKeyDown={key}
    >
      <Portal>
        <RadialWheel
          ref={wheel.attach}
          id="engine-wheel"
          items={items.value}
          open={expanded.value}
          center={center.value}
          radius={128}
          shape="half"
          selected={props.value}
          interaction={interaction}
          label="选择搜索引擎"
          focusOwner=".engine-selector"
          className="engine-wheel"
          onSelect={select}
          onReorder={reorder}
          onClose={close}
        />
      </Portal>
      <button
        ref={trigger.attach}
        type="button"
        aria-label={`切换搜索引擎，当前 ${current.value.name}`}
        aria-haspopup="menu"
        aria-controls="engine-wheel"
        aria-expanded={expanded.value}
        title={`搜索引擎：${current.value.name}`}
        className="engine-trigger glass-control glass-interactive"
        onPointerDown={down}
        onContextMenu={(event) => {
          event.preventDefault();
        }}
        onClick={click}
      >
        <img
          src={current.value.icon}
          alt={current.value.name}
          className="search-engine-icon"
        />
      </button>
    </div>
  );
}

import { useLayoutEffect, useRef, useImperativeHandle } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './RadialWheel.css';
import { accountDrag } from '../../../features/auth/edit-access';
import { guestMode } from '../../../shared/storage/account';
export interface RadialItem {
  id: string;
  name: string;
  icon: string;
}
export type RadialWheelHandle = {
  preview: (x: number, y: number) => void;
  selectAt: (x: number, y: number) => void;
  selectMarked: () => void;
  focusFirst: () => void;
  interaction: { clickButton: 0 | 2; holdButton: 0 | 2; dragButton: 0 | 2 };
};

type Props = {
  id?: string;
  className?: string;
  items: RadialItem[];
  open: boolean;
  center: { x: number; y: number };
  radius?: number;
  shape?: 'full' | 'half';
  selected?: string;
  label: string;
  centerVisible?: boolean;
  clearSelectionInCenter?: boolean;
  focusOwner?: string;
  interaction?: { clickButton: 0 | 2; holdButton: 0 | 2; dragButton: 0 | 2 };
  onSelect?: (id: string) => void;
  onReorder?: (ids: string[]) => void;
  onClose?: () => void;
  ref?: React.Ref<RadialWheelHandle>;
};
export default function RadialWheel(props: Props) {
  useSignals();
  const radiusInput = useInput(props.radius ?? 112);
  const shapeInput = useInput(props.shape ?? 'full');
  const selectedInput = useInput(props.selected ?? '');
  const centerVisibleInput = useInput(props.centerVisible ?? false);
  const clearSelectionInCenterInput = useInput(
    props.clearSelectionInCenter ?? false,
  );
  const interactionInput = useInput(
    props.interaction ??
      ({ clickButton: 0, holdButton: 0, dragButton: 0 } as const),
  );
  const itemsInput = useInput(props.items);
  const openInput = useInput(props.open);
  const centerInput = useInput(props.center);
  const focusOwnerInput = useInput(props.focusOwner);
  const root = useElement<HTMLDivElement>();
  const order = useSignal<RadialItem[]>([]);
  const marked = useSignal('');
  const markerAngle = useSignal(-90);
  const failed = useSignal(new Set<string>());
  const dragging = useSignal('');
  const dragPoint = useSignal({ x: 0, y: 0 });
  const drag = useRef<
    | { pointer: number; id: string; x: number; y: number; moved: boolean }
    | undefined
  >(undefined);
  const suppressClick = useRef(false);
  const angleFor = (i: number) =>
    shapeInput.value === 'full'
      ? -90 + (360 * i) / order.value.length
      : 246 - (132 * i) / Math.max(1, order.value.length - 1);
  const size = useComputed(() =>
    Math.min(
      44,
      Math.max(
        20,
        2 *
          radiusInput.value *
          Math.sin(
            Math.PI /
              (shapeInput.value === 'full'
                ? order.value.length
                : Math.max(2, ((order.value.length - 1) * 360) / 132)),
          ) -
          10,
      ),
    ),
  );
  useChange(
    itemsInput.value,
    (items) => {
      if (!drag.current) order.value = [...items];
    },
    { immediate: true },
  );
  useChange(openInput.value, (open) => {
    drag.current = undefined;
    dragging.value = '';
    order.value = [...itemsInput.value];
    if (open) {
      marked.value = '';
      if (selectedInput.value) mark(selectedInput.value);
    }
  });
  function mark(id: string) {
    const index = order.value.findIndex((item) => item.id === id);
    if (index < 0) return;
    marked.value = id;
    const target = angleFor(index);
    markerAngle.value =
      shapeInput.value === 'half'
        ? target
        : markerAngle.value +
          ((((target - markerAngle.value + 540) % 360) + 360) % 360) -
          180;
  }
  function nearest(x: number, y: number) {
    if (Math.hypot(x - centerInput.value.x, y - centerInput.value.y) <= 22)
      return '';
    let id = '';
    let best = Infinity;
    order.value.forEach((item, i) => {
      const angle = (angleFor(i) * Math.PI) / 180;
      const distance = Math.hypot(
        x - centerInput.value.x - radiusInput.value * Math.cos(angle),
        y - centerInput.value.y - radiusInput.value * Math.sin(angle),
      );
      if (distance < best) {
        best = distance;
        id = item.id;
      }
    });
    return id;
  }
  function preview(x: number, y: number) {
    const id = nearest(x, y);
    if (id) mark(id);
    else if (clearSelectionInCenterInput.value) marked.value = '';
    return id;
  }
  function selectAt(x: number, y: number) {
    const id = nearest(x, y);
    if (id) props.onSelect?.(id);
    else props.onClose?.();
  }
  function start(event: React.PointerEvent, item: RadialItem) {
    if (
      guestMode ||
      event.button !== interactionInput.value.dragButton ||
      !event.isPrimary
    )
      return;
    event.preventDefault();
    suppressClick.current = false;
    drag.current = {
      pointer: event.pointerId,
      id: item.id,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
  }
  function move(event: PointerEvent) {
    if (!openInput.value) return;
    if (!drag.current) {
      preview(event.clientX, event.clientY);
      return;
    }
    if (event.pointerId !== drag.current.pointer) return;
    if (
      !drag.current.moved &&
      Math.hypot(
        event.clientX - drag.current.x,
        event.clientY - drag.current.y,
      ) < 6
    )
      return;
    drag.current.moved = true;
    dragging.value = drag.current.id;
    dragPoint.value = {
      x: event.clientX - centerInput.value.x,
      y: event.clientY - centerInput.value.y,
    };
    const target = nearest(event.clientX, event.clientY);
    if (target && target !== drag.current.id) {
      const from = order.value.findIndex(
        (item) => item.id === drag.current!.id,
      );
      const to = order.value.findIndex((item) => item.id === target);
      const sorted = order.value.slice();
      const [item] = sorted.splice(from, 1);
      if (item) {
        sorted.splice(to, 0, item);
        order.value = sorted;
      }
    }
    mark(drag.current.id);
  }
  function up(event: PointerEvent) {
    if (!drag.current || event.pointerId !== drag.current.pointer) return;
    const finished = drag.current;
    drag.current = undefined;
    dragging.value = '';
    suppressClick.current = true;
    if (finished.moved) props.onReorder?.(order.value.map((item) => item.id));
    else props.onSelect?.(finished.id);
  }
  function cancel() {
    drag.current = undefined;
    dragging.value = '';
    order.value = [...itemsInput.value];
  }
  function click(event: React.MouseEvent, id: string) {
    if (suppressClick.current && event.detail !== 0) {
      suppressClick.current = false;
      return;
    }
    if (
      event.detail === 0 ||
      event.button === interactionInput.value.clickButton
    )
      props.onSelect?.(id);
  }
  async function key(event: React.KeyboardEvent, index: number) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onClose?.();
      return;
    }
    const delta = ['ArrowRight', 'ArrowDown'].includes(event.key)
      ? 1
      : ['ArrowLeft', 'ArrowUp'].includes(event.key)
        ? -1
        : 0;
    if (!delta && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? order.value.length - 1
          : (index + delta + order.value.length) % order.value.length;
    if (event.altKey && !guestMode) {
      const sorted = order.value.slice();
      const [item] = sorted.splice(index, 1);
      if (item) {
        sorted.splice(to, 0, item);
        order.value = sorted;
      }
      props.onReorder?.(order.value.map((item) => item.id));
    }
    await afterLayout();
    root.value
      ?.querySelectorAll<HTMLButtonElement>('.radial-choice')
      [to]?.focus();
  }
  function selectMarked() {
    if (openInput.value && marked.value) {
      props.onSelect?.(marked.value);
      return true;
    }
    return false;
  }
  function lostFocus(event: FocusEvent) {
    if (!openInput.value) return;
    const target = event.target;
    if (
      target instanceof Element &&
      (root.value?.contains(target) ||
        (focusOwnerInput.value && target.closest(focusOwnerInput.value)))
    )
      return;
    props.onClose?.();
  }
  function visibilityChanged() {
    if (document.hidden && openInput.value) props.onClose?.();
  }
  function windowBlur() {
    cancel();
    if (openInput.value) props.onClose?.();
  }
  function focusFirst() {
    root.value?.querySelector<HTMLButtonElement>('.radial-choice')?.focus();
  }
  useImperativeHandle(
    props.ref,
    () => ({
      preview,
      selectAt,
      selectMarked,
      focusFirst,
      interaction: interactionInput.value,
    }),
    [],
  );
  useLayoutEffect(() => {
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', windowBlur);
    document.addEventListener('focusin', lostFocus, true);
    document.addEventListener('visibilitychange', visibilityChanged);

    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', windowBlur);
      document.removeEventListener('focusin', lostFocus, true);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, []);
  return (
    <div
      ref={root.attach}
      inert={!props.open}
      aria-hidden={!props.open}
      role="menu"
      aria-label={props.label}
      id={props.id}
      className={clsx('radial-wheel', props.className, {
        'is-open': props.open,
      })}
      style={{
        left: `${props.center.x}px`,
        top: `${props.center.y}px`,
        '--radius': `${radiusInput.value}px`,
        '--size': `${size.value}px`,
      }}
      onContextMenu={(event) => {
        event.preventDefault();
      }}
    >
      {centerVisibleInput.value ? (
        <button
          type="button"
          aria-label="关闭轮盘"
          className="radial-center glass-surface glass-interactive"
          onClick={() => {
            props.onClose?.();
          }}
        />
      ) : null}
      {order.value.map((item, index) => (
        <div
          key={item.id}
          className="radial-orbit"
          style={{ '--angle': `${angleFor(index)}deg` }}
        >
          <button
            type="button"
            data-item={item.id}
            aria-label={item.name}
            title={`${item.name} · 拖拽排序`}
            role={
              selectedInput.value && item.id !== 'add'
                ? 'menuitemradio'
                : 'menuitem'
            }
            aria-checked={
              selectedInput.value && item.id !== 'add'
                ? selectedInput.value === item.id
                : undefined
            }
            tabIndex={props.open ? 0 : -1}
            {...accountDrag()}
            className={clsx('radial-choice glass-surface glass-interactive', {
              'is-dragging': dragging.value === item.id,
              'is-marked': marked.value === item.id,
            })}
            onPointerDown={(event) => {
              start(event, item);
            }}
            onClick={(event) => {
              click(event, item.id);
            }}
            onFocus={() => {
              mark(item.id);
            }}
            onKeyDown={(event) => {
              key(event, index);
            }}
          >
            {!failed.value.has(item.id) ? (
              <img
                src={item.icon}
                alt=""
                draggable="false"
                onError={() => {
                  failed.value = new Set(failed.value).add(item.id);
                }}
              />
            ) : (
              <span>{item.name.slice(0, 1)}</span>
            )}
          </button>
        </div>
      ))}
      <div
        data-target={marked.value}
        className="radial-marker"
        style={{
          transform: `rotate(${markerAngle.value}deg)`,
          opacity: props.open && marked.value ? 1 : 0,
        }}
      >
        <span />
      </div>
      {dragging.value ? (
        <div
          className="radial-drag glass-surface"
          style={{
            transform: `translate(${dragPoint.value.x}px,${dragPoint.value.y}px)`,
          }}
        >
          <img
            src={order.value.find((item) => item.id === dragging.value)?.icon}
            alt=""
          />
        </div>
      ) : null}
    </div>
  );
}

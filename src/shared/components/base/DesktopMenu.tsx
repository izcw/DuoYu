import { useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './DesktopMenu.css';
import { accountEdit, accountDrag } from '../../../features/auth/edit-access';
import { guestMode } from '../../../shared/storage/account';
import { useMouseSort } from '../../useMouseSort';
import { useDragLanding } from '../../drag-landing';
import PageIcon from './PageIcon';
import ReorderTransition from './ReorderTransition';
import '../../side-menu.css';
type Entry = { id: string; name: string; icon?: string };

type Props = {
  label: string;
  addLabel: string;
  pinned: Entry;
  bottomItem?: Entry;
  items: Entry[];
  active: string;
  visible?: boolean;
  disabled?: boolean;
  library?: boolean;
  onSelect?: (id: string) => void;
  onAdd?: () => void;
  onContext?: (event: React.MouseEvent, id: string) => void;
  onReorder?: (ids: string[]) => void;
  notice?: React.ReactNode;
};
export default function DesktopMenu(props: Props) {
  useSignals();
  const activeInput = useInput(props.active);
  const libraryInput = useInput(props.library);
  const visibleInput = useInput(props.visible);
  const itemsInput = useInput(props.items);
  const disabledInput = useInput(props.disabled);
  const pressSort = useMouseSort();
  const hovered = useSignal(false),
    focused = useSignal(false),
    hot = useSignal(''),
    dragged = useSignal('');
  useChange(activeInput.value, (id) => {
    if (libraryInput.value && id === 'home') {
      hovered.value = false;
      focused.value = false;
    }
  });
  const shown = useComputed(
    () =>
      visibleInput.value || hovered.value || focused.value || !!dragged.value,
  );
  const panel = useElement<HTMLElement>(),
    preview = useSignal<string[]>();
  const entries = useComputed(() =>
    preview.value
      ? preview.value.flatMap((id) =>
          itemsInput.value.filter((item) => item.id === id),
        )
      : itemsInput.value,
  );
  // Keyboard navigation can change the current page without focusing a button.
  // Scroll only the menu, leaving the grid and document in place.
  function revealSelection() {
    if (!shown.value || dragged.value) return;
    const row = panel.value?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    const list = row?.closest<HTMLElement>('[data-sort-scroll],.side-menu');
    if (!row || !list || list.scrollHeight <= list.clientHeight) return;
    const item = row.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom)
      list.scrollTop += item.bottom - bounds.bottom;
  }
  useChange(activeInput.value, revealSelection);
  useChange(
    [panel.value, shown.value] as const,
    ([element, visible], _, cleanup) => {
      if (!element || !visible) return;
      const observer = new ResizeObserver(revealSelection);
      observer.observe(element);
      cleanup(() => observer.disconnect());
    },
  );
  const slots = useRef<{ id: string; center: number }[]>([]);
  const startScroll = useRef(0);
  function blur(event: React.FocusEvent) {
    focused.value =
      event.currentTarget instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget);
  }
  const dragPreview = useDragLanding();
  useLayoutEffect(
    () => () => {
      dragPreview.dispose();
    },
    [],
  );
  function scrollTop() {
    return (
      (panel.value?.scrollTop ?? 0) +
      (panel.value?.querySelector('[data-sort-scroll]')?.scrollTop ?? 0)
    );
  }
  function start(event: React.DragEvent, id: string) {
    if (disabledInput.value || guestMode) {
      event.preventDefault();
      return;
    }
    dragPreview.capture(event, event.currentTarget as HTMLElement, '');
    dragged.value = id;
    startScroll.current = scrollTop();
    slots.current = Array.from(
      panel.value?.querySelectorAll<HTMLElement>('[data-menu-row]') || [],
      (row) => {
        const r = row.getBoundingClientRect();
        return { id: row.dataset.menuRow!, center: r.top + r.height / 2 };
      },
    );
    event.dataTransfer?.setData(
      libraryInput.value
        ? 'application/x-duoyu-library-page'
        : 'application/x-duoyu-workspace-space',
      id,
    );
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }
  function over(event: React.DragEvent) {
    if (!dragged.value) return;
    event.preventDefault();
    const ids = slots.current.filter((slot) => slot.id !== dragged.value);
    const y = event.clientY + scrollTop() - startScroll.current;
    const next = ids.map((slot) => slot.id);
    next.splice(ids.filter((slot) => y > slot.center).length, 0, dragged.value);
    if (!preview.value || next.some((id, i) => id !== preview.value?.[i]))
      preview.value = next;
  }
  function end() {
    dragPreview.dispose();
    dragged.value = '';
    preview.value = undefined;
    slots.current = [];
  }
  function drop(event: React.DragEvent) {
    if (!dragged.value) return;
    event.preventDefault();
    if (preview.value) props.onReorder?.([...preview.value]);
    end();
  }
  return (
    <div
      tabIndex={shown.value ? -1 : 0}
      aria-label={props.label}
      className={clsx('desktop-menu', { 'is-hovered': shown.value })}
      onMouseDownCapture={(event) => {
        !guestMode && pressSort(event);
      }}
      onMouseEnter={() => {
        hovered.value = true;
      }}
      onMouseLeave={() => {
        hovered.value = false;
        hot.value = '';
      }}
      onFocus={(event) => {
        focused.value = (event.target as HTMLElement).matches(':focus-visible');
      }}
      onBlur={blur}
    >
      <nav
        ref={panel.attach}
        aria-label={props.label}
        inert={!shown.value}
        aria-hidden={!shown.value}
        className={clsx('side-menu', { 'library-page-menu': props.library })}
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
        }}
        onDragOver={over}
        onDrop={drop}
        onDragEnd={end}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            end();
          }
        }}
      >
        {props.notice}
        <button
          data-library-page-id={props.library ? props.pinned.id : undefined}
          aria-pressed={props.active === props.pinned.id}
          aria-current={props.active === props.pinned.id ? 'page' : undefined}
          className={clsx(
            'side-menu-choice',
            props.library
              ? 'library-page-choice library-home'
              : 'workspace-space',
          )}
          onMouseEnter={() => {
            hot.value = props.pinned.id;
          }}
          onMouseLeave={() => {
            hot.value = '';
          }}
          onClick={() => {
            props.onSelect?.(props.pinned.id);
          }}
        >
          <PageIcon
            name={props.pinned.icon}
            active={
              props.active === props.pinned.id || hot.value === props.pinned.id
            }
          />
          <small>{props.pinned.name}</small>
        </button>
        <ReorderTransition
          data-sort-scroll={props.bottomItem ? '' : undefined}
          className="library-page-list"
        >
          {entries.value.map((item) => (
            <div
              key={item.id}
              {...accountDrag()}
              data-menu-row={item.id}
              data-library-page-id={props.library ? item.id : undefined}
              draggable={!props.disabled && !guestMode}
              className={clsx('library-page-row', {
                'is-dragging': dragged.value === item.id,
              })}
              onDragStart={(event) => {
                event.stopPropagation();
                start(event, item.id);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onContext?.(event, item.id);
              }}
            >
              <button
                aria-pressed={props.active === item.id}
                aria-current={props.active === item.id ? 'page' : undefined}
                className={clsx(
                  'side-menu-choice',
                  props.library ? 'library-page-choice' : 'workspace-space',
                )}
                onMouseEnter={() => {
                  hot.value = item.id;
                }}
                onMouseLeave={() => {
                  hot.value = '';
                }}
                onClick={() => {
                  props.onSelect?.(item.id);
                }}
              >
                <PageIcon
                  name={item.icon}
                  active={props.active === item.id || hot.value === item.id}
                />
                <small>{item.name}</small>
              </button>
            </div>
          ))}
        </ReorderTransition>
        {props.bottomItem ? (
          <button
            data-library-page-id={
              props.library ? props.bottomItem!.id : undefined
            }
            aria-pressed={props.active === props.bottomItem!.id}
            aria-current={
              props.active === props.bottomItem!.id ? 'page' : undefined
            }
            className={clsx(
              'side-menu-choice',
              props.library
                ? 'library-page-choice library-home'
                : 'workspace-space',
            )}
            onMouseEnter={() => {
              hot.value = props.bottomItem!.id;
            }}
            onMouseLeave={() => {
              hot.value = '';
            }}
            onClick={() => {
              props.onSelect?.(props.bottomItem!.id);
            }}
          >
            <PageIcon
              name={props.bottomItem.icon}
              active={
                props.active === props.bottomItem!.id ||
                hot.value === props.bottomItem!.id
              }
            />
            <small>{props.bottomItem.name}</small>
          </button>
        ) : null}
        <button
          aria-label={props.addLabel}
          {...accountEdit}
          disabled={props.disabled}
          className={clsx(
            'side-menu-add',
            props.library ? 'library-page-add' : 'workspace-space-add',
          )}
          onMouseEnter={() => {
            hot.value = 'add';
          }}
          onMouseLeave={() => {
            hot.value = '';
          }}
          onClick={() => {
            props.onAdd?.();
          }}
        >
          <PageIcon name="Add" active={hot.value === 'add'} />
        </button>
      </nav>
    </div>
  );
}

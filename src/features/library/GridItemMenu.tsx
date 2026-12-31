import { useLayoutEffect } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import Portal from '@/shared/components/base/Portal';
import './GridItemMenu.css';
import { sizeLimits } from './grid-layout';
import type { LibraryItem } from '../../shared/storage/database';

type Props = {
  item: LibraryItem;
  x: number;
  y: number;
  maxRows?: number;
  onClose?: () => void;
  onResize?: (width: number, height: number) => void;
  onEdit?: () => void;
  onRemove?: () => void;
};
export default function GridItemMenu(props: Props) {
  useSignals();
  const itemInput = useInput(props.item);
  const maxRowsInput = useInput(props.maxRows);
  const viewport = globalThis.window;
  const panel = useElement<HTMLElement>();
  const preview = useSignal<{ width: number; height: number }>();
  const current = useComputed(() => ({
    width: itemInput.value.width || 1,
    height: itemInput.value.height || 1,
  }));
  const displayed = useComputed(() => preview.value || current.value);
  const limits = useComputed(() =>
    sizeLimits(itemInput.value.kind, itemInput.value.widgetSize),
  );
  const rows = useComputed(() =>
    Math.min(maxRowsInput.value || 9, limits.value.maxHeight),
  );
  const columns = useComputed(() => limits.value.maxWidth);
  const menuWidth = useComputed(() =>
    Math.min(viewport.innerWidth - 16, Math.max(244, columns.value * 28 + 26)),
  );
  const cells = useComputed(() =>
    Array.from({ length: columns.value * rows.value }, (_, i) => ({
      width: (i % columns.value) + 1,
      height: Math.floor(i / columns.value) + 1,
    })),
  );
  const close = () => props.onClose?.();
  function outside(e: PointerEvent) {
    if (!panel.value?.contains(e.target as Node)) close();
  }
  useLayoutEffect(() => {
    panel.value?.focus();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', close);

    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', close);
    };
  }, []);
  return (
    <Portal>
      <section
        ref={panel.attach}
        role="dialog"
        aria-label={props.item.name + '操作'}
        tabIndex={-1}
        className="grid-item-menu glass-surface"
        style={{
          width: menuWidth.value + 'px',
          left:
            Math.max(
              8,
              Math.min(props.x, viewport.innerWidth - menuWidth.value - 8),
            ) + 'px',
          top:
            Math.max(8, Math.min(props.y, viewport.innerHeight - 356)) + 'px',
        }}
        onWheel={(event) => {
          event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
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
      >
        <header>
          <span>{props.item.name}</span>
          <button
            aria-label="关闭"
            className="glass-control glass-interactive"
            onClick={close}
          >
            {' × '}
          </button>
        </header>
        <div className="size-label">
          {' 调整大小 '}
          <span>
            {displayed.value.width}
            {' × '}
            {displayed.value.height}
          </span>
        </div>
        <div
          aria-label="选择网格尺寸"
          className="size-picker"
          style={{
            gridTemplateColumns: `repeat(${columns.value}, minmax(0, 24px))`,
          }}
          onMouseLeave={() => {
            preview.value = undefined;
          }}
          onBlur={() => {
            preview.value = undefined;
          }}
        >
          {cells.value.map((cell) => (
            <button
              key={cell.width + '-' + cell.height}
              aria-label={cell.width + '列 × ' + cell.height + '行'}
              disabled={
                cell.width < (props.item.widgetSize?.minWidth ?? 1) ||
                cell.height < (props.item.widgetSize?.minHeight ?? 1) ||
                (props.item.kind !== 'link' && cell.width * cell.height < 3)
              }
              className={clsx({
                current:
                  cell.width <= current.value.width &&
                  cell.height <= current.value.height,
                preview:
                  preview.value &&
                  cell.width <= preview.value.width &&
                  cell.height <= preview.value.height,
              })}
              onMouseEnter={() => {
                preview.value = cell;
              }}
              onFocus={() => {
                preview.value = cell;
              }}
              onClick={() => {
                props.onResize?.(cell.width, cell.height);
              }}
            />
          ))}
        </div>
        <div className="item-menu-actions">
          {props.item.kind === 'link' ? (
            <button
              className="glass-control glass-interactive"
              onClick={() => {
                props.onEdit?.();
              }}
            >
              {' 编辑 '}
            </button>
          ) : null}
          <button
            className="glass-control glass-interactive"
            onClick={() => {
              props.onRemove?.();
            }}
          >
            {' 删除 '}
          </button>
        </div>
      </section>
    </Portal>
  );
}

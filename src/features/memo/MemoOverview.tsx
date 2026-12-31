import { useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './MemoOverview.css';
import Fit from '@icon-park/react/es/icons/FullScreen';
import Minus from '@icon-park/react/es/icons/Minus';
import Plus from '@icon-park/react/es/icons/Plus';
import type { Memo } from '../../shared/storage/database';
import { maxZoom, noteBounds } from './useMemoCanvas';
type Point = { x: number; y: number };

type Props = {
  viewport?: HTMLElement;
  minimumScale: number;
  camera: { x: number; y: number; scale: number };
  notes: Pick<
    Memo,
    'id' | 'color' | 'x' | 'y' | 'width' | 'height' | 'layer'
  >[];
  selected: Set<string>;
  onZoom?: (value: number) => void;
  onNavigate?: (center: Point, commit: boolean) => void;
  onFit?: (overlay: DOMRectReadOnly) => void;
};
export default function MemoOverview(props: Props) {
  useSignals();
  const viewportInput = useInput(props.viewport);
  const cameraInput = useInput(props.camera);
  const notesInput = useInput(props.notes);
  const overview = useElement<HTMLElement>();
  const size = useSignal({ width: 1, height: 1 });
  useChange(
    viewportInput.value,
    (el, _, cleanup) => {
      if (!el) return;
      const measure = () => {
        size.value = { width: el.clientWidth, height: el.clientHeight };
      };
      const observer = new ResizeObserver(measure);
      measure();
      observer.observe(el);
      cleanup(() => observer.disconnect());
    },
    { immediate: true },
  );
  const frame = useComputed(() => {
    const { x, y, scale } = cameraInput.value;
    return {
      x: -x / scale,
      y: -y / scale,
      width: size.value.width / scale,
      height: size.value.height / scale,
    };
  });
  const extent = useComputed(() => noteBounds(notesInput.value));
  const bounds = useComputed(() => {
    const f = frame.value;
    const left = Math.min(f.x, extent.value.left);
    const top = Math.min(f.y, extent.value.top);
    const right = Math.max(f.x + f.width, extent.value.right);
    const bottom = Math.max(f.y + f.height, extent.value.bottom);
    const pad = Math.max(1, Math.max(right - left, bottom - top) * 0.05);
    return [
      left - pad,
      top - pad,
      right - left + 2 * pad,
      bottom - top + 2 * pad,
    ].join(' ');
  });
  // Keep the world-to-map projection fixed while the viewport itself is moving.
  const frozenBounds = useSignal('');
  const drag = useRef<
    | {
        pointer: number;
        inverse: DOMMatrix;
        start: Point;
        origin: Point;
        inside: boolean;
        moved: boolean;
      }
    | undefined
  >(undefined);
  function pointAt(event: React.PointerEvent, inverse: DOMMatrix) {
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
  }
  function press(event: React.PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    const svg = event.currentTarget as SVGSVGElement;
    const inverse = svg.getScreenCTM()?.inverse();
    if (!inverse) return;
    const point = pointAt(event, inverse);
    const f = frame.value;
    const inside =
      point.x >= f.x &&
      point.x <= f.x + f.width &&
      point.y >= f.y &&
      point.y <= f.y + f.height;
    frozenBounds.value = bounds.value;
    drag.current = {
      pointer: event.pointerId,
      inverse,
      start: point,
      origin: { x: f.x + f.width / 2, y: f.y + f.height / 2 },
      inside,
      moved: false,
    };
    svg.setPointerCapture(event.pointerId);
    if (!inside) props.onNavigate?.(point, false);
  }
  function track(event: React.PointerEvent, commit: boolean) {
    if (!drag.current || event.pointerId !== drag.current.pointer) return;
    const p = pointAt(event, drag.current.inverse);
    const dx = p.x - drag.current.start.x,
      dy = p.y - drag.current.start.y;
    // A click centers its location; a drag keeps the grab point under the pointer.
    if (
      Math.hypot(dx, dy) >
      3 * Math.hypot(drag.current.inverse.a, drag.current.inverse.b)
    )
      drag.current.moved = true;
    if (drag.current.moved || commit || !drag.current.inside)
      props.onNavigate?.(
        drag.current.inside && drag.current.moved
          ? { x: drag.current.origin.x + dx, y: drag.current.origin.y + dy }
          : p,
        commit,
      );
    if (commit) {
      drag.current = undefined;
      frozenBounds.value = '';
    }
  }
  function cancel(event: React.PointerEvent) {
    if (drag.current?.pointer !== event.pointerId) return;
    props.onNavigate?.(drag.current.origin, false);
    drag.current = undefined;
    frozenBounds.value = '';
  }
  function keyPan(event: React.KeyboardEvent) {
    const f = frame.value;
    const step: Record<string, Point> = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    };
    const dir = step[event.key];
    if (!dir || drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    props.onNavigate?.(
      {
        x: f.x + f.width * (0.5 + dir.x / 4),
        y: f.y + f.height * (0.5 + dir.y / 4),
      },
      true,
    );
  }
  function wheel(event: React.WheelEvent) {
    if (drag.current || !event.deltaY) return;
    const unit =
      event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? size.value.height
          : 1;
    props.onZoom?.(
      cameraInput.value.scale * Math.exp(-event.deltaY * unit * 0.002),
    );
  }
  function fit() {
    if (overview.value) props.onFit?.(overview.value.getBoundingClientRect());
  }
  const percent = useComputed(() => cameraInput.value.scale * 100);
  const scaleText = useComputed(() =>
    percent.value < 0.01
      ? '<0.01%'
      : Number(percent.value.toFixed(percent.value < 10 ? 2 : 0)) + '%',
  );
  return (
    <aside
      ref={overview.attach}
      aria-label="画布导航"
      className="memo-overview"
      onWheel={(event) => {
        event.stopPropagation();
        event.preventDefault();
        wheel(event);
      }}
    >
      <svg
        role="group"
        aria-label="便签缩略地图"
        tabIndex={0}
        viewBox={frozenBounds.value || bounds.value}
        className="memo-map"
        onPointerDown={press}
        onPointerMove={(event) => {
          track(event, false);
        }}
        onPointerUp={(event) => {
          track(event, true);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={keyPan}
      >
        <title>点击定位，拖动平移，滚轮缩放</title>
        <rect {...frame.value} className="map-frame" />
        <g>
          {props.notes.map((note) => (
            <rect
              key={note.id}
              data-color={note.color}
              x={note.x}
              y={note.y}
              width={note.width}
              height={note.height}
              rx="5"
              vectorEffect="non-scaling-stroke"
              className={clsx({
                'map-selected': props.selected.has(note.id),
              })}
            />
          ))}
        </g>
      </svg>
      <div className="memo-zoom-controls">
        <button
          aria-label="缩小"
          title="缩小"
          disabled={props.camera.scale <= props.minimumScale}
          className="memo-control glass-control glass-interactive"
          onClick={() => {
            props.onZoom?.(props.camera.scale / 1.2);
          }}
        >
          <Minus size="14" aria-hidden="true" />
        </button>
        <input
          type="range"
          aria-label="画布缩放"
          min={props.minimumScale * 100}
          max={maxZoom * 100}
          value={percent.value}
          step="any"
          aria-valuetext={scaleText.value}
          onInput={(event) => {
            props.onZoom?.(
              (event.target as HTMLInputElement).valueAsNumber / 100,
            );
          }}
        />
        <button
          aria-label="放大"
          title="放大"
          disabled={props.camera.scale >= maxZoom}
          className="memo-control glass-control glass-interactive"
          onClick={() => {
            props.onZoom?.(props.camera.scale * 1.2);
          }}
        >
          <Plus size="14" aria-hidden="true" />
        </button>
        <output aria-label="当前缩放" className="memo-scale">
          {scaleText.value}
        </output>
      </div>
      <div className="memo-map-actions">
        <button
          aria-label="恢复到 100%"
          title="恢复到 100%"
          className="memo-control glass-control glass-interactive"
          onClick={() => {
            props.onZoom?.(1);
          }}
        >
          {' 恢复 100% '}
        </button>
        <button
          aria-label="查看全部便签"
          title="查看全部便签"
          disabled={!props.notes.length}
          className="memo-control glass-control glass-interactive"
          onClick={fit}
        >
          <Fit size="14" aria-hidden="true" />
          {' 查看全部 '}
        </button>
      </div>
    </aside>
  );
}

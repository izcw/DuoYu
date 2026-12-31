import { useLayoutEffect, useRef } from 'react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import Portal from '@/shared/components/base/Portal';
import './LiquidGlassLayer.css';
import { createGlassRenderer, type GlassMode } from '../glass/renderer';

type Props = { mode: GlassMode };
export default function LiquidGlassLayer(props: Props) {
  useSignals();
  const modeInput = useInput(props.mode);
  const canvas = useElement<HTMLCanvasElement>();
  const renderer = useRef<ReturnType<typeof createGlassRenderer> | undefined>(
    undefined,
  );
  const frame = useRef(0);
  const until = useRef(0);
  const disposed = useRef(false);
  const lastSource = useRef('');
  const frames = useRef(0);
  const resize = useRef<ResizeObserver | undefined>(undefined);
  const mutation = useRef<MutationObserver | undefined>(undefined);
  const wallpaper = useRef<MutationObserver | undefined>(undefined);
  const wallpaperElement = useRef<Element | null>(null);
  function draw() {
    frame.current = 0;
    if (
      disposed.current ||
      document.hidden ||
      !renderer.current ||
      !lastSource.current
    )
      return;
    try {
      const painted = renderer.current.render(
        [...document.querySelectorAll<HTMLElement>('[data-liquid-card]')]
          // Search and widgets share one GPU layer. Exclude hidden surfaces,
          // never hide the entire layer when only the widgets leave the page.
          .filter((card) => !card.closest('[aria-hidden="true"]'))
          .map((card) =>
            Object.assign(card.getBoundingClientRect(), {
              radius: parseFloat(getComputedStyle(card).borderTopLeftRadius),
            }),
          ),
        modeInput.value,
      );
      if (painted && canvas.value) {
        // Reveal the GPU surface only after its first wallpaper-backed frame.
        canvas.value.style.visibility = 'visible';
        document.documentElement.classList.add('webgl-glass-ready');
        canvas.value.dataset.frames = String(++frames.current);
      }
    } catch {
      fallback();
    }
    if (performance.now() < until.current && renderer.current)
      frame.current = requestAnimationFrame(draw);
  }
  function schedule(duration = 0) {
    until.current = Math.max(until.current, performance.now() + duration);
    if (
      !frame.current &&
      !document.hidden &&
      renderer.current &&
      lastSource.current
    )
      frame.current = requestAnimationFrame(draw);
  }
  function pageChanged() {
    schedule(650);
  }
  function changed() {
    schedule(280);
  }
  function pointer(event: PointerEvent) {
    if (
      event.buttons === 1 &&
      document.querySelector('.bottom-widget-grid .ui-draggable-dragging')
    )
      schedule(280);
  }
  function visibility() {
    if (document.hidden) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      until.current = 0;
    } else schedule();
  }
  function imageChanged() {
    const image = document.querySelector<HTMLImageElement>(
      '.wallpaper:not(.wallpaper-contained) > img.loaded',
    );
    if (
      image?.complete &&
      image.naturalWidth &&
      image.src !== lastSource.current
    ) {
      try {
        if (renderer.current?.setImage(image)) {
          lastSource.current = image.src;
          schedule(650);
        }
      } catch {
        fallback();
      }
    }
  }
  function fallback() {
    document.documentElement.classList.remove('webgl-glass-ready');
    if (canvas.value) canvas.value.style.visibility = 'hidden';
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    renderer.current?.destroy();
    renderer.current = undefined;
  }
  function init() {
    if (!canvas.value) return;
    try {
      renderer.current = createGlassRenderer(canvas.value);
      canvas.value.style.visibility = 'hidden';
      lastSource.current = '';
      imageChanged();
      schedule();
    } catch {
      fallback();
    }
  }
  function lost(event: Event) {
    event.preventDefault();
    fallback();
  }
  useChange(
    modeInput.value,
    () => {
      document.documentElement.dataset.glassMode = modeInput.value;
      schedule();
    },
    { immediate: true },
  );
  useLayoutEffect(() => {
    init();
    resize.current = new ResizeObserver(changed);
    document
      .querySelectorAll('[data-liquid-card],.bottom-widgets,.start-panel')
      .forEach((el) => resize.current?.observe(el));
    mutation.current = new MutationObserver(changed);
    document
      .querySelectorAll('.bottom-widget-grid > .grid-stack-item')
      .forEach((el) =>
        mutation.current?.observe(el, {
          attributes: true,
          attributeFilter: ['style', 'class', 'gs-x', 'gs-y'],
        }),
      );
    wallpaper.current = new MutationObserver(imageChanged);
    wallpaperElement.current = document.querySelector(
      '.wallpaper:not(.wallpaper-contained)',
    );
    wallpaperElement.current?.addEventListener('load', imageChanged, true);
    if (wallpaperElement.current)
      wallpaper.current.observe(wallpaperElement.current, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'class'],
      });
    document.addEventListener('desktop-page-change', pageChanged);
    document.addEventListener('pointermove', pointer, { passive: true });
    document.addEventListener('pointerup', changed);
    document.addEventListener('scroll', changed, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('resize', changed);
    canvas.value?.addEventListener('webglcontextlost', lost);
    canvas.value?.addEventListener('webglcontextrestored', init);

    return () => {
      disposed.current = true;
      delete document.documentElement.dataset.glassMode;
      cancelAnimationFrame(frame.current);
      resize.current?.disconnect();
      mutation.current?.disconnect();
      wallpaper.current?.disconnect();
      wallpaperElement.current?.removeEventListener('load', imageChanged, true);
      document.removeEventListener('desktop-page-change', pageChanged);
      document.removeEventListener('pointermove', pointer);
      document.removeEventListener('pointerup', changed);
      document.removeEventListener('scroll', changed, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('resize', changed);
      canvas.value?.removeEventListener('webglcontextlost', lost);
      canvas.value?.removeEventListener('webglcontextrestored', init);
      fallback();
    };
  }, []);
  return (
    <Portal>
      <canvas
        ref={canvas.attach}
        aria-hidden="true"
        className="liquid-glass-canvas"
      />
    </Portal>
  );
}

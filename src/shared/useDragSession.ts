import { useLayoutEffect, useRef } from 'react';

/** An active gesture belongs to one component, even as its layout re-renders. */
export function useDragSession() {
  const current = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => current.current?.abort(), []);
  return function beginDrag(onCancel: () => void) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    let released = false;
    const cancel = () => controller.abort();
    signal.addEventListener(
      'abort',
      () => {
        if (current.current === controller) current.current = null;
        if (!released) onCancel();
      },
      { once: true },
    );
    window.addEventListener('blur', cancel, { signal });
    window.addEventListener('pagehide', cancel, { signal });
    window.addEventListener('pointercancel', cancel, { signal });
    // Chromium can suppress mouseup over a disabled control. Give the
    // normal drop handler this event turn, then cancel an orphaned gesture.
    window.addEventListener(
      'pointerup',
      (event) => {
        if (
          !event.isPrimary ||
          event.button !== 0 ||
          event.pointerType === 'touch'
        )
          return;
        const timer = window.setTimeout(cancel, 0);
        signal.addEventListener('abort', () => window.clearTimeout(timer), {
          once: true,
        });
      },
      { signal, capture: true },
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) cancel();
      },
      { signal },
    );
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      },
      { signal, capture: true },
    );
    return {
      signal,
      cancel,
      release() {
        released = true;
        controller.abort();
      },
    };
  };
}

/** Drop geometry always gets the final coordinates, even between frames. */
export function dragFrame<T>(signal: AbortSignal, paint: (event: T) => void) {
  let frame = 0;
  let pending: T;
  signal.addEventListener('abort', () => cancelAnimationFrame(frame), {
    once: true,
  });
  return (event: T) => {
    pending = event;
    if (!frame && !signal.aborted)
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint(pending);
      });
  };
}

interface MouseDrag {
  move(event: MouseEvent): void;
  release(event: MouseEvent): void;
  cancel(): void;
  capture?: boolean;
}

/** A short click still activates the tile. Only motion beyond the threshold
 * starts sorting. A handoff to another drag target can explicitly cancel. */
export function useMouseDrag() {
  const begin = useDragSession();
  return function trackMouse(
    start: Pick<MouseEvent, 'clientX' | 'clientY'>,
    { move, release, cancel, capture = false }: MouseDrag,
  ) {
    const session = begin(cancel);
    const options = { capture, signal: session.signal };
    let moving = false;
    window.addEventListener(
      'mousemove',
      (event) => {
        if (
          !moving &&
          Math.hypot(
            event.clientX - start.clientX,
            event.clientY - start.clientY,
          ) < 5
        )
          return;
        moving = true;
        move(event);
      },
      options,
    );
    window.addEventListener(
      'mouseup',
      (event) => {
        if (event.button !== 0) return;
        session.release();
        release(event);
      },
      options,
    );
    return session.cancel;
  };
}

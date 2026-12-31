import { useLayoutEffect, useRef } from 'react';

/** One delegated listener covers desktop icons and teleported editor previews. */
export function useIconHighlight() {
  const active = useRef<HTMLElement | null>(null);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const pending = useRef<PointerEvent | undefined>(undefined);
  const frame = useRef(0);
  function tiltTarget(icon: HTMLElement) {
    return icon.matches('.cell-panel.widget-card')
      ? icon.closest<HTMLElement>('.grid-stack-item') || icon
      : icon;
  }
  function clear() {
    if (frame.current) cancelAnimationFrame(frame.current);
    pending.current = undefined;
    frame.current = 0;
    active.current?.removeAttribute('data-highlight');
    if (active.current) {
      tiltTarget(active.current).style.setProperty('--icon-tilt-x', '0deg');
      tiltTarget(active.current).style.setProperty('--icon-tilt-y', '0deg');
    }
    active.current = null;
  }
  function move(event: PointerEvent) {
    if (
      reducedMotion.matches ||
      event.pointerType === 'touch' ||
      event.buttons
    ) {
      clear();
      return;
    }
    pending.current = event;
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  }
  function paint() {
    frame.current = 0;
    const event = pending.current;
    pending.current = undefined;
    if (!event) return;
    const icon =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.desktop-card-glass') ||
          event.target.closest<HTMLElement>('.cell-icon')
        : null;
    if (
      icon?.closest(
        '.ui-draggable-dragging, .grid-selection-dragging, .ui-resizable-resizing',
      )
    ) {
      clear();
      return;
    }
    if (icon !== active.current) {
      clear();
      active.current = icon;
    }
    if (!active.current) return;
    const bounds = active.current.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    // Convert viewport coordinates to local CSS pixels, including scaled icons.
    const x =
      ((event.clientX - bounds.left) * active.current.offsetWidth) /
        bounds.width -
      active.current.clientLeft;
    const y =
      ((event.clientY - bounds.top) * active.current.offsetHeight) /
        bounds.height -
      active.current.clientTop;
    const { clientWidth, clientHeight } = active.current;
    if (!clientWidth || !clientHeight) return;
    active.current.style.setProperty('--icon-light-x', `${x}px`);
    active.current.style.setProperty('--icon-light-y', `${y}px`);
    // Larger cards need faster falloff; do not impose a minimum angle.
    const item = active.current.closest<HTMLElement>('.grid-stack-item');
    const width = Number(
      item?.getAttribute('gs-w') || item?.dataset.width || 1,
    );
    const height = Number(
      item?.getAttribute('gs-h') || item?.dataset.height || 1,
    );
    const span = Math.max(
      1,
      Number.isFinite(width) ? width : 1,
      Number.isFinite(height) ? height : 1,
    );
    const maxAngle = 6 / Math.pow(span, 1.5);
    // Preserve LumeHub's eased pointer response.

    const ease = (value: number) => {
      const clamped = Math.max(-1, Math.min(1, value));
      return Math.sign(clamped) * Math.pow(Math.abs(clamped), 1.3);
    };
    tiltTarget(active.current).style.setProperty(
      '--icon-tilt-x',
      `${ease((y / clientHeight) * 2 - 1) * maxAngle}deg`,
    );
    tiltTarget(active.current).style.setProperty(
      '--icon-tilt-y',
      `${-ease((x / clientWidth) * 2 - 1) * maxAngle}deg`,
    );
    if (!active.current.hasAttribute('data-highlight'))
      active.current.setAttribute('data-highlight', 'true');
  }
  useLayoutEffect(() => {
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerleave', clear);
    document.addEventListener('pointerdown', clear);
    reducedMotion.addEventListener('change', clear);
    window.addEventListener('blur', clear);

    return () => {
      clear();
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', clear);
      document.removeEventListener('pointerdown', clear);
      reducedMotion.removeEventListener('change', clear);
      window.removeEventListener('blur', clear);
    };
  }, []);
}

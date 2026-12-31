import {
  useId,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import './BaseDialog.css';

export type DialogProps = {
  open: boolean;
  title: string;
  heading?: ReactNode;
  describedBy?: string;
  folder?: boolean;
  solid?: boolean;
  drawer?: boolean;
  closeButton?: boolean;
  width?: number;
  height?: number;
  aspectRatio?: number;
  children: ReactNode;
  onOpenChange: (open: boolean) => void;
};

function size({
  drawer,
  width,
  height,
  aspectRatio,
}: DialogProps): CSSProperties | undefined {
  if (drawer) return { width: `min(${width || 720}px, 100vw)` };
  const horizontal = `${width || 1160}px, calc(100vw - 32px)`;
  if (height)
    return {
      width: `min(${horizontal})`,
      height: `min(${height}px, calc(100svh - 32px))`,
    };
  if (aspectRatio)
    return {
      width: `min(${horizontal}, calc((100svh - 32px) * ${aspectRatio}))`,
      aspectRatio: String(aspectRatio),
    };
  if (width) return { width: `min(${horizontal})` };
}

const focusable =
  'input:not(:disabled):not([type=hidden]), button:not(:disabled), a[href], textarea:not(:disabled), select:not(:disabled), [tabindex="0"]';
function tabStops(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(focusable)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.closest('[inert],[hidden],[aria-hidden="true"]') &&
      el.getClientRects().length,
  );
}
function topPanel() {
  return [...document.querySelectorAll<HTMLElement>('.base-dialog-backdrop')]
    .sort(
      (a, b) =>
        Number(getComputedStyle(a).zIndex) - Number(getComputedStyle(b).zIndex),
    )
    .at(-1)?.firstElementChild;
}

// Only open panels own listeners. Nested editors return focus to the launcher.
export default function BaseDialog(props: DialogProps) {
  if (!props.open) return null;
  return createPortal(<DialogPanel {...props} />, document.body);
}
function DialogPanel(props: DialogProps) {
  const {
    title,
    heading,
    folder,
    solid,
    drawer,
    closeButton,
    children,
    onOpenChange,
  } = props;
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  const [closing, setClosing] = useState(false);
  const close = () => (drawer ? setClosing(true) : onOpenChange(false));

  useLayoutEffect(() => {
    const element = panel.current!;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!element.contains(previous)) {
      (
        element.querySelector<HTMLElement>('[autofocus],[data-autofocus]') ??
        tabStops(element)[0] ??
        element
      ).focus({ preventScroll: !!drawer });
    }
    return () => {
      if (previous?.isConnected && !element.contains(previous))
        previous.focus({ preventScroll: true });
    };
  }, [drawer]);
  useLayoutEffect(() => {
    if (!closing) return;
    let cancelled = false;
    void Promise.allSettled(
      panel.current!.getAnimations().map((animation) => animation.finished),
    ).then(() => {
      if (!cancelled) onOpenChange(false);
    });
    return () => {
      cancelled = true;
    };
  }, [closing, onOpenChange]);
  // Keep a stable listener while other Escape handlers reset the drag selection.
  const dismissOutside = useEffectEvent(close);
  useLayoutEffect(() => {
    function outside(e: globalThis.KeyboardEvent) {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        document.querySelector('dialog:modal') ||
        panel.current?.contains(e.target as Node) ||
        topPanel() !== panel.current
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      dismissOutside();
    }
    document.addEventListener('keydown', outside, true);
    return () => document.removeEventListener('keydown', outside, true);
  }, []);
  function key(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      topPanel() !== panel.current ||
      !e.currentTarget.contains(e.target as Node)
    )
      return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      const stops = tabStops(panel.current!);
      if (
        !stops.length ||
        !stops.includes(document.activeElement as HTMLElement) ||
        document.activeElement === (e.shiftKey ? stops[0] : stops.at(-1))
      ) {
        e.preventDefault();
        ((e.shiftKey ? stops.at(-1) : stops[0]) ?? panel.current)?.focus();
      }
    }
  }
  return (
    <div
      className={clsx('base-dialog-backdrop', {
        'folder-dialog-backdrop': folder,
        'drawer-backdrop': drawer,
        'is-closing': closing,
      })}
      onPointerDown={(e) => {
        if (e.currentTarget === e.target && panel.current === topPanel())
          close();
      }}
      onKeyDown={key}
    >
      <section
        ref={panel}
        className={clsx(
          'base-dialog',
          folder ? 'folder-dialog' : solid ? 'solid-dialog' : 'glass-surface',
          {
            'fixed-ratio-dialog': props.aspectRatio || props.height || drawer,
            'closeable-dialog': closeButton,
          },
        )}
        style={size(props)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={props.describedBy}
        tabIndex={-1}
      >
        {closeButton && (
          <button
            className="dialog-close"
            type="button"
            aria-label="关闭"
            onClick={close}
          >
            <img src="/images/dialog-close.png" alt="" />
          </button>
        )}
        <h2 id={titleId}>{heading ?? title}</h2>
        {folder ? (
          <div className="folder-dialog-content glass-surface desktop-card-glass">
            {children}
          </div>
        ) : closeButton ? (
          <div className="dialog-scroll-body">{children}</div>
        ) : (
          children
        )}
      </section>
    </div>
  );
}

import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { WorkspaceBoardHandle } from './WorkspaceBoard';
import './WorkspaceOverlay.css';

const WorkspaceBoard = lazy(() => import('./WorkspaceBoard'));
const editable =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="menu"], [role="listbox"]';
const overlays =
  'dialog[open], .base-dialog-backdrop, [role="menu"]:not([inert],[aria-hidden="true"])';

interface Props {
  value: boolean;
  label?: string;
  toolPage?: boolean;
  showWallpaper?: boolean;
  onValueChange: (next: boolean) => void;
  onHome: () => void;
  onStep: (direction: number) => void;
  onStepMenu: (direction: number) => void;
  page?: ReactNode;
  toolbarActions?: ReactNode;
}

export default function WorkspaceOverlay({
  value: active,
  label = '工作区',
  toolPage,
  showWallpaper,
  page,
  toolbarActions,
  onValueChange,
  onHome,
  onStep,
  onStepMenu,
}: Props) {
  const workspace = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const board = useRef<WorkspaceBoardHandle | null>(null);
  const pendingSearch = useRef(false);
  const [mounted, setMounted] = useState(active);
  const connect = useCallback((value: WorkspaceBoardHandle | null) => {
    board.current = value;
    if (value && pendingSearch.current) {
      pendingSearch.current = false;
      value.focusSearch();
    }
  }, []);

  useLayoutEffect(() => {
    if (!active) return;
    setMounted(true);
    previous.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    document.documentElement.classList.add('workspace-active');
    return () => document.documentElement.classList.remove('workspace-active');
  }, [active]);
  useLayoutEffect(() => {
    pendingSearch.current = false;
    if (active) workspace.current?.focus({ preventScroll: true });
    else if (mounted) {
      const timer = window.setTimeout(
        () => {
          setMounted(false);
          if (
            previous.current?.isConnected &&
            (!document.activeElement ||
              document.activeElement === document.body)
          )
            previous.current.focus({ preventScroll: true });
        },
        matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 330,
      );
      return () => clearTimeout(timer);
    }
  }, [active, label, mounted]);

  useLayoutEffect(() => {
    if (!active) return;
    function key(event: KeyboardEvent) {
      const root = workspace.current;
      const target = event.target;
      if (
        !root ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        !(target instanceof Element)
      )
        return;
      // Removing the focused collection may leave keyboard focus on body or the dock.
      const inside = root.contains(target);
      const name = event.key.toLowerCase();
      if (
        !inside &&
        (!(
          target === document.body ||
          target === document.documentElement ||
          target.closest('.desktop-dock')
        ) ||
          document.querySelector(overlays) ||
          ![
            'escape',
            'arrowleft',
            'arrowright',
            'a',
            'd',
            'w',
            's',
            'arrowup',
            'arrowdown',
          ].includes(name))
      )
        return;
      if (target === root && (event.ctrlKey || event.metaKey) && name === 'f') {
        event.preventDefault();
        if (board.current) board.current.focusSearch();
        else if (!toolPage) pendingSearch.current = true;
        return;
      }
      const navigation =
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !target.closest(editable);
      if (navigation && ['w', 's', 'arrowup', 'arrowdown'].includes(name)) {
        event.preventDefault();
        if (!event.repeat) {
          const direction = name === 'w' || name === 'arrowup' ? -1 : 1;
          if (toolPage) onStepMenu(direction);
          else board.current?.stepSpace(direction);
        }
      } else if (
        navigation &&
        ['a', 'arrowleft', 'd', 'arrowright'].includes(name)
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat)
          onStep(name === 'a' || name === 'arrowleft' ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onValueChange(false);
        onHome();
      } else if (event.key === 'Tab') {
        const controls = Array.from(
          root.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]',
          ),
        ).filter(
          (el) =>
            el.tabIndex >= 0 &&
            el.getClientRects().length &&
            !el.closest('[inert]'),
        );
        const first = controls[0],
          last = controls.at(-1);
        if (!first) {
          event.preventDefault();
          root.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === root)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [active, toolPage, onHome, onStep, onStepMenu, onValueChange]);
  if (!active && !mounted) return null;
  return createPortal(
    <div
      ref={workspace}
      className={
        'workspace-overlay' + (showWallpaper ? '' : ' glass-focus-layer')
      }
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      inert={!active}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          event.stopPropagation();
          if (!toolPage) onValueChange(false);
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {toolPage ? (
        <>
          {page}
          {toolbarActions}
        </>
      ) : (
        <Suspense fallback={null}>
          <WorkspaceBoard
            ref={connect}
            onClose={() => onValueChange(false)}
            toolbarActions={toolbarActions}
          />
        </Suspense>
      )}
    </div>,
    document.body,
  );
}

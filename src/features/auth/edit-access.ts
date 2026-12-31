import { signal } from '@preact/signals-react';
import { guestMode } from '../../shared/storage/account';

export const loginPromptOpen = signal(false);

/** Check at the user's edit gesture, before optimistic or persistent changes. */
export function requireAccount() {
  if (guestMode) loginPromptOpen.value = true;
  return !guestMode;
}

export function guardEdit(event: React.SyntheticEvent) {
  if (!requireAccount()) {
    event.preventDefault();
    event.stopPropagation();
  }
}
export const accountEdit = guestMode ? { onClickCapture: guardEdit } : {};

// A normal click on a draggable link or desktop is still navigation.
let stopGesture: (() => void) | undefined;
function watchDrag(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch')
    return;
  stopGesture?.();
  const cleanup = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', cleanup, true);
    window.removeEventListener('pointercancel', cleanup, true);
    window.removeEventListener('blur', cleanup);
    stopGesture = undefined;
  };
  const move = (next: PointerEvent) => {
    if (
      next.pointerId !== event.pointerId ||
      Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 7
    )
      return;
    cleanup();
    requireAccount();
  };
  stopGesture = cleanup;
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', cleanup, true);
  window.addEventListener('pointercancel', cleanup, true);
  window.addEventListener('blur', cleanup);
}
export function accountDrag(enabled = true) {
  return guestMode && enabled
    ? {
        onPointerDownCapture: (event: React.PointerEvent) =>
          watchDrag(event.nativeEvent),
      }
    : {};
}

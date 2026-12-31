import { useDragSession, dragFrame } from './useDragSession';

// Page-local sorts need a page-controlled cursor. Native HTML drag sessions
// replace it with the operating system's copy/move badge.
export function useMouseSort() {
  const begin = useDragSession();
  return function press(event: React.MouseEvent) {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const source = event.target.closest<HTMLElement>('[draggable="true"]');
    const owner = event.currentTarget as HTMLElement;
    if (
      !source ||
      !owner.contains(source) ||
      (source.closest('.desktop-menu') && !owner.matches('.desktop-menu')) ||
      event.target.closest(
        'input,select,textarea,.workspace-card-actions,.workspace-bookmark',
      )
    )
      return;
    const session = begin(cancel);
    let started = false;
    const frameLimited = !!owner.closest('.workspace-board');
    if (frameLimited) {
      // This gesture is sorted locally. Prevent Chromium from starting its
      // own drag-image capture alongside our pointer-following preview.
      event.preventDefault();
      event.target
        .closest<HTMLElement>('button, a[href], [tabindex]')
        ?.focus({ preventScroll: true });
    }
    const queueHover = dragFrame(session.signal, hover);
    const transfer = new DataTransfer();
    function send(
      type: string,
      el: Element,
      e: Pick<MouseEvent, 'clientX' | 'clientY'>,
    ) {
      return !el.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          clientX: e.clientX,
          clientY: e.clientY,
        }),
      );
    }
    function preventNative(e: DragEvent) {
      if (e.isTrusted) e.preventDefault();
    }
    function move(e: MouseEvent) {
      if (!started) {
        if (
          Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 5
        )
          return;
        if (send('dragstart', source!, event)) {
          cleanup();
          return;
        }
        started = true;
        document.documentElement.classList.add('mouse-sorting');
      }
      e.preventDefault();
      if (frameLimited) queueHover(e);
      else hover(e);
    }
    function hover(e: MouseEvent) {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      if (hit && owner.contains(hit)) {
        const scroll = hit.closest<HTMLElement>(
          '.workspace-collections,.workspace-open-tabs,[data-sort-scroll],.side-menu',
        );
        if (scroll) {
          const r = scroll.getBoundingClientRect();
          const delta =
            e.clientY < r.top + 24 ? -12 : e.clientY > r.bottom - 24 ? 12 : 0;
          if (delta) scroll.scrollTop += delta;
        }
        send('dragover', hit, e);
      }
    }
    function release(e: MouseEvent) {
      if (e.button !== 0) return;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      if (started && hit && owner.contains(hit) && send('dragover', hit, e))
        send('drop', hit, e);
      cancel();
    }
    function cancel() {
      if (started) {
        send('dragend', source!.isConnected ? source! : owner, event);
        const swallow = (e: Event) => {
          e.preventDefault();
          e.stopImmediatePropagation();
        };
        window.addEventListener('click', swallow, true);
        setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      }
      cleanup();
    }
    function cleanup() {
      document.documentElement.classList.remove('mouse-sorting');
      session.release();
    }
    const capture = { signal: session.signal, capture: true };
    document.addEventListener('dragstart', preventNative, capture);
    window.addEventListener('mousemove', move, capture);
    window.addEventListener('mouseup', release, capture);
  };
}

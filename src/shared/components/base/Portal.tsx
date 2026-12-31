import { createPortal } from 'react-dom';
import { useLayoutEffect, useState, type ReactNode } from 'react';

export default function Portal({
  children,
  to = document.body,
}: {
  children: ReactNode;
  to?: Element | null;
}) {
  return to ? createPortal(children, to) : null;
}

// Changing the container passed to createPortal remounts its entire subtree.
// Move one stable container for toolbars shared between different views.
export function MovablePortal({
  children,
  to,
  className,
}: {
  children: ReactNode;
  to: HTMLElement;
  className: string;
}) {
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    host.className = className;
  }, [host, className]);
  useLayoutEffect(() => {
    to.append(host);
    return () => host.remove();
  }, [host, to]);
  return createPortal(children, host);
}

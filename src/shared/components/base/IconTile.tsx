import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './IconTile.css';

type Props = {
  'data-link-id'?: string;
  onPointerDown?: React.PointerEventHandler;
  name: string;
  icon: string;
  href?: string;
  dragging?: boolean;
};
export default function IconTile(props: Props) {
  useSignals();
  const iconInput = useInput(props.icon);
  const failed = useSignal(false);
  useChange(iconInput.value, () => {
    failed.value = false;
  });
  const Tile = props.href ? 'a' : 'button';
  return (
    <Tile
      data-link-id={props['data-link-id']}
      onPointerDown={props.onPointerDown}
      href={props.href || undefined}
      type={props.href ? undefined : 'button'}
      target={props.href ? '_blank' : undefined}
      rel={props.href ? 'noopener noreferrer' : undefined}
      aria-label={props.name}
      title={props.name}
      draggable="false"
      className={clsx('widget-link glass-control glass-interaction-owner', {
        'is-link-dragging': props.dragging,
      })}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onTouchStart={(event) => {
        event.stopPropagation();
      }}
      onDragStart={(event) => {
        event.preventDefault();
      }}
    >
      <span className="widget-link-icon glass-surface glass-interaction-target">
        {!failed.value ? (
          <img
            src={props.icon}
            alt=""
            draggable="false"
            onError={() => {
              failed.value = true;
            }}
          />
        ) : (
          <span>{props.name.slice(0, 1)}</span>
        )}
      </span>
      <span className="widget-link-name">{props.name}</span>
    </Tile>
  );
}

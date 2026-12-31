import { useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useInput } from '@/shared/react';
import './WidgetLinks.css';
import IconTile from '../../../shared/components/base/IconTile';
import ReorderTransition from '../../../shared/components/base/ReorderTransition';
import type { WidgetLink } from '../widget-links';

type Props = {
  groupId: string;
  title: string;
  links: WidgetLink[];
  dragId?: string;
  onDragStart?: (
    event: PointerEvent,
    groupId: string,
    link: WidgetLink,
  ) => void;
};
export default function WidgetLinks(props: Props) {
  useSignals();
  const linksInput = useInput(props.links);
  const slots = useComputed(() =>
    Array.from({ length: 8 }, (_, index) => linksInput.value[index]),
  );
  return (
    <div className="widget-links">
      <h2>{props.title}</h2>
      <ReorderTransition
        tag="nav"
        aria-label={props.title}
        data-link-group={props.groupId}
        className="widget-link-grid"
      >
        {slots.value.map((link, index) => (
          <div
            key={link?.id ?? `empty-${index}`}
            data-link-slot={index}
            className="widget-link-slot"
          >
            {link ? (
              <IconTile
                key={link.id}
                name={link.name}
                icon={link.icon}
                href={link.url}
                dragging={props.dragId === link.id}
                data-link-id={link.id}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  props.onDragStart?.(event.nativeEvent, props.groupId, link);
                }}
              />
            ) : null}
          </div>
        ))}
      </ReorderTransition>
    </div>
  );
}

import { useLayoutEffect, useState, useRef } from 'react';
import { pageIconGroups, pageIcons } from '../../page-icons';
import { usePickerFold } from '../../usePickerFold';
import PageIcon from './PageIcon';
import './PageIconPicker.css';
export default function PageIconPicker({
  value,
  onValueChange,
}: {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  usePickerFold(viewport);
  const [cursor, setCursor] = useState(() =>
    pageIcons.some((icon) => icon.id === value) ? value : pageIcons[0]?.id,
  );
  useLayoutEffect(() => {
    viewport.current
      ?.querySelector('[aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest' });
  }, []);
  function navigate(event: React.KeyboardEvent) {
    const target = event.target;
    if (
      !(target instanceof HTMLButtonElement) ||
      !target.dataset.choice ||
      !target.parentElement
    )
      return;
    const buttons = [
      ...viewport.current!.querySelectorAll<HTMLButtonElement>('[data-choice]'),
    ];
    const index = buttons.indexOf(target);
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case 'Home':
        next = buttons[0];
        break;
      case 'End':
        next = buttons.at(-1);
        break;
      case 'ArrowLeft':
        next = buttons[index - 1];
        break;
      case 'ArrowRight':
        next = buttons[index + 1];
        break;
      case 'ArrowUp':
      case 'ArrowDown': {
        // Category boundaries can have a short final row. Follow the visual column.
        const originY = target.offsetTop,
          originX = target.offsetLeft;
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        let rowDistance = Infinity,
          columnDistance = Infinity;
        for (const button of buttons) {
          const dy = (button.offsetTop - originY) * direction;
          const dx = Math.abs(button.offsetLeft - originX);
          if (
            dy > 1 &&
            (dy < rowDistance || (dy === rowDistance && dx < columnDistance))
          ) {
            next = button;
            rowDistance = dy;
            columnDistance = dx;
          }
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  }

  return (
    <div className="page-icon-picker" role="group" aria-label="选择页面图标">
      <div
        ref={viewport}
        className="icon-scroll"
        onKeyDown={navigate}
        onWheel={(e) => e.stopPropagation()}
      >
        {pageIconGroups.map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h3>{group.name}</h3>
            <div className="choices">
              {group.icons.map((icon) => (
                <button
                  key={icon.id}
                  type="button"
                  data-choice={icon.id}
                  title={icon.label}
                  aria-label={icon.label}
                  aria-pressed={value === icon.id}
                  tabIndex={cursor === icon.id ? 0 : -1}
                  onFocus={() => setCursor(icon.id)}
                  onClick={() => onValueChange(icon.id)}
                >
                  <PageIcon
                    name={icon.id}
                    active={value === icon.id}
                    size={25}
                  />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

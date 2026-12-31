import { useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './TextIcon.css';
import { hasChinese, limitIconText } from '../../icon-text';

type Props = {
  text?: string;
  editing?: boolean;
  selectionStart?: number;
  selectionEnd?: number;
  onCaret?: (offset: number, extend: boolean) => void;
};
export default function TextIcon(props: Props) {
  useSignals();
  const editingInput = useInput(props.editing);
  const selectionStartInput = useInput(props.selectionStart);
  const selectionEndInput = useInput(props.selectionEnd);
  const textInput = useInput(props.text);
  function offset(row: number, position: number) {
    return characters.value
      .slice(0, (row ? rows.value[0]!.length : 0) + position)
      .join('').length;
  }
  function place(event: React.MouseEvent, row: number, position: number) {
    if (!editingInput.value) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    props.onCaret?.(
      offset(row, position) +
        (event.clientX >= rect.left + rect.width / 2
          ? characters.value[(row ? rows.value[0]!.length : 0) + position]!
              .length
          : 0),
      event.shiftKey,
    );
  }
  function caretClass(row: number, position: number) {
    if (
      !editingInput.value ||
      selectionStartInput.value !== selectionEndInput.value
    )
      return '';
    const start = offset(row, position);
    if (selectionStartInput.value === start) return 'caret-before';
    if (
      selectionStartInput.value === (textInput.value || '').length &&
      row === rows.value.length - 1 &&
      position === rows.value[row]!.length - 1
    )
      return 'caret-after';
    return '';
  }
  const characters = useComputed(() =>
    Array.from(
      limitIconText(textInput.value || (editingInput.value ? '' : '文')),
    ),
  );
  const rows = useComputed(() => {
    const chars = characters.value;
    if (chars.length <= 3) return [chars];
    const split = Math.ceil(chars.length / 2);
    return [chars.slice(0, split), chars.slice(split)];
  });
  function selected(row: number, position: number) {
    const index = (row ? rows.value[0]!.length : 0) + position;
    const start = characters.value.slice(0, index).join('').length;
    const end = start + characters.value[index]!.length;
    return (
      editingInput.value &&
      start < (selectionEndInput.value ?? 0) &&
      end > (selectionStartInput.value ?? 0)
    );
  }
  const fontSize = useComputed(() => {
    const count = characters.value.length;
    return (
      (hasChinese(characters.value.join(''))
        ? [54, 54, 34, 24, 29, 23, 23][count]
        : [54, 54, 40, 32, 25, 21][rows.value[0]!.length]) + 'cqw'
    );
  });
  return (
    <span
      className={clsx('text-icon', {
        editing: props.editing,
        selecting: props.editing && props.selectionStart !== props.selectionEnd,
      })}
    >
      <span
        className={clsx('text-icon-lines', {
          'compact-lines':
            rows.value.length > 1 && !hasChinese(characters.value.join('')),
        })}
        style={{ fontSize: fontSize.value }}
      >
        {rows.value.map((row, index) => (
          <span key={index} className="text-icon-row">
            {props.editing && !row.length ? (
              <span aria-hidden="true" className="caret-before">
                ​
              </span>
            ) : null}
            {row.map((character, position) => (
              <span
                key={position}
                className={clsx([
                  { 'selected-character': selected(index, position) },
                  caretClass(index, position),
                ])}
                onMouseDown={(event) => {
                  place(event, index, position);
                }}
                onClick={(event) => {
                  props.editing && event.stopPropagation();
                }}
              >
                {character}
              </span>
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}

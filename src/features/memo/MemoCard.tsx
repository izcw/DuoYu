import { useImperativeHandle } from 'react';
import { useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useElement, useInput } from '@/shared/react';
import { clsx } from 'clsx';
import './MemoCard.css';
import MemoBody from './MemoBody';
import { guestMode } from '../../shared/storage/account';
import type { Memo } from '../../shared/storage/database';
export type MemoCardHandle = {
  focusBody: () => Promise<void> | undefined;
  element: HTMLElement | null;
};

type Props = Pick<
  React.HTMLAttributes<HTMLElement>,
  'style' | 'className' | 'onFocus' | 'onBlur' | 'onPointerDownCapture'
> & {
  note: Memo;
  compact?: boolean;
  saveBody: (source: string) => Promise<boolean>;
  onMenu?: (event: React.MouseEvent) => void;
  onReveal?: () => void;
  onGesture?: (
    event: React.PointerEvent,
    action: 'move' | 'resize' | 'sort',
  ) => void;
  ref?: React.Ref<MemoCardHandle>;
};
export default function MemoCard(props: Props) {
  useSignals();
  const noteInput = useInput(props.note);
  const root = useElement<HTMLElement>();
  const common = {
    ref: root.attach,
    style: props.style,
    onFocus: props.onFocus,
    onBlur: props.onBlur,
    onPointerDownCapture: props.onPointerDownCapture,
  };
  const field = useElement<React.ComponentRef<typeof MemoBody>>();
  const archived = useComputed(() => noteInput.value.archivedAt !== null);
  const label = useComputed(
    () =>
      noteInput.value.title ||
      noteInput.value.body.slice(0, 120).split('\n', 1)[0] ||
      '便签',
  );
  function press(event: React.PointerEvent) {
    if ((event.target as Element).closest('a')) return;
    if (archived.value) props.onGesture?.(event, 'sort');
    else if (
      event.target === event.currentTarget ||
      (event.target as Element).closest('.memo-grip')
    )
      props.onGesture?.(event, 'move');
  }
  useImperativeHandle(
    props.ref,
    () => ({
      get element() {
        return root.value ?? null;
      },
      focusBody: () => field.value?.focus(),
    }),
    [],
  );
  return (
    <>
      {props.compact ? (
        <button
          {...common}
          type="button"
          data-color={props.note.color}
          data-memo-id={props.note.id}
          aria-label={'查看便签：' + label.value}
          title={label.value}
          className={clsx('memo-card memo-distant-card', props.className)}
          onClick={(event) => {
            !event.shiftKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              props.onReveal?.();
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            props.onMenu?.(event);
          }}
        />
      ) : (
        <article
          {...common}
          data-color={props.note.color}
          data-memo-id={props.note.id}
          aria-label={label.value}
          className={clsx('memo-card', props.className, {
            archived: archived.value,
          })}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            props.onMenu?.(event);
          }}
          onPointerDown={press}
        >
          <div
            title={archived.value ? '拖动排序' : '拖动便签'}
            aria-hidden="true"
            className="memo-grip"
          />
          <button
            type="button"
            aria-label="便签操作"
            className="memo-options"
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              props.onMenu?.(event);
            }}
          >
            {' ··· '}
          </button>
          <MemoBody
            ref={field.attach}
            note={props.note}
            saveBody={props.saveBody}
            readonly={archived.value || guestMode}
          />
          {!archived.value ? (
            <span
              role="img"
              aria-label="调整便签大小"
              className="memo-resize"
              onPointerDown={(event) => {
                event.stopPropagation();
                props.onGesture?.(event, 'resize');
              }}
            />
          ) : null}
        </article>
      )}
    </>
  );
}

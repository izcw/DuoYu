import { useLayoutEffect, useRef, useImperativeHandle } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, afterLayout, useElement, useInput } from '@/shared/react';
import './MemoBody.css';
import type { Memo } from '../../shared/storage/database';
import { renderMemo } from './markdown';
import { memoNeedsRetry, readMemoDraft, writeMemoDraft } from './memo-draft';
export type MemoBodyHandle = { focus: () => Promise<void> };

type Props = {
  note: Memo;
  saveBody: (source: string) => Promise<boolean>;
  readonly: boolean;
  ref?: React.Ref<MemoBodyHandle>;
};
export default function MemoBody(props: Props) {
  useSignals();
  const noteInput = useInput(props.note);
  const saveBodyInput = useInput(props.saveBody);
  const readonlyInput = useInput(props.readonly);
  const source = useComputed(() => readMemoDraft(noteInput.value));
  const html = useComputed(() => renderMemo(source.value).trimEnd());
  const field = useElement<HTMLElement>();
  const preview = useElement<HTMLElement>();
  const editing = useSignal(false);
  const toEditorHtml = useRef(renderMemo);
  const editor = useRef<import('@tiptap/core').Editor | undefined>(undefined);
  const lastSaved = useRef('');
  const modified = useRef(false);
  const composing = useRef(false);
  const opening = useRef(0);
  function save() {
    if (
      !editor.current ||
      composing.current ||
      (!modified.current && !memoNeedsRetry(noteInput.value.id))
    )
      return;
    const value = editor.current.getMarkdown();
    if (value === lastSaved.current && !memoNeedsRetry(noteInput.value.id))
      return;
    lastSaved.current = value;
    void writeMemoDraft(noteInput.value, value, saveBodyInput.value);
  }
  async function focus(point?: { left: number; top: number }) {
    if (readonlyInput.value || editing.value) return;
    editing.value = true;
    const token = ++opening.current;
    const { createMemoEditor, editableMemoHtml } =
      await import('./rich-editor');
    toEditorHtml.current = editableMemoHtml;
    await afterLayout();
    if (token !== opening.current || !field.value) return;
    modified.current = composing.current = false;
    lastSaved.current = source.value;
    editor.current = createMemoEditor(field.value, source.value, () => {
      modified.current = true;
      save();
    });
    const position = point && editor.current.view.posAtCoords(point)?.pos;
    if (position !== undefined)
      editor.current.commands.setTextSelection(position);
    editor.current.view.focus();
    window.addEventListener('pagehide', endComposition, true);
  }
  function openEditor(event: React.MouseEvent) {
    if (!(event.target as Element).closest('a'))
      void focus({ left: event.clientX, top: event.clientY });
  }
  function endComposition() {
    composing.current = false;
    // A page can close before ProseMirror's DOM observer receives the last input.
    if (editor.current)
      (
        editor.current.view as unknown as { domObserver: { flush(): void } }
      ).domObserver.flush();
    save();
  }
  function finish() {
    ++opening.current;
    endComposition();
    editor.current?.destroy();
    editor.current = undefined;
    editing.value = false;
    window.removeEventListener('pagehide', endComposition, true);
  }
  useLayoutEffect(
    () => () => {
      finish();
    },
    [],
  );
  function escape(event: React.KeyboardEvent) {
    if (
      event.nativeEvent.isComposing ||
      composing.current ||
      event.keyCode === 229
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    finish();
    void afterLayout(() => preview.value?.focus({ preventScroll: true }));
  }
  useChange(source.value, (value) => {
    if (
      editor.current &&
      !modified.current &&
      !composing.current &&
      value !== lastSaved.current
    ) {
      lastSaved.current = value;
      editor.current.commands.setContent(toEditorHtml.current(value), {
        emitUpdate: false,
      });
    }
  });
  useImperativeHandle(props.ref, () => ({ focus: () => focus() }), []);
  return (
    <div className="memo-body">
      {editing.value && !props.readonly ? (
        <div
          key="editing"
          ref={field.attach}
          className="memo-text memo-preview memo-writing"
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={endComposition}
          onKeyDownCapture={(event) => {
            if (event.key === 'Tab') {
              event.stopPropagation();
            }
            if (event.key === 'Escape') {
              escape(event);
            }
          }}
          onBlur={(event) => {
            !field.value?.contains(event.relatedTarget as Node) && finish();
          }}
        />
      ) : (
        <div
          key="preview"
          ref={preview.attach}
          tabIndex={props.readonly ? undefined : 0}
          aria-label={props.readonly ? undefined : '编辑便签正文'}
          data-placeholder={props.readonly ? '' : '写点什么…'}
          dangerouslySetInnerHTML={{ __html: html.value }}
          className="memo-text memo-preview"
          onClick={openEditor}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target === event.currentTarget) {
              event.stopPropagation();
              event.preventDefault();
              focus();
            }
          }}
        />
      )}
    </div>
  );
}

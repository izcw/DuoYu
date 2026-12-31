import { useSignal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useInput } from '@/shared/react';
import './AddShortcutDialog.css';
import BaseDialog from '../../../shared/components/base/BaseDialog';
import type { ShortcutItem } from '../../../shared/storage/database';

type Props = {
  open: boolean;
  busy: boolean;
  onOpenChange?: (value: boolean) => void;
  onSubmit?: (item: ShortcutItem) => void;
};
export default function AddShortcutDialog(props: Props) {
  useSignals();
  const openInput = useInput(props.open);
  const busyInput = useInput(props.busy);
  const name = useSignal('');
  const url = useSignal('');
  const error = useSignal('');
  useChange(openInput.value, (open) => {
    if (open) {
      name.value = '';
      url.value = '';
      error.value = '';
    }
  });
  function submit() {
    if (busyInput.value) return;
    let address: URL;
    try {
      address = new URL(url.value.trim());
      if (!['http:', 'https:'].includes(address.protocol)) throw new Error();
    } catch {
      error.value = '请输入完整的 http:// 或 https:// 网址';
      return;
    }
    if (!name.value.trim()) {
      error.value = '请输入名称';
      return;
    }
    props.onSubmit?.({
      id: crypto.randomUUID(),
      name: name.value.trim(),
      url: address.href,
      icon: new URL('/favicon.ico', address).href,
    });
  }
  return (
    <BaseDialog
      open={props.open}
      title="添加快捷网址"
      onOpenChange={(event) => {
        props.onOpenChange?.(event);
      }}
    >
      <form
        className="shortcut-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor="shortcut-name">名称</label>
        <input
          id="shortcut-name"
          value={name.value}
          maxLength={40}
          required
          autoComplete="off"
          className="glass-surface glass-field"
          onChange={(event) => {
            name.value = event.target.value;
          }}
        />
        <label htmlFor="shortcut-url">网址</label>
        <input
          id="shortcut-url"
          value={url.value}
          placeholder="https://example.com"
          required
          autoComplete="off"
          className="glass-surface glass-field"
          onChange={(event) => {
            url.value = event.target.value;
          }}
        />
        {error.value ? <p role="alert">{error.value}</p> : null}
        <div className="shortcut-dialog-actions">
          <button
            type="button"
            className="glass-surface glass-interactive"
            onClick={() => {
              props.onOpenChange?.(false);
            }}
          >
            {' 取消'}
          </button>
          <button
            type="submit"
            disabled={props.busy}
            className="glass-surface glass-interactive"
          >
            {' 添加 '}
          </button>
        </div>
      </form>
    </BaseDialog>
  );
}

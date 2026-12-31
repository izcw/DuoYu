import { useId, useRef, useState, type ReactNode } from 'react';
import BaseDialog from './BaseDialog';
import { ActionButton } from './Actions';
import './ConfirmDialog.css';

type Props = {
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => Promise<unknown>;
};

/** Mount only for the selected target. Never focus a destructive action by default. */
export default function ConfirmDialog({
  title,
  children,
  confirmLabel = '确认删除',
  busy,
  error,
  onCancel,
  onConfirm,
}: Props) {
  const description = useId();
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const disabled = busy || pending;
  function cancel() {
    if (!busy && !submitting.current) onCancel();
  }
  async function confirm() {
    if (busy || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setFailure('');
    try {
      await onConfirm();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  return (
    <BaseDialog
      open
      solid
      title={title}
      width={440}
      describedBy={description}
      onOpenChange={cancel}
    >
      <div className="confirm-body" aria-busy={disabled}>
        <p id={description}>{children}</p>
        {failure || error ? <p role="alert">{failure || error}</p> : null}
        <div className="confirm-actions">
          <ActionButton disabled={disabled} onClick={cancel}>
            取消
          </ActionButton>
          <ActionButton tone="danger" disabled={disabled} onClick={confirm}>
            {confirmLabel}
          </ActionButton>
        </div>
      </div>
    </BaseDialog>
  );
}

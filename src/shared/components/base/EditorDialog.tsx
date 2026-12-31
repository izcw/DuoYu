import type { ReactNode } from 'react';
import BaseDialog from './BaseDialog';
import { ActionButton } from './Actions';
import './EditorDialog.css';

type Props = {
  open: boolean;
  title: string;
  formLabel?: string;
  submitLabel: string;
  disabled: boolean;
  children: ReactNode;
  feedback?: ReactNode;
  onClose: () => void;
  onSubmit: () => void;
};

export default function EditorDialog({
  open,
  title,
  formLabel,
  submitLabel,
  disabled,
  children,
  feedback,
  onClose,
  onSubmit,
}: Props) {
  return (
    <BaseDialog
      open={open}
      title={title}
      solid
      closeButton
      width={680}
      onOpenChange={onClose}
    >
      <form
        className="library-editor floating-editor"
        aria-label={formLabel || title}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) onSubmit();
        }}
      >
        {children}
        <div className="library-form-actions">
          <ActionButton onClick={onClose}>取消</ActionButton>
          <ActionButton type="submit" tone="primary" disabled={disabled}>
            {submitLabel}
          </ActionButton>
        </div>
        {feedback}
      </form>
    </BaseDialog>
  );
}

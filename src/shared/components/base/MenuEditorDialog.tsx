import EditorDialog from './EditorDialog';
import PageIcon from './PageIcon';
import PageIconPicker from './PageIconPicker';
import './MenuEditorDialog.css';

type Props = {
  open: boolean;
  title: string;
  adding: boolean;
  space?: boolean;
  nameLabel?: string;
  busy: boolean;
  error?: string;
  name: string;
  icon: string;
  onNameChange: (value: string) => void;
  onIconChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
};
export default function MenuEditorDialog({
  open,
  title,
  adding,
  space,
  nameLabel,
  busy,
  error,
  name,
  icon,
  onNameChange,
  onIconChange,
  onClose,
  onSubmit,
}: Props) {
  return (
    <EditorDialog
      open={open}
      title={title}
      submitLabel={adding ? '添加' : '保存'}
      disabled={busy || !name.trim()}
      onClose={onClose}
      onSubmit={onSubmit}
      feedback={error && <p role="alert">{error}</p>}
    >
      <label className="editor-field">
        <PageIcon className="field-icon" name={icon} size={18} active />
        <input
          data-autofocus
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          maxLength={space ? 40 : 30}
          aria-label={nameLabel || (space ? '空间名称' : '收藏页名称')}
          placeholder={space ? '输入空间名称' : '输入页面名称'}
          required
        />
      </label>
      <PageIconPicker value={icon} onValueChange={onIconChange} />
    </EditorDialog>
  );
}

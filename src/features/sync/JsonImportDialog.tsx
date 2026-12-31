import { useLayoutEffect, useRef } from 'react';
import { useSignal, useComputed } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { useChange, useElement, useInput } from '@/shared/react';
import './JsonImportDialog.css';
import { ActionButton } from '../../shared/components/base/Actions';
import BaseDialog from '../../shared/components/base/BaseDialog';
import {
  planJsonImport,
  commitJsonImport,
  type ImportPlan,
} from './import-json';
import { syncNow, syncState } from './client';
import { MAX_BACKUP_BYTES } from './portable-settings';
import { activeAccountKey } from '../../shared/storage/account';

type Props = { open: boolean; onOpenChange: (next: boolean) => void };
export default function JsonImportDialog(props: Props) {
  useSignals();
  const open = useInput(props.open);
  const input = useElement<HTMLInputElement>();
  const file = useSignal<File>();
  const batchOffered = useSignal(false);
  const allowBatches = useSignal(false);
  const duplicateReceipt = useSignal<string>();
  const repeatConfirmed = useSignal(false);
  const needsConfirmation = useComputed(
    () => !!duplicateReceipt.value && !repeatConfirmed.value,
  );
  function clearConfirmation() {
    duplicateReceipt.value = undefined;
    repeatConfirmed.value = false;
  }
  const includeSettings = useSignal(false),
    previewing = useSignal(false),
    saving = useSignal(false),
    error = useSignal(''),
    done = useSignal(false);
  const plan = useSignal<ImportPlan>();
  const busy = useComputed(() => previewing.value || saving.value);
  const request = useRef(0);
  const disposed = useRef(false);
  const currentRequest = (current: number) =>
    !disposed.current && open.value && current === request.current;
  useLayoutEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      request.current++;
    };
  }, []);
  async function preview() {
    const current = ++request.current;
    clearConfirmation();
    plan.value = undefined;
    error.value = '';
    done.value = false;
    previewing.value = false;
    const selected = file.value,
      settings = includeSettings.value,
      batched = allowBatches.value;
    if (!selected || saving.value || !open.value || disposed.current) return;
    previewing.value = true;
    try {
      if (selected.size > MAX_BACKUP_BYTES) throw Error('JSON文件不能超过50MB');
      const account = activeAccountKey();
      const value = await planJsonImport(
        await selected.text(),
        settings,
        account,
        batched,
      );
      if (currentRequest(current)) plan.value = value;
    } catch (e) {
      if (currentRequest(current)) {
        batchOffered.value =
          e instanceof Error && e.name === 'ImportBatchRequired';
        error.value = e instanceof Error ? e.message : '文件读取失败';
      }
    } finally {
      if (currentRequest(current)) previewing.value = false;
    }
  }
  function choose(event: React.SyntheticEvent) {
    batchOffered.value = false;
    allowBatches.value = false;
    file.value = (event.target as HTMLInputElement).files?.[0];
    void preview();
  }
  useChange(includeSettings.value, preview);
  useChange(open.value, (value) => {
    request.current++;
    previewing.value = false;
    plan.value = undefined;
    clearConfirmation();
    if (input.value) input.value.value = '';
    if (value) {
      batchOffered.value = false;
      allowBatches.value = false;
      file.value = undefined;
      plan.value = undefined;
      error.value = '';
      done.value = false;
      includeSettings.value = false;
    }
  });
  async function submit() {
    if (
      !plan.value ||
      busy.value ||
      needsConfirmation.value ||
      !open.value ||
      disposed.current
    )
      return;
    const current = request.current,
      selected = plan.value;
    saving.value = true;
    error.value = '';
    try {
      const warning = await commitJsonImport(selected, duplicateReceipt.value);
      if (currentRequest(current)) {
        clearConfirmation();
        done.value = true;
        if (warning) error.value = warning;
        plan.value = undefined;
      }
      const state = await syncNow().then(
        () => syncState.peek(),
        () => undefined,
      );
      if (currentRequest(current) && !error.value) {
        if (!state || state.error || state.pending)
          error.value =
            '已保存在本机，云同步尚未完成。请在账号面板检查，无需重复导入。';
        else if (state.conflicts)
          error.value =
            '导入已保存，账号仍有待处理的同步更改，请在账号面板核对，无需重复导入。';
      }
    } catch (e) {
      if (currentRequest(current)) {
        clearConfirmation();
        if (
          e instanceof Error &&
          e.name === 'DuplicateImport' &&
          'receipt' in e &&
          typeof e.receipt === 'string'
        )
          duplicateReceipt.value = e.receipt;
        error.value = e instanceof Error ? e.message : '导入失败';
      }
    } finally {
      if (!disposed.current) saving.value = false;
    }
  }
  return (
    <BaseDialog
      open={open.value}
      title="导入JSON文件"
      width={620}
      solid
      closeButton
      onOpenChange={(next) => {
        props.onOpenChange(next);
      }}
    >
      <div className="import-content">
        <p className="intro">
          选择多鱼导出的 JSON 备份。收藏将添加到新页面，已有数据会保留。
        </p>
        <input
          ref={input.attach}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={choose}
        />
        <button
          type="button"
          disabled={busy.value}
          className="file-picker"
          onClick={() => {
            input.value?.click();
          }}
        >
          <span aria-hidden="true" className="file-symbol">
            ↥
          </span>
          <strong>{file.value?.name || '选择JSON文件'}</strong>
          <span>最大 50 MB · 支持含图片的完整备份</span>
        </button>
        <label className="settings-option">
          <input
            checked={includeSettings.value}
            type="checkbox"
            disabled={busy.value}
            onChange={(event) => {
              includeSettings.value = event.target.checked;
            }}
          />
          同时导入设置和自定义壁纸（含快捷轮盘和 Dock 顺序）
        </label>
        {batchOffered.value && !done.value && (
          <label className="settings-option">
            <input
              type="checkbox"
              checked={allowBatches.value}
              disabled={busy.value}
              onChange={(event) => {
                allowBatches.value = event.target.checked;
                void preview();
              }}
            />
            分批同步大型备份。本机一次保存，其他设备将按批次收到数据。
          </label>
        )}
        {plan.value && plan.value.batches > 1 && (
          <p className="intro">
            预计分 {plan.value.batches} 批同步。中断后自动重试，请勿重复导入。
          </p>
        )}
        {busy.value && !done.value && (
          <p aria-live="polite" className="intro">
            {saving.value ? '正在保存到本机…' : '正在读取备份…'}
          </p>
        )}
        {plan.value ? (
          <div className="import-summary">
            {Object.entries(plan.value.counts).map(([label, count]) => (
              <div key={label}>
                <strong>{count}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
        ) : null}
        {done.value ? (
          <p role="status" className="success">
            {' 导入已保存，后续修改会自动同步。同步进度可在账号面板查看。 '}
          </p>
        ) : null}
        {error.value ? (
          <p role="alert" className="error">
            {error.value}
          </p>
        ) : null}
        {duplicateReceipt.value && (
          <label className="settings-option">
            <input
              type="checkbox"
              checked={repeatConfirmed.value}
              disabled={busy.value}
              onChange={(event) => {
                repeatConfirmed.value = event.target.checked;
              }}
            />
            我确认再次导入这份备份
          </label>
        )}
        <div className="import-actions">
          <ActionButton
            type="button"
            onClick={() => {
              props.onOpenChange(false);
            }}
          >
            {done.value ? '完成' : '取消'}
          </ActionButton>
          {!done.value ? (
            <ActionButton
              type="button"
              aria-busy={busy.value}
              disabled={!plan.value || busy.value || needsConfirmation.value}
              tone="primary"
              onClick={submit}
            >
              导入数据
            </ActionButton>
          ) : null}
        </div>
      </div>
    </BaseDialog>
  );
}

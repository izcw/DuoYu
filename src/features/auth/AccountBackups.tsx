import { useCallback, useEffect, useRef, useState } from 'react';
import {
  listCloudBackups,
  restoreHead,
  type CloudBackup as Backup,
  syncState,
  restoreCloudBackup,
  formatSyncTime,
  backupCloudNow,
} from '../sync/client';
import { ActionButton } from '@/shared/components/base/Actions';
import './AccountBackups.css';

type Restore = {
  backup: Backup;
  epoch: string;
  revision: string;
  requestId: string;
};
const restoreErrors: Record<string, string> = {
  backup_revision_changed: '云端已有新修改，请取消并重新选择备份',
  backup_asset_unavailable: '备份图片暂不可用，恢复已取消，请稍后重试',
  backup_not_found: '备份已轮换，请刷新列表',
  epoch_mismatch: '云端数据版本已变化，请刷新后重试',
};
function describe(error: unknown) {
  if (!(error instanceof Error)) return '备份操作未完成，请重试';
  if (Object.hasOwn(restoreErrors, error.message))
    return restoreErrors[error.message]!;
  if (
    error.message === 'not_found' ||
    (error as Error & { status?: number }).status === 404
  )
    return '当前同步服务未提供云端备份接口，请检查服务版本和转发路径。';
  return error.message || '备份操作未完成，请重试';
}

export function useBackups(owner: string) {
  const [rows, setRows] = useState<Backup[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [chosen, setChosen] = useState<Restore>();
  const request = useRef(0);
  const lock = useRef(false);
  const run = useCallback(
    async (task: (current: () => boolean) => Promise<void>) => {
      if (!owner || lock.current) return;
      const revision = ++request.current;
      const current = () => revision === request.current;
      lock.current = true;
      setBusy(true);
      setMessage('');
      setError('');
      try {
        await task(current);
      } catch (e) {
        if (current()) setError(describe(e));
        throw e;
      } finally {
        if (current()) {
          lock.current = false;
          setBusy(false);
        }
      }
    },
    [owner],
  );
  const read = useCallback(async (current: () => boolean) => {
    const data = await listCloudBackups();
    if (current()) setRows(data);
  }, []);
  const refresh = useCallback(() => run(read).catch(() => {}), [run, read]);
  useEffect(() => {
    setRows([]);
    setBusy(false);
    setChosen(undefined);
    setError('');
    setMessage('');
    if (owner) void refresh();
    return () => {
      request.current++;
      lock.current = false;
    };
  }, [owner, refresh]);

  const backup = () =>
    run(async (current) => {
      await backupCloudNow();
      if (!current()) return;
      setMessage(
        syncState.peek().conflicts
          ? '已创建云端备份。尚未解决的本地更改未包含在内。'
          : '已创建云端备份',
      );
      await read(current).catch(() => {
        if (current()) setError('备份已生成，列表刷新失败，请点击刷新');
      });
    });
  function select(backup: Backup) {
    if (chosen) return;
    void run(async (current) => {
      const { epoch, revision } = await restoreHead();
      if (current())
        setChosen({ backup, epoch, revision, requestId: crypto.randomUUID() });
    }).catch(() => {});
  }
  function restore() {
    if (!chosen) return;
    // Retain the same request id if the response is lost, until cancellation.
    const { backup, epoch, revision, requestId } = chosen;
    void run(async (current) => {
      try {
        await restoreCloudBackup(backup.id, { epoch, revision }, requestId);
      } catch (cause) {
        // Another device can rotate the selected entry while this panel is open.
        // Only this definitive response invalidates the selection and retry id.
        if (!(cause instanceof Error) || cause.message !== 'backup_not_found')
          throw cause;
        if (!current()) return;
        setChosen(undefined);
        setRows([]);
        try {
          await read(current);
          if (current()) setError('该备份已轮换，已刷新列表，请重新选择。');
        } catch {
          if (current()) setError('该备份已轮换，列表刷新失败，请点击刷新。');
        }
        return;
      }
      if (!current()) return;
      setChosen(undefined);
      setMessage('已恢复所选备份，其他设备将在同步后更新。');
      await read(current).catch(() => {
        if (current()) setError('已恢复备份，列表刷新失败，请点击刷新');
      });
    }).catch(() => {});
  }
  return {
    rows,
    busy,
    error,
    message,
    chosen,
    refresh,
    backup,
    select,
    restore,
    cancel: () => setChosen(undefined),
  };
}

export default function AccountBackups({
  history,
}: {
  history: ReturnType<typeof useBackups>;
}) {
  const {
    rows,
    busy,
    error,
    message,
    chosen,
    refresh,
    select,
    restore,
    cancel,
  } = history;
  const confirmation = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) notice.current?.scrollIntoView({ block: 'nearest' });
    else if (chosen) confirmation.current?.scrollIntoView({ block: 'nearest' });
  }, [chosen, error]);
  return (
    <section
      className="account-backups"
      aria-label="云端备份记录"
      aria-busy={busy}
    >
      <header>
        <strong>云端备份</strong>
        <ActionButton size="sm" disabled={busy || !!chosen} onClick={refresh}>
          刷新
        </ActionButton>
      </header>
      <p>保留最近 5 份备份。点击“立即同步”会保存一份新的云端备份。</p>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <div>
              <strong>{formatSyncTime(Date.parse(row.created_at))}</strong>
              <small>
                {row.entity_count} 项数据 · 版本 {row.revision}
              </small>
            </div>
            <ActionButton
              size="sm"
              disabled={busy || !!chosen}
              onClick={() => select(row)}
            >
              恢复此备份
            </ActionButton>
          </li>
        ))}
      </ul>
      {!rows.length && !error && (
        <p>{busy ? '正在读取备份…' : '暂无云端备份'}</p>
      )}
      {chosen && (
        <div
          ref={confirmation}
          className="restore-confirm"
          role="group"
          aria-label="确认恢复备份"
        >
          <strong>
            恢复到 {formatSyncTime(Date.parse(chosen.backup.created_at))}？
          </strong>
          <p>
            这会替换当前账号的桌面、收藏、便签、壁纸和设置，并同步到其他设备。请先同步本机修改。
          </p>
          <div className="account-actions">
            <ActionButton disabled={busy} onClick={cancel}>
              取消
            </ActionButton>
            <ActionButton tone="primary" disabled={busy} onClick={restore}>
              {busy ? '正在恢复…' : '确认恢复'}
            </ActionButton>
          </div>
        </div>
      )}
      {error && (
        <p ref={notice} role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

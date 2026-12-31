import { lazy, Suspense, useState } from 'react';
import { useSignals } from '@preact/signals-react/runtime';
import { browser } from 'wxt/browser';
import { ActionButton, AsyncAction } from '@/shared/components/base/Actions';
import { authConfig } from './config';
import { Avatar, useAccountSession } from './AccountSession';
import { syncState, formatSyncTime, reloadSyncExtension } from '../sync/client';
import AccountBackups, { useBackups } from './AccountBackups';
import './AccountPanel.css';

const ConflictCenter = lazy(() => import('../sync/ConflictCenter'));

export default function AccountPanel() {
  useSignals();
  const { view, error, busy, action } = useAccountSession();
  const { account } = view;
  const [conflicts, setConflicts] = useState(false);
  const history = useBackups(
    account ? account.issuer + '\0' + account.sub : '',
  );
  const blocked = busy || history.busy || !!history.chosen;
  const state = syncState.value;
  return (
    <>
      <div className="account-panel">
        <div className="profile-card">
          <Avatar className="profile-avatar" alt="账号头像" />
          <div className="profile-info">
            <strong>
              {account ? account.name || '多鱼用户' : '登录多鱼账号'}
            </strong>
            <p>{account?.email || '登录后，在不同设备间同步你的桌面'}</p>
          </div>
          {account ? (
            <ActionButton
              size="sm"
              onClick={() =>
                void browser.tabs.create({
                  url: authConfig.issuer + '/#/account/profile',
                })
              }
            >
              账号与安全
            </ActionButton>
          ) : (
            <ActionButton
              tone="primary"
              disabled={busy}
              onClick={() => void action('login')}
            >
              {busy ? '正在连接…' : '前往登录'}
            </ActionButton>
          )}
        </div>
        {account && (
          <>
            <section className="sync-card" aria-label="云同步">
              <div className="sync-heading">
                <strong>云同步</strong>
                <span
                  className="sync-badge"
                  role="status"
                  aria-label="同步状态"
                >
                  {state.status}
                </span>
              </div>
              {!!state.pending && (
                <p className="account-message">{state.pending} 项更改待上传</p>
              )}
              {!!state.lastSyncedAt && (
                <p className="account-message sync-time">
                  最近同步：{formatSyncTime(state.lastSyncedAt)}
                </p>
              )}
              {state.assetError && (
                <p className="account-message warning">{state.assetError}</p>
              )}
              {state.error && (
                <p className="account-message warning">{state.error}</p>
              )}
              <div className="account-actions">
                <AsyncAction
                  disabled={blocked}
                  onAction={history.backup}
                  pendingLabel="正在同步…"
                  successLabel="已备份"
                  errorLabel="重试同步"
                >
                  立即同步
                </AsyncAction>
                {!!state.conflicts && (
                  <ActionButton
                    disabled={blocked}
                    onClick={() => setConflicts(true)}
                  >
                    处理同步更改（{state.conflicts}）
                  </ActionButton>
                )}
                {state.needsReload && (
                  <ActionButton onClick={reloadSyncExtension}>
                    重新加载扩展并恢复同步
                  </ActionButton>
                )}
              </div>
            </section>
            <AccountBackups history={history} />
            <div className="account-footer">
              <ActionButton
                tone="danger"
                disabled={blocked}
                onClick={() => void action('logout')}
              >
                退出登录
              </ActionButton>
            </div>
          </>
        )}
        {(error || view.warning) && (
          <p className="account-message warning" role="status">
            {error || view.warning}
          </p>
        )}
      </div>
      {conflicts && account && (
        <Suspense fallback={null}>
          <ConflictCenter open onOpenChange={setConflicts} />
        </Suspense>
      )}
    </>
  );
}

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useSignals } from '@preact/signals-react/runtime';
import BaseSelect from '@/shared/components/base/BaseSelect';
import BaseDialog from '@/shared/components/base/BaseDialog';
import DialogLayout from '@/shared/components/base/DialogLayout';
import { ActionButton, AsyncAction } from '@/shared/components/base/Actions';
import { accountStorage } from '@/shared/storage/account';
import { requireAccount } from '../auth/edit-access';
import AccountPanel from '../auth/AccountPanel';
import { getSyncPreference, setSyncPreference } from '../sync/preferences';
import { backupDesktop } from './desktop-backup';
import { settingsOpen, settingsPage, settingsSection } from './settings-state';
import './SettingsDialog.css';

const JsonImportDialog = lazy(() => import('../sync/JsonImportDialog'));
const menus = [
  { id: 'account', name: '账号与同步', icon: 'User' },
  { id: 'general', name: '常规设置', icon: 'Setting' },
  { id: 'backup', name: '备份与恢复', icon: 'Folder' },
] as const;

export default function SettingsDialog() {
  useSignals();
  const section = settingsSection.value;
  const key = 'duoyu-layout-' + settingsPage.value;
  const [glass, setGlass] = useState('real');
  const [layout, setLayout] = useState(() =>
    accountStorage.getItem(key) === 'auto' ? 'auto' : 'free',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    function refresh() {
      setLayout(accountStorage.getItem(key) === 'auto' ? 'auto' : 'free');
      void getSyncPreference('glassMode')
        .then((value) => {
          if (live && !lock.current) setGlass(String(value || 'real'));
        })
        .catch(() => {
          if (live) setError('读取设置失败，请重新打开设置');
        });
    }
    refresh();
    window.addEventListener('duoyu-sync-preferences', refresh);
    return () => {
      live = false;
      window.removeEventListener('duoyu-sync-preferences', refresh);
    };
  }, [key]);
  async function run(task: () => Promise<unknown>, success = '') {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await task();
      setMessage(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
      throw e;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function change(task: () => Promise<unknown>) {
    if (requireAccount()) void run(task).catch(() => {});
  }
  return (
    <>
      <BaseDialog
        open={settingsOpen.value}
        onOpenChange={(next) => {
          settingsOpen.value = next;
        }}
        title="设置"
        width={720}
        drawer
        solid
        closeButton
      >
        <DialogLayout
          menus={menus}
          label="设置分类"
          value={section}
          onValueChange={(next) => {
            settingsSection.value = next;
            setMessage('');
            setError('');
          }}
        >
          <div className="settings-content">
            <h3>{menus.find((menu) => menu.id === section)?.name}</h3>
            {section === 'account' ? (
              <AccountPanel />
            ) : section === 'general' ? (
              <>
                <div className="setting-row">
                  <div>
                    <strong>当前页面布局</strong>
                    <p>选择图标和组件的排列方式</p>
                  </div>
                  <BaseSelect
                    label="当前页面布局"
                    value={layout}
                    disabled={busy}
                    options={[
                      { value: 'free', label: '自由布局' },
                      { value: 'auto', label: '自动布局' },
                    ]}
                    onValueChange={(next) =>
                      change(async () => {
                        accountStorage.setItem(key, next);
                        setLayout(next);
                        window.dispatchEvent(
                          new Event('duoyu-sync-preferences'),
                        );
                      })
                    }
                  />
                </div>
                <div className="setting-row">
                  <div>
                    <strong>玻璃效果</strong>
                    <p>调整桌面图标和组件的材质</p>
                  </div>
                  <BaseSelect
                    label="玻璃效果"
                    value={glass}
                    disabled={busy}
                    options={[
                      { value: 'real', label: '真实' },
                      { value: 'natural', label: '自然' },
                      { value: 'soft', label: '柔和' },
                    ]}
                    onValueChange={(next) =>
                      change(async () => {
                        await setSyncPreference('glassMode', next);
                        setGlass(next);
                      })
                    }
                  />
                </div>
              </>
            ) : (
              <>
                <div className="setting-row">
                  <div>
                    <strong>备份桌面</strong>
                    <p>导出网址、文件夹、组件、便签、壁纸及设置</p>
                  </div>
                  <AsyncAction
                    aria-label="导出备份"
                    onAction={() => run(backupDesktop, '备份文件已生成')}
                    pendingLabel="正在备份…"
                    successLabel="已导出"
                    errorLabel="重新导出"
                  >
                    导出备份
                  </AsyncAction>
                </div>
                <div className="setting-row">
                  <div>
                    <strong>恢复备份</strong>
                    <p>选择 JSON 文件，预览后确认导入</p>
                  </div>
                  <ActionButton
                    disabled={busy}
                    onClick={() => {
                      if (requireAccount()) setImportOpen(true);
                    }}
                  >
                    导入备份
                  </ActionButton>
                </div>
              </>
            )}
            {message && (
              <p className="status" role="status">
                {message}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
        </DialogLayout>
      </BaseDialog>
      {importOpen && (
        <Suspense fallback={null}>
          <JsonImportDialog open onOpenChange={setImportOpen} />
        </Suspense>
      )}
    </>
  );
}

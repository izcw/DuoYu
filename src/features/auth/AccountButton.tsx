import { preloadSettings } from '../desktop/DesktopDialogs';
import { Avatar, useAccountSession } from './AccountSession';
import { openSettings } from '../desktop/settings-state';
import './AccountButton.css';

export default function AccountButton() {
  const { view } = useAccountSession();
  return (
    <button
      type="button"
      aria-label={view.account ? '我的账号' : '登录多鱼账号'}
      title={view.account?.name || '登录多鱼账号'}
      className="account-entry"
      onPointerEnter={preloadSettings}
      onFocus={preloadSettings}
      onClick={(event) => {
        event.stopPropagation();
        openSettings('account');
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <Avatar />
    </button>
  );
}

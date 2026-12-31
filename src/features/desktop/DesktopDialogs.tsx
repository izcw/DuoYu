import { useSignals } from '@preact/signals-react/runtime';
import { deferredDialog } from '@/shared/components/base/deferredDialog';
import { loginPromptOpen } from '../auth/edit-access';
import { settingsOpen } from './settings-state';

const Login = deferredDialog(
  () => import('../auth/EditLoginDialog'),
  () => {
    loginPromptOpen.value = false;
  },
);
const Settings = deferredDialog(
  () => import('./SettingsDialog'),
  () => {
    settingsOpen.value = false;
  },
);

export const preloadSettings = Settings.preload;
export default function DesktopDialogs() {
  useSignals();
  return (
    <>
      {settingsOpen.value && <Settings />}
      {loginPromptOpen.value && <Login />}
    </>
  );
}

import '../../styles/main.css';
import { AccountSession } from '../../features/auth/AccountSession';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { AUTH_SESSION_KEY, type Account } from '../../features/auth/config';
import {
  ACCOUNT_STORAGE_KEY,
  accountKey,
  activeAccountKey,
  pageAccountKey,
} from '../../shared/storage/account';
import { database } from '../../shared/storage/database';
import { loadGuestTemplate } from '../../features/sync/guest-template';
import App from './App';
import { printConsoleBanner } from '../../shared/console-banner';
import { loadGlassMode } from '../../features/desktop/glass/preferences';
import { recoverMemoDrafts } from '../../features/memo/memo-recovery';

async function bootstrap() {
  if (pageAccountKey) {
    // A persisted database name alone is not a signed-in session.
    const session = (await browser.storage.session.get(AUTH_SESSION_KEY))[
      AUTH_SESSION_KEY
    ] as { account?: Account } | undefined;
    const account =
      session?.account ??
      (
        await browser.runtime
          .sendMessage({ type: 'duoyu-auth', action: 'status' })
          .catch(() => null)
      )?.view?.account;
    const owner = account ? await accountKey(account) : '';
    // A different tab may have changed users while the session was resolving.
    if (activeAccountKey() !== pageAccountKey) {
      location.reload();
      return;
    }
    if (owner !== pageAccountKey) {
      localStorage.setItem(ACCOUNT_STORAGE_KEY, owner);
      location.reload();
      return;
    }
  } else {
    void loadGuestTemplate();
    window.addEventListener('online', loadGuestTemplate);
  }
  // Open the verified account's database in parallel with the initial render.
  // Individual readers still handle their own failures and offline fallbacks.
  void database.open().catch(() => {});
  const [mode] = await Promise.all([
    loadGlassMode(),
    pageAccountKey ? recoverMemoDrafts().catch(() => {}) : undefined,
  ]);
  if (activeAccountKey() !== pageAccountKey) {
    location.reload();
    return;
  }
  document.documentElement.dataset.glassMode = mode;
  createRoot(document.getElementById('app')!).render(
    <AccountSession>
      <App />
    </AccountSession>,
  );
  printConsoleBanner();
  // Rendering the account-scoped local database must never wait for network
  // authentication, queued uploads, or remote wallpaper downloads. Account
  // changes still go through initializeCloud's checked reload boundary.
  requestAnimationFrame(() => {
    setTimeout(() => {
      void import('../../features/sync/client')
        .then(({ initializeCloud }) => initializeCloud())
        .catch(() => {});
    }, 0);
  });
}

void bootstrap();

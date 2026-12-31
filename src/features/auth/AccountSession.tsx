import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { browser } from 'wxt/browser';
import { AUTH_SESSION_KEY, type AuthView } from './config';

type Action = 'status' | 'login' | 'logout';
const AccountContext = createContext<{
  view: AuthView;
  busy: boolean;
  error: string;
  action: (name: Action) => Promise<void>;
} | null>(null);
export function useAccountSession() {
  const session = useContext(AccountContext);
  if (!session) throw Error('Missing account provider');
  return session;
}

// The home button, settings and guest prompt share one listener and one status request.
export function AccountSession({ children }: { children: ReactNode }) {
  const [view, setView] = useState<AuthView>({ account: null });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const revision = useRef(0);
  const action = useCallback(async (name: Action) => {
    if (pending.current) return;
    const id = ++revision.current;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await browser.runtime.sendMessage({
        type: 'duoyu-auth',
        action: name,
      });
      if (id !== revision.current) return;
      if (result?.error) setError(result.error);
      else if (result?.view) setView(result.view);
      else setError('登录服务未响应，请重新加载扩展');
    } catch {
      if (id === revision.current) setError('登录服务未响应，请重新加载扩展');
    } finally {
      if (id === revision.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, []);
  useEffect(() => {
    function sync(changes: Record<string, { newValue?: unknown }>) {
      if (!(AUTH_SESSION_KEY in changes)) return;
      revision.current++;
      pending.current = false;
      setBusy(false);
      setError('');
      const session = changes[AUTH_SESSION_KEY]?.newValue as
        { account?: AuthView['account'] } | undefined;
      setView({ account: session?.account ?? null });
    }
    function refresh() {
      if (document.visibilityState === 'visible') void action('status');
    }
    browser.storage.session.onChanged.addListener(sync);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, 60000);
    void action('status');
    return () => {
      revision.current++;
      pending.current = false;
      clearInterval(timer);
      browser.storage.session.onChanged.removeListener(sync);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [action]);
  return (
    <AccountContext.Provider value={{ view, busy, error, action }}>
      {children}
    </AccountContext.Provider>
  );
}

export function Avatar({
  className,
  alt = '',
}: {
  className?: string;
  alt?: string;
}) {
  const { view } = useAccountSession();
  const [failed, setFailed] = useState('');
  const image = view.account?.picture;
  return (
    <img
      className={className}
      data-fallback={!image || failed === image ? '' : undefined}
      src={image && image !== failed ? image : '/images/user.png'}
      alt={alt}
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setFailed(image || '')}
    />
  );
}

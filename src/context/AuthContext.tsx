import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AuthStatus } from '../../shared/types';
import { ApiError, authApi } from '../api';
import { clearLocalReadingCache } from '../cache/localStore';
import { isNativeApp, notifyNativeAuthInvalidated } from '../nativeBridge';

/**
 * A small last-known-good snapshot lets the installed PWA keep showing its
 * cached shelf when the server is temporarily unreachable. It is removed on
 * logout, session expiry and any online "not authenticated" response. The API
 * remains the source of truth, so this never grants server access.
 */
const AUTH_SNAPSHOT_KEY = 'goread.auth.cache.v1';

interface AuthContextValue {
  status: AuthStatus | null;
  loading: boolean;
  error: string | null;
  /** Submit the shared access passphrase (no username or account involved). */
  verify: (passphrase: string) => Promise<void>;
  /** First-run: set the shared access passphrase. */
  setup: (passphrase: string) => Promise<void>;
  /** End this browser's verification session. */
  endVerification: () => Promise<void>;
  retry: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readSnapshot(): AuthStatus | null {
  try {
    const raw = localStorage.getItem(AUTH_SNAPSHOT_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<AuthStatus>;
    if (value && value.authEnabled === true && value.configured === true && value.authenticated === true) {
      return {
        authEnabled: true,
        configured: true,
        authenticated: true,
        setupRequired: false,
      };
    }
  } catch {
    // Corrupt or unavailable storage: treat it as no snapshot.
  }
  return null;
}

function rememberAuthenticated(status: AuthStatus): void {
  try {
    if (status.authEnabled && status.authenticated) {
      localStorage.setItem(AUTH_SNAPSHOT_KEY, JSON.stringify(status));
    } else if (status.authEnabled) {
      localStorage.removeItem(AUTH_SNAPSHOT_KEY);
    }
  } catch {
    // Offline access is best-effort when storage is unavailable.
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return '无法连接到服务器，请稍后重试。';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<AuthStatus | null>(null);
  const requestSeq = useRef(0);
  const endingRef = useRef(false);

  const checkStatus = useCallback(
    async (options: { initial?: boolean; notifyNative?: boolean } = {}) => {
      const seq = ++requestSeq.current;
      if (options.initial) {
        setLoading(true);
        setError(null);
      }
      try {
        const next = await authApi.status();
        if (seq !== requestSeq.current) return;
        rememberAuthenticated(next);
        if (next.authEnabled && !next.authenticated) {
          void clearLocalReadingCache();
          if (options.notifyNative && isNativeApp()) notifyNativeAuthInvalidated('expired');
        }
        statusRef.current = next;
        setStatus(next);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        const offline = err instanceof ApiError && (err.status === 0 || err.code === 'NETWORK_ERROR');
        if (options.initial && offline) {
          const snapshot = readSnapshot();
          if (snapshot) {
            statusRef.current = snapshot;
            setStatus(snapshot);
            setError(null);
            setLoading(false);
            return;
          }
        }
        if (options.initial) {
          setError(describeError(err));
          setLoading(false);
        }
        // A failed silent refresh (e.g. temporarily offline) must not end an
        // already-verified reader's access.
      }
    },
    [],
  );

  useEffect(() => {
    void checkStatus({ initial: true, notifyNative: true });
    return () => {
      requestSeq.current += 1;
    };
  }, [checkStatus]);

  useEffect(() => {
    const onAuthRequired = () => {
      void checkStatus({ notifyNative: true });
    };
    window.addEventListener('goread:auth-required', onAuthRequired);
    return () => window.removeEventListener('goread:auth-required', onAuthRequired);
  }, [checkStatus]);

  const activeVerification = Boolean(status?.authEnabled && status.authenticated);
  useEffect(() => {
    if (!activeVerification) return;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void checkStatus({ notifyNative: true });
    };
    const timer = window.setInterval(refreshIfVisible, 45_000);
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [activeVerification, checkStatus]);

  const applyAfterCredentialChange = useCallback((next: AuthStatus, authEnabledFromReply: boolean) => {
    if (authEnabledFromReply && !next.authenticated) {
      throw new ApiError(
        503,
        'SESSION_NOT_SAVED',
        '校验已通过，但浏览器没有保存状态。请允许本站使用 Cookie 后重试。',
      );
    }
    requestSeq.current += 1;
    rememberAuthenticated(next);
    statusRef.current = next;
    setStatus(next);
    setError(null);
    setLoading(false);
  }, []);

  const verify = useCallback(
    async (passphrase: string) => {
      const reply = await authApi.verify(passphrase);
      const next = await authApi.status();
      applyAfterCredentialChange(next, reply.authEnabled);
    },
    [applyAfterCredentialChange],
  );

  const setup = useCallback(
    async (passphrase: string) => {
      await authApi.setup(passphrase);
      const next = await authApi.status();
      applyAfterCredentialChange(next, true);
    },
    [applyAfterCredentialChange],
  );

  const endVerification = useCallback(async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    try {
      await authApi.logout();
      requestSeq.current += 1;
      try {
        localStorage.removeItem(AUTH_SNAPSHOT_KEY);
      } catch {
        // Storage can be unavailable; the server session is still revoked.
      }
      await clearLocalReadingCache();
      const previous = statusRef.current;
      const next: AuthStatus = {
        authEnabled: previous?.authEnabled ?? true,
        configured: previous?.configured ?? true,
        authenticated: false,
        setupRequired: false,
      };
      statusRef.current = next;
      setStatus(next);
      if (isNativeApp()) notifyNativeAuthInvalidated('logout');
    } finally {
      endingRef.current = false;
    }
  }, []);

  const retry = useCallback(async () => {
    await checkStatus({ initial: true, notifyNative: true });
  }, [checkStatus]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, loading, error, verify, setup, endVerification, retry }),
    [status, loading, error, verify, setup, endVerification, retry],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

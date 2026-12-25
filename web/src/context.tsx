import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import type { AuthStatus } from './types';

interface ToastItem {
  id: number;
  message: string;
  error: boolean;
  leaving?: boolean;
}

interface ToastContextValue {
  toast: (message: string, isError?: boolean) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const remove = useCallback((id: number) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, leaving: true } : item)));
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
    }, 220);
  }, []);

  const toast = useCallback((message: string, isError = false) => {
    const id = ++seq.current;
    setItems((current) => [...current.slice(-4), { id, message, error: isError }]);
    window.setTimeout(() => remove(id), 3400);
  }, [remove]);

  const value = useMemo(() => ({ toast }), [toast]);
  const root = document.getElementById('toast-root');
  return (
    <ToastContext.Provider value={value}>
      {children}
      {root
        ? createPortal(
            items.map((item) => (
              <div
                key={item.id}
                className={'toast' + (item.error ? ' err' : '')}
                role={item.error ? 'alert' : 'status'}
                style={item.leaving ? { opacity: 0, transform: 'translateY(6px)' } : undefined}
              >
                {item.message}
              </div>
            )),
            root,
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside ToastProvider');
  return value;
}

interface AuthContextValue {
  auth: AuthStatus | null;
  setAuth: (auth: AuthStatus | null) => void;
  reloadAuth: () => Promise<void>;
  logout: () => Promise<void>;
  onUnauthorized: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  auth,
  setAuth,
  children,
}: {
  auth: AuthStatus | null;
  setAuth: (auth: AuthStatus | null) => void;
  children: ReactNode;
}) {
  const reloadAuth = useCallback(async () => {
    try {
      const next = await api<AuthStatus>('/api/auth/status');
      setAuth(next);
    } catch {
      setAuth({ authenticated: false, needs_setup: false });
    }
  }, [setAuth]);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Session may already be gone.
    }
    try {
      const next = await api<AuthStatus>('/api/auth/status');
      setAuth(next);
    } catch {
      setAuth({ authenticated: false, needs_setup: false });
    }
  }, [setAuth]);

  const onUnauthorized = useCallback(() => {
    void reloadAuth();
  }, [reloadAuth]);

  const value = useMemo<AuthContextValue>(
    () => ({ auth, setAuth, reloadAuth, logout, onUnauthorized }),
    [auth, setAuth, reloadAuth, logout, onUnauthorized],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

type DeleteKind = 'monitors' | 'channels' | 'pages';

interface DeletionsContextValue {
  pending: Record<DeleteKind, Set<number>>;
  markPending: (kind: DeleteKind, id: number) => void;
  clearPending: (kind: DeleteKind, id: number) => void;
  isPending: (kind: DeleteKind, id: number) => boolean;
}

const DeletionsContext = createContext<DeletionsContextValue | null>(null);

export function DeletionsProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const sets = useRef<Record<DeleteKind, Set<number>>>({
    monitors: new Set(),
    channels: new Set(),
    pages: new Set(),
  });

  const markPending = useCallback((kind: DeleteKind, id: number) => {
    sets.current[kind].add(id);
    setVersion((v) => v + 1);
  }, []);
  const clearPending = useCallback((kind: DeleteKind, id: number) => {
    sets.current[kind].delete(id);
    setVersion((v) => v + 1);
  }, []);
  const isPending = useCallback((kind: DeleteKind, id: number) => sets.current[kind].has(id), []);

  const value = useMemo<DeletionsContextValue>(
    () => ({ pending: sets.current, markPending, clearPending, isPending }),
    // version invalidates consumers when a pending set changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, markPending, clearPending, isPending],
  );
  return <DeletionsContext.Provider value={value}>{children}</DeletionsContext.Provider>;
}

export function useDeletions(): DeletionsContextValue {
  const value = useContext(DeletionsContext);
  if (!value) throw new Error('useDeletions must be used inside DeletionsProvider');
  return value;
}

interface DataRevisionContextValue {
  revision: number;
  bumpRevision: () => void;
}

const DataRevisionContext = createContext<DataRevisionContextValue | null>(null);

export function DataRevisionProvider({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const bumpRevision = useCallback(() => setRevision((v) => v + 1), []);
  const value = useMemo(() => ({ revision, bumpRevision }), [revision, bumpRevision]);
  return <DataRevisionContext.Provider value={value}>{children}</DataRevisionContext.Provider>;
}

export function useDataRevision(): DataRevisionContextValue {
  const value = useContext(DataRevisionContext);
  if (!value) throw new Error('useDataRevision must be used inside DataRevisionProvider');
  return value;
}

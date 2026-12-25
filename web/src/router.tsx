import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface AppLocation {
  pathname: string;
  search: string;
  hash: string;
  state: any;
  key: number;
}

interface NavigateOptions {
  replace?: boolean;
  state?: Record<string, unknown>;
  preserveScroll?: boolean;
  modal?: boolean;
  fallback?: string;
}

interface RouterValue {
  location: AppLocation;
  path: string;
  parts: string[];
  query: URLSearchParams;
  navigate: (to: string, options?: NavigateOptions) => void;
  closeModal: (fallback?: string) => void;
}

const RouterContext = createContext<RouterValue | null>(null);

export function canonicalPath(path: string): string {
  let p = path || '/';
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

export function parseParts(pathname: string): string[] {
  return canonicalPath(pathname)
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

export function isAppPath(path: string): boolean {
  const p = canonicalPath(path);
  return (
    p === '/' ||
    p === '/incidents' ||
    p === '/monitors' ||
    p.startsWith('/monitors/') ||
    p === '/notifications' ||
    p.startsWith('/notifications/') ||
    p === '/status-pages' ||
    p.startsWith('/status-pages/') ||
    p === '/settings' ||
    p.startsWith('/settings/')
  );
}

export function isPublicPath(pathname: string): boolean {
  return pathname.startsWith('/status/') || pathname.startsWith('/s/');
}

function currentLocation(): AppLocation {
  return {
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    state: window.history.state,
    key: 0,
  };
}

function migrateLegacyHash(): boolean {
  const h = window.location.hash;
  if (!h || h.indexOf('#/') !== 0) return false;
  const legacy = new URL(h.slice(1), window.location.origin);
  window.history.replaceState({ buptime: true }, '', legacy.pathname + legacy.search);
  return true;
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState<AppLocation>(() => {
    migrateLegacyHash();
    return currentLocation();
  });
  const [keyCounter, setKeyCounter] = useState(1);

  const sync = useCallback(() => {
    setKeyCounter((k) => k + 1);
    setLocation(currentLocation());
  }, []);

  useEffect(() => {
    const onPop = () => {
      const hs = window.history.state;
      const y = hs && typeof hs.scrollY === 'number' ? hs.scrollY : 0;
      sync();
      requestAnimationFrame(() => window.scrollTo(0, y));
    };
    const onHash = () => {
      if (migrateLegacyHash()) {
        window.history.replaceState({ buptime: true, scrollY: 0 }, '', window.location.pathname + window.location.search);
        sync();
      }
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onHash);
    };
  }, [sync]);

  const navigate = useCallback((to: string, options: NavigateOptions = {}) => {
    const target = new URL(to, window.location.origin);
    if (target.origin !== window.location.origin) {
      window.location.href = to;
      return;
    }
    const next = target.pathname + target.search + target.hash;
    const cur = window.location.pathname + window.location.search + window.location.hash;
    if (next === cur) {
      sync();
      return;
    }
    const previousState = window.history.state || {};
    const scrollY = window.scrollY || window.pageYOffset || 0;
    if (!options.replace && !previousState.buptimeModal && !options.modal) {
      try {
        window.history.replaceState(
          { ...previousState, buptime: true, scrollY },
          '',
          window.location.pathname + window.location.search + window.location.hash,
        );
      } catch {
        // Ignore history failures.
      }
    }
    if (options.replace) {
      const state = options.modal
        ? { buptime: true, buptimeModal: true, fallback: options.fallback, scrollY: options.preserveScroll ? scrollY : 0, ...(options.state || {}) }
        : { buptime: true, scrollY: options.preserveScroll ? scrollY : 0, ...(options.state || {}) };
      window.history.replaceState(state, '', next);
    } else {
      const state = options.modal
        ? { buptime: true, buptimeModal: true, fallback: options.fallback, scrollY: 0, ...(options.state || {}) }
        : { buptime: true, scrollY: options.modal ? scrollY : 0, ...(options.state || {}) };
      window.history.pushState(state, '', next);
    }
    setKeyCounter((k) => k + 1);
    setLocation({
      ...currentLocation(),
      key: keyCounter + 1,
    });
    if (!options.replace && !options.modal && !options.preserveScroll) {
      window.scrollTo(0, 0);
    }
  }, [keyCounter, sync]);

  const closeModal = useCallback((fallback?: string) => {
    const hs = window.history.state;
    if (hs && hs.buptimeModal && window.history.length > 1) {
      window.history.back();
    } else {
      const target = fallback || fallbackForPath(window.location.pathname);
      navigate(target, { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!target || (target.target && target.target !== '_self') || target.hasAttribute('download')) return;
      const url = new URL(target.href, window.location.href);
      if (url.origin !== window.location.origin || !isAppPath(url.pathname)) return;
      e.preventDefault();
      navigate(url.pathname + url.search + url.hash);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [navigate]);

  const value = useMemo<RouterValue>(() => {
    const path = canonicalPath(location.pathname);
    return {
      location,
      path,
      parts: parseParts(location.pathname),
      query: new URLSearchParams(location.search || ''),
      navigate,
      closeModal,
    };
  }, [location, navigate, closeModal]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function fallbackForPath(path: string): string {
  const clean = canonicalPath(path);
  if (/^\/monitors\/[^/]+\/edit$/.test(clean)) return clean.replace(/\/edit$/, '');
  if (clean === '/monitors/new') return '/monitors';
  if (clean.indexOf('/notifications/') === 0) return '/notifications';
  if (clean.indexOf('/status-pages/') === 0) return '/status-pages';
  return '/monitors';
}

export function useRouter(): RouterValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error('useRouter must be used inside RouterProvider');
  return value;
}

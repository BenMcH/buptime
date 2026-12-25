import { Component, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { api, errorMessage } from './api';
import { useAuth } from './context';
import { useMeta } from './hooks';
import { isPublicPath, useRouter } from './router';
import type { AuthStatus } from './types';
import { AuthScreen } from './components/AuthScreen';
import { Shell } from './components/Shell';
import { BrandMark } from './components/Icons';
import { MonitorFormModal } from './components/MonitorFormModal';
import { ChannelFormModal } from './components/ChannelFormModal';
import { StatusPageFormModal } from './components/StatusPageFormModal';
import { DashboardPage } from './pages/DashboardPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { MonitorDetailPage } from './pages/MonitorDetailPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { StatusPagesPage } from './pages/StatusPagesPage';
import { SettingsPage } from './pages/SettingsPage';
import { PublicStatusPage } from './pages/PublicStatusPage';

export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('buptime UI error', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="auth-wrap">
          <div className="auth-card glass">
            <div className="auth-brand">
              <BrandMark />
            </div>
            <h1 className="auth-title">Something went wrong</h1>
            <p className="auth-sub">The interface hit an unexpected error. Reload to try again.</p>
            <div className="form-error">{this.state.error.message}</div>
            <button className="btn primary" type="button" style={{ width: '100%' }} onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface AdminRoute {
  active: string;
  page: ReactNode;
  modal?: ReactNode;
  redirect?: string;
}

function resolveAdminRoute(
  parts: string[],
  query: URLSearchParams,
  path: string,
  navigate: (to: string, options?: { replace?: boolean; preserveScroll?: boolean }) => void,
): AdminRoute {
  const section = parts[0] || 'monitors';
  if (section === 'monitors') {
    if (parts.length === 1) {
      return { active: 'monitors', page: <DashboardPage /> };
    }
    if (parts.length === 2 && parts[1] === 'new') {
      const copyRaw = query.get('copy');
      const copyId = copyRaw && /^\d+$/.test(copyRaw) ? Number(copyRaw) : null;
      return {
        active: 'monitors',
        page: <DashboardPage />,
        modal: <MonitorFormModal monitorId={null} copyId={copyId} />,
      };
    }
    const id = Number(parts[1]);
    if (/^\d+$/.test(parts[1] || '') && id > 0) {
      const range = query.get('range') === '7d' ? '7d' : query.get('range') === '14d' ? '14d' : '24h';
      if (parts.length === 2) {
        return {
          active: 'monitors',
          page: <MonitorDetailPage key={`${id}:${range}`} id={id} />,
        };
      }
      if (parts.length === 3 && parts[2] === 'edit') {
        return {
          active: 'monitors',
          page: <MonitorDetailPage key={`${id}:${range}`} id={id} />,
          modal: <MonitorFormModal monitorId={id} copyId={null} />,
        };
      }
      return { active: 'monitors', page: null, redirect: `/monitors/${id}${location.search}` };
    }
    return { active: 'monitors', page: null, redirect: '/monitors' };
  }
  if (section === 'incidents') {
    if (parts.length === 1) return { active: 'incidents', page: <IncidentsPage /> };
    return { active: 'incidents', page: null, redirect: '/incidents' };
  }
  if (section === 'notifications') {
    if (parts.length === 1) return { active: 'notifications', page: <NotificationsPage /> };
    if (parts.length === 2 && parts[1] === 'new') {
      return {
        active: 'notifications',
        page: <NotificationsPage />,
        modal: <ChannelFormModal channelId={null} />,
      };
    }
    if (parts.length === 3 && parts[2] === 'edit' && /^\d+$/.test(parts[1] || '')) {
      return {
        active: 'notifications',
        page: <NotificationsPage />,
        modal: <ChannelFormModal channelId={Number(parts[1])} />,
      };
    }
    return { active: 'notifications', page: null, redirect: '/notifications' };
  }
  if (section === 'status-pages') {
    if (parts.length === 1) return { active: 'status-pages', page: <StatusPagesPage /> };
    if (parts.length === 2 && parts[1] === 'new') {
      return {
        active: 'status-pages',
        page: <StatusPagesPage />,
        modal: <StatusPageFormModal pageId={null} />,
      };
    }
    if (parts.length === 3 && parts[2] === 'edit' && /^\d+$/.test(parts[1] || '')) {
      return {
        active: 'status-pages',
        page: <StatusPagesPage />,
        modal: <StatusPageFormModal pageId={Number(parts[1])} />,
      };
    }
    return { active: 'status-pages', page: null, redirect: '/status-pages' };
  }
  if (section === 'settings') {
    if (parts.length === 1) return { active: 'settings', page: <SettingsPage /> };
    return { active: 'settings', page: null, redirect: '/settings' };
  }
  void path;
  void navigate;
  return { active: 'monitors', page: null, redirect: '/monitors' };
}

function PublicShell() {
  const { path } = useRouter();
  let slug = '';
  try {
    slug = decodeURIComponent(path.replace(/^\/s(tatus)?\//, '').split('/')[0] || '');
  } catch {
    slug = '';
  }
  return <PublicStatusPage slug={slug} />;
}

export function App() {
  const { path, parts, query, navigate } = useRouter();
  const { auth, setAuth } = useAuth();
  const [bootError, setBootError] = useState('');
  const publicRoute = isPublicPath(path);

  useEffect(() => {
    if (publicRoute || auth !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const next = await api<AuthStatus>('/api/auth/status');
        if (!cancelled) setAuth(next);
      } catch (err) {
        if (!cancelled) setBootError(errorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth, publicRoute, setAuth]);

  const route = useMemo(
    () => (auth?.authenticated && !publicRoute ? resolveAdminRoute(parts, query, path, navigate) : null),
    [auth?.authenticated, publicRoute, parts, query, path, navigate],
  );

  useEffect(() => {
    if (!route?.redirect) return;
    navigate(route.redirect, { replace: true });
  }, [route?.redirect, navigate]);

  useMeta('buptime — uptime monitor', 'Lightweight self-hosted uptime monitoring');

  if (publicRoute) return <PublicShell />;

  if (bootError) {
    return (
      <div className="auth-wrap">
        <div className="auth-card glass">
          <h1 className="auth-title">buptime</h1>
          <div className="form-error">Unable to reach server: {bootError}</div>
        </div>
      </div>
    );
  }

  if (auth === null) {
    return (
      <div className="auth-wrap">
        <div className="auth-card glass">
          <div className="auth-brand">
            <BrandMark />
          </div>
          <h1 className="auth-title">buptime</h1>
          <p className="auth-sub">Checking session…</p>
        </div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return <AuthScreen needsSetup={!!auth.needs_setup} />;
  }

  if (!route) return null;
  if (route.redirect) {
    return (
      <Shell active={route.active}>
        <div className="empty">
          <h3>Redirecting…</h3>
        </div>
      </Shell>
    );
  }

  return (
    <Shell active={route.active}>
      {route.page}
      {route.modal}
    </Shell>
  );
}

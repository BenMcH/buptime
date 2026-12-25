import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useDeletions, useToast } from '../context';
import { useMeta, usePolling } from '../hooks';
import { useRouter } from '../router';
import type { Monitor, StatusPage } from '../types';

export function StatusPagesPage() {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const { revision } = useDataRevision();
  const deletions = useDeletions();
  const pendingPages = deletions.pending.pages;
  const pendingMonitors = deletions.pending.monitors;

  useMeta('Status pages — buptime', 'Lightweight self-hosted uptime monitoring');

  const [pages, setPages] = useState<StatusPage[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const aliveRef = useRef(true);
  const loadedRef = useRef(false);
  const revisionRef = useRef(revision);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const [pgData, monData] = await Promise.all([
          api<{ status_pages: StatusPage[] }>('/api/status-pages', { signal }),
          api<{ monitors: Monitor[] }>('/api/monitors/options', { signal }),
        ]);
        if (!aliveRef.current) return;
        setPages((pgData.status_pages || []).filter((p) => !pendingPages.has(Number(p.id))));
        setMonitors((monData.monitors || []).filter((m) => !pendingMonitors.has(Number(m.id))));
        setError('');
        setSyncError('');
        setLoaded(true);
        loadedRef.current = true;
      } catch (err) {
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        if (!aliveRef.current) return;
        if (loadedRef.current) setSyncError(errorMessage(err));
        else {
          setError(errorMessage(err));
          setLoaded(true);
        }
      }
    },
    [onUnauthorized, pendingMonitors, pendingPages],
  );

  const refresh = usePolling(load, 20000);
  refreshRef.current = refresh;

  useEffect(() => {
    if (revisionRef.current !== revision) {
      revisionRef.current = revision;
      refresh();
    }
  }, [revision, refresh]);

  const deletePage = async (id: number) => {
    if (!window.confirm('Delete this status page?')) return;
    if (pendingPages.has(id)) return;
    deletions.markPending('pages', id);
    setPages((prev) => prev.filter((p) => Number(p.id) !== id));
    toast('Status page deleted');
    try {
      await api(`/api/status-pages/${id}`, { method: 'DELETE', keepalive: true });
      deletions.clearPending('pages', id);
      refreshRef.current();
    } catch (err) {
      deletions.clearPending('pages', id);
      if ((err as { status?: number }).status !== 404) toast('Delete failed: ' + errorMessage(err), true);
      refreshRef.current();
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Status pages</h1>
          <p className="subtitle">Public read-only pages served without authentication.</p>
        </div>
        <button
          className="btn primary"
          id="add-page-btn"
          type="button"
          onClick={() => navigate('/status-pages/new', { modal: true, fallback: '/status-pages' })}
        >
          + New status page
        </button>
      </div>
      {syncError ? (
        <p role="alert" className="form-error" data-sync-error>
          Refresh failed. Showing the last known result. {syncError}
        </p>
      ) : null}
      {!loaded ? (
        <div className="empty">
          <h3>Loading status pages…</h3>
        </div>
      ) : error ? (
        <div className="empty">
          <h3>Error</h3>
          <p>{error}</p>
        </div>
      ) : pages.length === 0 ? (
        <div className="empty">
          <h3>No status pages</h3>
          <p>Publish a responsive public page showing selected monitors and uptime bars.</p>
          <button className="btn primary" id="empty-page-btn" type="button" onClick={() => navigate('/status-pages/new', { modal: true, fallback: '/status-pages' })}>
            + New status page
          </button>
        </div>
      ) : (
        pages.map((p) => {
          const monitorCount = (p.monitor_ids || []).filter((mid) => !pendingMonitors.has(Number(mid))).length;
          void monitors;
          return (
            <div className="page-row" key={p.id}>
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 8 }}>
                  <strong>{p.title}</strong>
                  {p.visible ? <span className="pill up">visible</span> : <span className="pill pending">hidden</span>}
                  <span className="kind-badge">{p.slug}</span>
                </div>
                {p.description ? (
                  <div className="muted small" style={{ marginTop: 3 }}>
                    {p.description}
                  </div>
                ) : null}
                <div className="muted small mono" style={{ marginTop: 3 }}>
                  /status/{p.slug} · {monitorCount} monitor(s)
                </div>
              </div>
              <div className="row">
                <a className="btn sm" href={'/status/' + encodeURIComponent(p.slug)} target="_blank" rel="noopener">
                  View
                </a>
                <button
                  className="btn sm ghost"
                  data-action="edit"
                  data-id={p.id}
                  type="button"
                  onClick={() => navigate(`/status-pages/${p.id}/edit`, { modal: true, fallback: '/status-pages' })}
                >
                  Edit
                </button>
                <button
                  className="btn sm ghost"
                  data-action="delete"
                  data-id={p.id}
                  type="button"
                  onClick={() => void deletePage(Number(p.id))}
                >
                  Delete
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useDeletions, useToast } from '../context';
import { fmtTime, kindLabel } from '../format';
import { useMeta, usePolling } from '../hooks';
import { useRouter } from '../router';
import type { Channel, DeliveryJob, Monitor, NotificationEvent } from '../types';

export function NotificationsPage() {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const { revision } = useDataRevision();
  const deletions = useDeletions();
  const pendingChannels = deletions.pending.channels;
  const pendingMonitors = deletions.pending.monitors;

  useMeta('Notifications — buptime', 'Lightweight self-hosted uptime monitoring');

  const [channels, setChannels] = useState<Channel[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryJob[]>([]);
  const [events, setEvents] = useState<NotificationEvent[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [testing, setTesting] = useState<Set<number>>(new Set());
  const [retrying, setRetrying] = useState<Set<number>>(new Set());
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
        const [chData, evData, monData] = await Promise.all([
          api<{ channels: Channel[] }>('/api/notifications', { signal }),
          api<{ deliveries?: DeliveryJob[]; events?: NotificationEvent[] }>('/api/notifications/events?limit=50', { signal }),
          api<{ monitors: Monitor[] }>('/api/monitors/options', { signal }),
        ]);
        if (!aliveRef.current) return;
        setChannels((chData.channels || []).filter((c) => !pendingChannels.has(Number(c.id))));
        setDeliveries(evData.deliveries || []);
        setEvents((evData.events || []).filter((ev) => !pendingChannels.has(Number(ev.channel_id))));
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
    [onUnauthorized, pendingChannels, pendingMonitors],
  );

  const refresh = usePolling(load, 15000);
  refreshRef.current = refresh;

  useEffect(() => {
    if (revisionRef.current !== revision) {
      revisionRef.current = revision;
      refresh();
    }
  }, [revision, refresh]);

  const deleteChannel = async (id: number) => {
    if (!window.confirm('Delete this notification channel?')) return;
    if (pendingChannels.has(id)) return;
    deletions.markPending('channels', id);
    setChannels((prev) => prev.filter((c) => Number(c.id) !== id));
    setEvents((prev) => prev.filter((ev) => Number(ev.channel_id) !== id));
    toast('Channel deleted');
    try {
      await api(`/api/notifications/${id}`, { method: 'DELETE', keepalive: true });
      deletions.clearPending('channels', id);
      refreshRef.current();
    } catch (err) {
      deletions.clearPending('channels', id);
      if ((err as { status?: number }).status !== 404) toast('Delete failed: ' + errorMessage(err), true);
      refreshRef.current();
    }
  };

  const testChannel = async (id: number) => {
    if (testing.has(id)) return;
    setTesting((prev) => new Set(prev).add(id));
    try {
      const res = await api<{ ok: boolean; error?: string }>(`/api/notifications/${id}/test`, { method: 'POST' });
      if (res.ok) toast('Test notification sent');
      else toast('Test failed: ' + (res.error || 'unknown error'), true);
      refreshRef.current();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) {
        setTesting((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const retryJob = async (id: number) => {
    if (!window.confirm('Send this historical alert again using the current channel configuration?')) return;
    if (retrying.has(id)) return;
    setRetrying((prev) => new Set(prev).add(id));
    try {
      await api(`/api/notifications/retry?id=${id}`, { method: 'POST' });
      refreshRef.current();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) {
        setRetrying((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const chNames: Record<number, string> = {};
  for (const c of channels) chNames[Number(c.id)] = c.name;
  const monNames: Record<number, string> = {};
  for (const m of monitors) monNames[Number(m.id)] = m.name;

  const summarize = (ch: Channel) => {
    const cfg = ch.config || {};
    if (ch.kind === 'discord') {
      return (
        'Webhook ' +
        (cfg.webhook_url || '') +
        (cfg.username ? ' · as ' + cfg.username : '') +
        (cfg.embed ? ' · embed' : '')
      );
    }
    if (ch.kind === 'ntfy') return (cfg.server_url || '') + '/' + (cfg.topic || '') + ' · priority ' + (cfg.priority || 3);
    if (ch.kind === 'webhook') return (cfg.method || 'POST') + ' ' + (cfg.url || '');
    return '';
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p className="subtitle">Alert on state transitions through Discord, ntfy or a generic webhook.</p>
        </div>
        <button className="btn primary" id="add-channel-btn" type="button" onClick={() => navigate('/notifications/new', { modal: true, fallback: '/notifications' })}>
          + Add channel
        </button>
      </div>
      {syncError ? (
        <p role="alert" className="form-error" data-sync-error>
          Refresh failed. Showing the last known result. {syncError}
        </p>
      ) : null}
      {!loaded ? (
        <div className="empty">
          <h3>Loading notifications…</h3>
        </div>
      ) : error ? (
        <div className="empty">
          <h3>Error</h3>
          <p>{error}</p>
        </div>
      ) : (
        <>
          {channels.length === 0 ? (
            <div className="empty">
              <h3>No notification channels</h3>
              <p>Connect Discord, ntfy (first-class for homelab) or any webhook endpoint.</p>
              <button
                className="btn primary"
                id="empty-channel-btn"
                type="button"
                onClick={() => navigate('/notifications/new', { modal: true, fallback: '/notifications' })}
              >
                + Add channel
              </button>
            </div>
          ) : (
            channels.map((ch) => (
              <div className="channel-row" key={ch.id}>
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>{ch.name}</strong>
                    <span className="kind-badge">{ch.kind}</span>
                    {ch.enabled ? <span className="pill up">enabled</span> : <span className="pill pending">disabled</span>}
                  </div>
                  <div className="muted small mono" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                    {summarize(ch)}
                  </div>
                </div>
                <div className="row">
                  <button
                    className="btn sm"
                    data-action="test"
                    data-id={ch.id}
                    type="button"
                    disabled={testing.has(Number(ch.id))}
                    onClick={() => void testChannel(Number(ch.id))}
                  >
                    {testing.has(Number(ch.id)) ? 'Sending…' : 'Test'}
                  </button>
                  <button
                    className="btn sm ghost"
                    data-action="edit"
                    data-id={ch.id}
                    type="button"
                    onClick={() => navigate(`/notifications/${ch.id}/edit`, { modal: true, fallback: '/notifications' })}
                  >
                    Edit
                  </button>
                  <button
                    className="btn sm ghost"
                    data-action="delete"
                    data-id={ch.id}
                    type="button"
                    onClick={() => void deleteChannel(Number(ch.id))}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}

          {deliveries.length > 0 ? (
            <section className="card glass" style={{ marginTop: 20 }}>
              <h2 className="section-title">Delivery queue</h2>
              {deliveries.map((job) => {
                const label =
                  job.state === 'dead'
                    ? 'Failed'
                    : job.state === 'in_flight'
                      ? 'Sending'
                      : 'Scheduled ' + fmtTime(job.next_attempt_at);
                const canRetry =
                  job.state === 'dead' &&
                  monNames[Number(job.monitor_id)] &&
                  channels.some((ch) => Number(ch.id) === Number(job.channel_id) && ch.enabled);
                return (
                  <div className="channel-row" key={job.id}>
                    <div>
                      <strong>
                        {monNames[Number(job.monitor_id)] || 'Deleted monitor'} · {job.event} →{' '}
                        {chNames[Number(job.channel_id)] || 'Deleted channel'}
                      </strong>
                      <div className="muted small">
                        {fmtTime(job.event_ts)} · {label} · Attempts {job.attempts}
                        {job.last_error ? ' · ' + job.last_error : ''}
                      </div>
                    </div>
                    {canRetry ? (
                      <button
                        className="btn sm"
                        data-retry={job.id}
                        type="button"
                        disabled={retrying.has(Number(job.id))}
                        onClick={() => void retryJob(Number(job.id))}
                      >
                        {retrying.has(Number(job.id)) ? 'Retrying…' : 'Retry'}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </section>
          ) : null}

          <section className="card glass" style={{ marginTop: 20 }}>
            <h2 className="section-title">Recent delivery attempts</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Channel</th>
                    <th>Monitor</th>
                    <th>Event</th>
                    <th>Result</th>
                    <th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {events.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted">
                        No notification attempts logged yet.
                      </td>
                    </tr>
                  ) : (
                    events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="muted small">{fmtTime(ev.created_at)}</td>
                        <td className="small">{chNames[Number(ev.channel_id)] || '#' + ev.channel_id}</td>
                        <td className="small">
                          {ev.monitor_id ? monNames[Number(ev.monitor_id)] || '#' + ev.monitor_id : '—'}
                        </td>
                        <td>
                          <span className="pill badge">{ev.event}</span>
                        </td>
                        <td>{ev.ok ? <span className="pill up">sent</span> : <span className="pill down">failed</span>}</td>
                        <td className="small">{ev.error || ''}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

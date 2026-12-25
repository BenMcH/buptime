import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useToast } from '../context';
import { fmtTime } from '../format';
import { useMeta, usePolling } from '../hooks';
import type { SettingsResponse } from '../types';
import { StatusPill } from '../components/Icons';

const LOW_EFFECTS_KEY = 'buptime.low-effects.v1';

export function applyLowEffects(on: boolean): void {
  document.documentElement.classList.toggle('low-effects', !!on);
}

function loadLowEffects(): boolean {
  try {
    return localStorage.getItem(LOW_EFFECTS_KEY) === '1';
  } catch {
    return false;
  }
}

function saveLowEffects(on: boolean): void {
  try {
    localStorage.setItem(LOW_EFFECTS_KEY, on ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
  applyLowEffects(on);
}

export function SettingsPage() {
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  useMeta('Settings — buptime', 'Lightweight self-hosted uptime monitoring');

  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [retention, setRetention] = useState('');
  const [lowEffects, setLowEffects] = useState(loadLowEffects);
  const [saving, setSaving] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const aliveRef = useRef(true);
  const loadedRef = useRef(false);
  const retentionInitialized = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15000);
    return () => {
      aliveRef.current = false;
      window.clearInterval(timer);
    };
  }, []);

  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const s = await api<SettingsResponse>('/api/settings', { signal });
        if (!aliveRef.current) return;
        setSettings(s);
        if (!retentionInitialized.current) {
          retentionInitialized.current = true;
          setRetention(String(s.retention_days));
        }
        setError('');
        setSyncError('');
        loadedRef.current = true;
      } catch (err) {
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        if (!aliveRef.current) return;
        if (loadedRef.current) setSyncError(errorMessage(err));
        else setError(errorMessage(err));
      }
    },
    [onUnauthorized],
  );

  const refresh = usePolling(load, 10000);

  const saveRetention = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api('/api/settings', { method: 'PUT', body: { retention_days: Number(retention) } });
      toast('Retention updated');
      retentionInitialized.current = false;
      refresh();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) setSaving(false);
    }
  };

  const prune = async () => {
    if (pruning) return;
    setPruning(true);
    try {
      const res = await api<{ deleted: number; retention_days: number }>('/api/maintenance/prune', { method: 'POST' });
      toast(`Pruned ${res.deleted} heartbeats (keeping ${res.retention_days} days)`);
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) setPruning(false);
    }
  };

  if (!settings) {
    return (
      <div>
        <div className="page-head">
          <div>
            <h1>Settings</h1>
            <p className="subtitle">Retention, authentication and maintenance.</p>
          </div>
        </div>
        <div className="empty">
          <h3>{error ? 'Error' : 'Loading settings…'}</h3>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  const health = settings.scheduler || ({} as NonNullable<SettingsResponse['scheduler']>);
  const age = now - Number(health.last_tick_at || 0);
  const ready = age >= 0 && age <= 20;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="subtitle">Retention, authentication and maintenance.</p>
        </div>
      </div>
      {syncError ? (
        <p role="alert" className="form-error" data-sync-error>
          Refresh failed. Showing the last known result. {syncError}
        </p>
      ) : null}
      <section className="card glass">
        <h2 className="section-title">
          Scheduler <StatusPill status={ready ? 'up' : 'stale'} />
        </h2>
        <p>Last update {fmtTime(health.last_tick_at)}</p>
        {health.last_tick_at ? (
          <p className="muted">
            Probes in flight {health.probes_in_flight} / {health.probe_capacity}
            {Number(health.oldest_due_sec) >= 0 ? ' · Oldest overdue probe ' + health.oldest_due_sec + 's' : ''} · Notifications
            waiting {health.outbox_pending} · Delivering {health.outbox_in_flight} · Failed permanently {health.outbox_dead}
          </p>
        ) : null}
      </section>
      <section className="card glass">
        <h2 className="section-title">Heartbeat retention</h2>
        <p className="muted small">
          Raw heartbeats older than this are pruned automatically by the scheduler and during maintenance. Default is 14 days.
        </p>
        <form id="settings-form" className="row" style={{ alignItems: 'flex-end' }} onSubmit={saveRetention}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="st-days">Retention days</label>
            <input
              id="st-days"
              type="number"
              min={1}
              max={3650}
              required
              value={retention}
              onChange={(e) => setRetention(e.target.value)}
            />
          </div>
          <button className="btn primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </form>
      </section>
      <section className="card glass">
        <h2 className="section-title">Display</h2>
        <label className="checkbox-line">
          <input
            id="st-low-effects"
            type="checkbox"
            checked={lowEffects}
            onChange={(e) => {
              const on = e.target.checked;
              setLowEffects(on);
              saveLowEffects(on);
              toast(on ? 'Low effects enabled' : 'Low effects disabled');
            }}
          />{' '}
          Low effects mode
        </label>
        <p className="muted small" style={{ margin: '8px 0 0' }}>
          Reduces background motion, glow and blur for lower-power devices. Saved in this browser.
        </p>
      </section>
      <section className="card glass">
        <h2 className="section-title">Maintenance</h2>
        <p className="muted small">
          Run retention pruning immediately. The scheduler also prunes on startup and every few minutes.
        </p>
        <button className="btn" id="prune-btn" type="button" disabled={pruning} onClick={() => void prune()}>
          {pruning ? 'Pruning…' : 'Prune old data now'}
        </button>
      </section>
      <section className="card glass">
        <h2 className="section-title">About</h2>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="muted">Version</span>
          <span className="mono">{settings.version}</span>
        </div>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
          <span className="muted">Authentication mode</span>
          <span className="mono">{settings.auth_mode}</span>
        </div>
        {settings.auth_mode === 'env' ? (
          <p className="muted small" style={{ margin: '10px 0 0' }}>
            Password is supplied by <span className="mono">BUPTIME_ADMIN_PASSWORD</span>.
          </p>
        ) : null}
        <p className="muted small" style={{ margin: '10px 0 0' }}>
          buptime is a single-binary Blood application with an embedded-style PWA UI and SQLite (WAL) storage.
        </p>
      </section>
    </div>
  );
}

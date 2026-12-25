import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useDeletions, useToast } from '../context';
import {
  fmtMs,
  fmtPct,
  fmtRelative,
  kindLabel,
  monitorState,
  monitorTarget,
  type DashboardState,
} from '../format';
import { useMeta, usePolling } from '../hooks';
import { useRouter } from '../router';
import type { Channel, Monitor } from '../types';
import { Modal } from '../components/Modal';

const DASH_PREFS_KEY = 'buptime.dashboard.prefs.v1';
const DASH_FILTERS = ['all', 'down', 'up', 'pending', 'stale', 'paused'];
const DASH_SORTS = ['incident', 'name', 'latency', 'uptime24', 'next'];

interface DashPrefs {
  view: 'list' | 'cards' | 'wallboard';
  filter: string;
  sort: string;
  search: string;
}

function loadDashPrefs(): DashPrefs {
  let saved: any = {};
  try {
    const raw = localStorage.getItem(DASH_PREFS_KEY);
    if (raw) saved = JSON.parse(raw) || {};
  } catch {
    saved = {};
  }
  return {
    view: saved.view === 'cards' || saved.view === 'wallboard' ? saved.view : 'list',
    filter: DASH_FILTERS.includes(saved.filter) ? saved.filter : 'all',
    sort: DASH_SORTS.includes(saved.sort) ? saved.sort : 'incident',
    search: typeof saved.search === 'string' ? saved.search.slice(0, 120) : '',
  };
}

function saveDashPrefs(prefs: DashPrefs): void {
  try {
    localStorage.setItem(DASH_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors.
  }
}

function dashMeta(m: Monitor, st: DashboardState, now: number): string {
  const bits: string[] = [];
  if (!st.enabled) bits.push('Paused');
  else if (st.stale) bits.push('Stale');
  bits.push('checked ' + fmtRelative(m.last_checked_at));
  const interval = Number(m.interval_sec) > 0 ? Number(m.interval_sec) : 0;
  if (st.enabled) {
    const next = Number(m.next_check_at) || 0;
    if (st.stale && next > 0 && next <= now) bits.push('overdue ' + dashDuration(now - next));
    else if (next > now) bits.push('next ' + dashDuration(next - now));
  }
  if (interval > 0) bits.push('every ' + dashDuration(interval));
  return bits.join(' · ');
}

function dashDuration(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}

function sortDashMonitors(list: Monitor[], sort: string, now: number): Monitor[] {
  const rank: Record<string, number> = { down: 0, stale: 1, pending: 2, up: 3, paused: 4 };
  const byName = (a: Monitor, b: Monitor) =>
    String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) ||
    Number(a.id) - Number(b.id);
  const arr = list.slice();
  if (sort === 'incident') {
    arr.sort((a, b) => {
      const ra = rank[monitorState(a, now).key] ?? 5;
      const rb = rank[monitorState(b, now).key] ?? 5;
      return ra !== rb ? ra - rb : byName(a, b);
    });
  } else if (sort === 'name') {
    arr.sort(byName);
  } else if (sort === 'latency') {
    const val = (m: Monitor) => {
      const n = Number(m.last_latency_ms);
      return Number.isFinite(n) && n > 0 ? n : Infinity;
    };
    arr.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va === vb) return byName(a, b);
      if (va === Infinity) return 1;
      if (vb === Infinity) return -1;
      return vb - va;
    });
  } else if (sort === 'uptime24') {
    const val = (m: Monitor) => {
      const s = m.stats?.['24h'];
      if (!s || !(Number(s.samples) > 0)) return Infinity;
      const n = Number(s.uptime_pct);
      return Number.isFinite(n) ? n : Infinity;
    };
    arr.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va === vb) return byName(a, b);
      if (va === Infinity) return 1;
      if (vb === Infinity) return -1;
      return va - vb;
    });
  } else if (sort === 'next') {
    const val = (m: Monitor) => {
      const n = Number(m.next_check_at);
      return Number.isFinite(n) && n > 0 ? n : Infinity;
    };
    arr.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va === vb) return byName(a, b);
      if (va === Infinity) return 1;
      if (vb === Infinity) return -1;
      return va - vb;
    });
  }
  return arr;
}

function HourlyStrip({ stats }: { stats?: Monitor['stats'] }) {
  if (!stats || !(stats.up_hours || stats.down_hours)) return null;
  const paths = ['', '', ''];
  let failures = 0;
  let checked = 0;
  for (let i = 0; i < 24; i++) {
    const bit = 1 << i;
    const status = (stats.down_hours || 0) & bit ? 2 : (stats.up_hours || 0) & bit ? 1 : 0;
    if (status) checked++;
    if (status === 2) failures++;
    paths[status] += `M${70 - i * 3} 9v-${[2, 6, 9][status]}`;
  }
  const label = `Last 24 clock hours, newest at right. ${checked} with checks, ${failures} with failures.`;
  return (
    <svg role="img" aria-label={label} width="72" height="10" viewBox="0 0 72 10">
      <title>{label}</title>
      {paths.map((d, i) =>
        d ? <path key={i} stroke={['#836e73', '#48cda0', '#ff5573'][i]} strokeWidth="2" d={d} /> : null,
      )}
    </svg>
  );
}

interface CardProps {
  monitor: Monitor;
  state: DashboardState;
  now: number;
  selected: boolean;
  selectMode: boolean;
  menuOpen: boolean;
  checking: boolean;
  onToggleSelect: (id: number) => void;
  onOpenMenu: (id: number | null) => void;
  onAction: (action: 'view' | 'check' | 'edit' | 'duplicate' | 'delete', monitor: Monitor) => void;
}

function MonitorCard({
  monitor: m,
  state: st,
  now,
  selected,
  selectMode,
  menuOpen,
  checking,
  onToggleSelect,
  onOpenMenu,
  onAction,
}: CardProps) {
  const { navigate } = useRouter();
  const cardRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const s24 = m.stats?.['24h'] || { uptime_pct: 100, samples: 0 };
  const s7 = m.stats?.['7d'] || { uptime_pct: 100, samples: 0 };
  const canCheck = m.kind !== 'group' && m.kind !== 'push';
  const selectedState = selected;

  useEffect(() => {
    if (!menuOpen) return;
    const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch {
        first.focus();
      }
    }
    const onPointer = (ev: Event) => {
      const target = ev.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onOpenMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onOpenMenu(null);
        triggerRef.current?.focus();
      } else if (ev.key === 'Tab') {
        onOpenMenu(null);
      } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') || []);
        if (!items.length) return;
        ev.preventDefault();
        let idx = items.indexOf(document.activeElement as HTMLElement);
        if (idx === -1) idx = ev.key === 'ArrowDown' ? -1 : 0;
        idx = (idx + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        try {
          items[idx].focus({ preventScroll: true });
        } catch {
          items[idx].focus();
        }
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menuOpen, onOpenMenu]);

  const openDetails = () => {
    if (selectMode) {
      onToggleSelect(Number(m.id));
    } else {
      navigate('/monitors/' + m.id);
    }
  };

  return (
    <article
      ref={cardRef}
      className={
        'monitor-card glass dash-card st-' +
        st.key +
        (st.stale ? ' is-stale' : '') +
        (st.enabled ? '' : ' is-paused') +
        (selectedState ? ' is-selected' : '') +
        (menuOpen ? ' has-menu' : '')
      }
      data-monitor-card
      data-id={m.id}
      data-status={st.key}
      role={selectMode ? undefined : 'link'}
      tabIndex={selectMode ? undefined : 0}
      aria-label={selectMode ? m.name : 'View details for ' + m.name}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if ((e.target as Element).closest?.('button, a, input, select, textarea, label')) return;
        openDetails();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || selectMode) return;
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          openDetails();
        }
      }}
    >
      {selectMode ? (
        <label className="dash-select-box" title={'Select ' + m.name}>
          <input
            type="checkbox"
            data-action="select"
            data-id={m.id}
            aria-label={'Select ' + m.name}
            checked={selectedState}
            onChange={() => onToggleSelect(Number(m.id))}
          />
          <span className="dash-select-ui" aria-hidden="true" />
        </label>
      ) : null}
      <div className="mon-top">
        <div className="mon-main">
          <h3 className="mon-name">
            {m.name} <span className="kind-badge">{kindLabel(m.kind)}</span>
          </h3>
          <div className="mon-sub">
            <span className="mon-target">{monitorTarget(m)}</span>
            <span className="mon-meta">{dashMeta(m, st, now)}</span>
          </div>
        </div>
        <div className="mon-status">
          <div className="mon-signal">
            {!st.enabled ? (
              <span className="pill paused">PAUSED</span>
            ) : (
              <>
                <span className={`pill ${st.raw}`}>{st.raw === 'up' ? 'UP' : st.raw === 'down' ? 'DOWN' : 'PENDING'}</span>
                {st.stale ? <span className="pill stale-flag">STALE</span> : null}
              </>
            )}
            <HourlyStrip stats={m.stats} />
          </div>
        </div>
      </div>
      <div className="mon-metrics">
        <div className="metric">
          <div className="k">Latency</div>
          <div className="v">{fmtMs(m.last_latency_ms)}</div>
        </div>
        <div className="metric">
          <div className="k">Uptime 24h</div>
          <div className="v">{fmtPct(s24.uptime_pct, s24.samples)}</div>
        </div>
        <div className="metric">
          <div className="k">Uptime 7d</div>
          <div className="v">{fmtPct(s7.uptime_pct, s7.samples)}</div>
        </div>
      </div>
      <div className="mon-actions">
        <button
          type="button"
          className="btn sm ghost icon-btn"
          data-action="view"
          data-id={m.id}
          aria-label={'View details for ' + m.name}
          title="View details"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onAction('view', m);
          }}
        >
          <span className="ico" aria-hidden="true">
            ↗
          </span>
        </button>
        {canCheck ? (
          <button
            type="button"
            className="btn sm ghost icon-btn"
            data-action="check"
            data-id={m.id}
            aria-label={'Check now for ' + m.name}
            title="Check now"
            disabled={!st.enabled || checking}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onAction('check', m);
            }}
          >
            <span className="ico" aria-hidden="true">
              ↻
            </span>
          </button>
        ) : null}
        {!menuOpen ? (
          <button
            type="button"
            className="btn sm ghost icon-btn"
            data-action="edit"
            data-id={m.id}
            aria-label={'Edit ' + m.name}
            title="Edit"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onAction('edit', m);
            }}
          >
            <span className="ico" aria-hidden="true">
              ✎
            </span>
          </button>
        ) : null}
        <button
          type="button"
          ref={triggerRef}
          className="btn sm ghost icon-btn mon-more-btn"
          data-action="menu"
          data-id={m.id}
          aria-label={'More actions for ' + m.name}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="More actions"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenMenu(menuOpen ? null : Number(m.id));
          }}
        >
          <span className="ico" aria-hidden="true">
            ⋯
          </span>
        </button>
      </div>
      {menuOpen ? (
        <div className="mon-overflow-menu" role="menu" aria-label={'Actions for ' + (m.name || 'monitor')} ref={menuRef}>
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            data-action="edit"
            data-id={m.id}
            onClick={() => {
              onOpenMenu(null);
              onAction('edit', m);
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            data-action="duplicate"
            data-id={m.id}
            onClick={() => {
              onOpenMenu(null);
              onAction('duplicate', m);
            }}
          >
            Duplicate
          </button>
          <button
            type="button"
            className="menu-item danger"
            role="menuitem"
            data-action="delete"
            data-id={m.id}
            onClick={() => {
              onOpenMenu(null);
              onAction('delete', m);
            }}
          >
            Delete
          </button>
        </div>
      ) : null}
    </article>
  );
}

interface BulkResult {
  action: string;
  ok: Array<{ id: number; name: string }>;
  failed: Array<{ id: number; name: string; error: string }>;
  note?: string;
}

async function applyToSelection<T>(targets: T[], apply: (target: T) => Promise<void>): Promise<void> {
  let next = 0;
  async function worker() {
    while (next < targets.length) {
      const idx = next++;
      await apply(targets[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(targets.length, 4) }, () => worker()));
}

function BulkChannelsModal({
  targets,
  onClose,
  onAssigned,
}: {
  targets: Monitor[];
  onClose: () => void;
  onAssigned: (picked: number[], result: { ok: BulkResult['ok']; failed: BulkResult['failed'] }) => void;
}) {
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [onDown, setOnDown] = useState(true);
  const [onUp, setOnUp] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await api<{ channels: Channel[] }>('/api/notifications', { signal: controller.signal });
        setChannels(res.channels || []);
      } catch (err) {
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        setLoadError(errorMessage(err));
      }
    })();
    return () => controller.abort();
  }, [onUnauthorized]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busyRef.current || !channels) return;
    setError('');
    if (!picked.length) {
      setError('Choose at least one channel to add.');
      return;
    }
    if (!onDown && !onUp) {
      setError('Choose at least one trigger for newly added links.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    const ok: BulkResult['ok'] = [];
    const failed: BulkResult['failed'] = [];
    await applyToSelection(targets, async (m) => {
      const id = Number(m.id);
      try {
        const current = await api<{ notifications: Array<{ channel_id?: number; id?: number; on_down?: boolean; on_up?: boolean }> }>(
          `/api/monitors/${id}/notifications`,
        );
        const merged = new Map<number, { channel_id: number; on_down: boolean; on_up: boolean }>();
        for (const row of current.notifications || []) {
          const cid = Number(row.channel_id || row.id);
          if (!cid) continue;
          merged.set(cid, { channel_id: cid, on_down: !!row.on_down, on_up: !!row.on_up });
        }
        for (const cid of picked) {
          if (!merged.has(cid)) merged.set(cid, { channel_id: cid, on_down: onDown, on_up: onUp });
        }
        await api(`/api/monitors/${id}/notifications`, {
          method: 'PUT',
          body: { channels: Array.from(merged.values()) },
        });
        ok.push({ id, name: m.name });
      } catch (err) {
        failed.push({ id, name: m.name, error: errorMessage(err) });
      }
    });
    busyRef.current = false;
    setBusy(false);
    ok.sort((a, b) => a.id - b.id);
    failed.sort((a, b) => a.id - b.id);
    if (failed.length) {
      toast(`Assigned channels to ${ok.length} of ${targets.length}; ${failed.length} failed`, true);
    } else {
      toast(
        `Assigned ${picked.length} channel${picked.length === 1 ? '' : 's'} to ${ok.length} monitor${ok.length === 1 ? '' : 's'}`,
      );
    }
    onAssigned(picked, { ok, failed });
  };

  return (
    <Modal title="Assign notification channels" onClose={onClose}>
      {!channels ? (
        loadError ? (
          <>
            <div className="form-error" role="alert">
              Could not load channels: {loadError}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : (
          <p className="muted small">Loading channels…</p>
        )
      ) : (
        <form id="bulk-channels-form" onSubmit={submit}>
          <div className="bulk-scope-box">
            <strong>
              Scope: {targets.length} selected {targets.length === 1 ? 'monitor' : 'monitors'}
            </strong>
            <p className="muted small">
              Adds channel links only to these monitors. Existing links, down/up trigger choices and monitor settings are
              preserved; channels you do not choose here stay linked.
            </p>
            <ul className="bulk-scope-list">
              {targets.map((m) => (
                <li key={m.id}>{m.name}</li>
              ))}
            </ul>
          </div>
          <fieldset className="fieldset-plain">
            <legend>Channels to add</legend>
            <div className="notify-assoc bulk-channels-list">
              {channels.length === 0 ? (
                <p className="muted small">
                  No notification channels are configured yet. Create a channel on the Notifications page first.
                </p>
              ) : (
                channels.map((ch) => (
                  <label className="notify-assoc-row bulk-channel-row" key={ch.id}>
                    <input
                      type="checkbox"
                      className="bulk-ch"
                      value={ch.id}
                      checked={picked.includes(Number(ch.id))}
                      onChange={(e) => {
                        const id = Number(ch.id);
                        setPicked((current) =>
                          e.target.checked ? [...current, id] : current.filter((x) => x !== id),
                        );
                      }}
                    />
                    <span className="name">{ch.name}</span>
                    <span className="kind-badge">{kindLabel(ch.kind)}</span>
                    {!ch.enabled ? <span className="pill pending">disabled</span> : null}
                  </label>
                ))
              )}
            </div>
          </fieldset>
          <fieldset className="fieldset-plain">
            <legend>Triggers for newly added links</legend>
            <div className="row">
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  id="bulk-on-down"
                  checked={onDown}
                  onChange={(e) => setOnDown(e.target.checked)}
                />{' '}
                On down
              </label>
              <label className="checkbox-line">
                <input type="checkbox" id="bulk-on-up" checked={onUp} onChange={(e) => setOnUp(e.target.checked)} /> On up
              </label>
            </div>
            <span className="hint">Already-linked channels keep their existing trigger choices.</span>
          </fieldset>
          <div className="form-error" id="bulk-channels-error" role="alert" hidden={!error}>
            {error}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn ghost" id="bulk-channels-cancel" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={channels.length === 0 || busy}
              aria-busy={busy}
            >
              {busy ? 'Assigning…' : `Add channels to ${targets.length} ${targets.length === 1 ? 'monitor' : 'monitors'}`}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function DashboardPage() {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const { revision } = useDataRevision();
  const deletions = useDeletions();
  const pendingMonitorIds = deletions.pending.monitors;

  useMeta('Monitors — buptime', 'Lightweight self-hosted uptime monitoring');

  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [sync, setSync] = useState({ error: '', lastOk: 0 });
  const [prefs, setPrefsState] = useState<DashPrefs>(loadDashPrefs);
  const [selectMode, setSelectMode] = useState(false);
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [busyAction, setBusyAction] = useState('');
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [limit, setLimit] = useState(50);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [checking, setChecking] = useState<Set<number>>(new Set());
  const [bulkChannelsOpen, setBulkChannelsOpen] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const loadedRef = useRef(false);
  const monitorsRef = useRef<Monitor[]>([]);
  const sinceRef = useRef(0);
  const fullAtRef = useRef(0);
  const aliveRef = useRef(true);
  const revisionRef = useRef(revision);

  useEffect(() => {
    monitorsRef.current = monitors;
  }, [monitors]);

  useEffect(() => {
    aliveRef.current = true;
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15000);
    return () => {
      aliveRef.current = false;
      window.clearInterval(timer);
    };
  }, []);

  const setPrefs = (next: DashPrefs) => {
    setPrefsState(next);
    saveDashPrefs(next);
  };

  const load = useCallback(
    async (signal: AbortSignal) => {
      const incremental =
        loadedRef.current && sinceRef.current > 0 && Date.now() - fullAtRef.current < 60000;
      let data: any;
      try {
        data = await api('/api/dashboard' + (incremental ? '?since=' + sinceRef.current : ''), { signal });
        if (data.delta && loadedRef.current) {
          const byId = new Map<number, Monitor>();
          for (const m of monitorsRef.current) byId.set(Number(m.id), m);
          if (byId.size !== data.total || (data.monitors || []).some((m: Monitor) => !byId.has(Number(m.id)))) {
            data = await api('/api/dashboard', { signal });
          }
        }
      } catch (err) {
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        if (!aliveRef.current) return;
        setSync((prev) => ({ error: errorMessage(err), lastOk: prev.lastOk }));
        return;
      }
      if (!aliveRef.current) return;
      if (data.delta) {
        setMonitors((prev) => {
          const byId = new Map(prev.map((m) => [Number(m.id), { ...m }]));
          for (const update of data.monitors || []) {
            const existing = byId.get(Number(update.id));
            if (existing) byId.set(Number(update.id), { ...existing, ...update });
          }
          return Array.from(byId.values()).filter((m) => !pendingMonitorIds.has(Number(m.id)));
        });
      } else {
        const list = (data.monitors || []).filter((m: Monitor) => !pendingMonitorIds.has(Number(m.id)));
        setMonitors(list);
        fullAtRef.current = Date.now();
      }
      sinceRef.current = Number(data.generated_at) || 0;
      loadedRef.current = true;
      setLoaded(true);
      setSync({ error: '', lastOk: Math.floor(Date.now() / 1000) });
    },
    [onUnauthorized, pendingMonitorIds],
  );

  const refresh = usePolling(load, 10000);

  useEffect(() => {
    if (revisionRef.current !== revision) {
      revisionRef.current = revision;
      refresh();
    }
  }, [revision, refresh]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const loadRef = useRef(load);

  const probeNow = useCallback(
    async (id: number) => {
      id = Number(id);
      if (checking.has(id)) return;
      setChecking((prev) => new Set(prev).add(id));
      const url = '/api/monitors/' + id;
      try {
        const before = (await api<{ monitor: Monitor }>(url)).monitor;
        await api(url + '/check', { method: 'POST' });
        toast('Check scheduled for ' + before.name);
        const until = Date.now() + Number(before.timeout_ms) + 10000;
        while (aliveRef.current && Date.now() < until) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          if (!aliveRef.current) return;
          const current = (await api<{ monitor: Monitor }>(url)).monitor;
          if (current.last_checked_at > before.last_checked_at) {
            toast(
              current.name + ' · ' + current.last_status + ' · ' + fmtMs(current.last_latency_ms),
              current.last_status === 'down',
            );
            refreshRef.current();
            return;
          }
        }
        if (aliveRef.current) {
          toast('Still waiting for ' + before.name + '. Results will refresh automatically.');
        }
      } catch (err) {
        if ((err as { status?: number }).status === 401) onUnauthorized();
        else toast(errorMessage(err), true);
      } finally {
        if (aliveRef.current) {
          setChecking((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
      }
    },
    [checking, onUnauthorized, toast],
  );

  const deleteMonitor = useCallback(
    async (id: number, opts: { navigate?: boolean } = {}) => {
      if (!window.confirm('Delete this monitor and all of its heartbeats?')) return;
      const idNum = Number(id);
      if (pendingMonitorIds.has(idNum)) return;
      deletions.markPending('monitors', idNum);
      setMonitors((prev) => prev.filter((m) => Number(m.id) !== idNum));
      toast('Monitor deleted');
      if (opts.navigate) navigate('/monitors', { replace: true });
      try {
        await api(`/api/monitors/${idNum}`, { method: 'DELETE', keepalive: true });
        deletions.clearPending('monitors', idNum);
        revisionRef.current = revision + 1;
        refreshRef.current();
      } catch (err) {
        deletions.clearPending('monitors', idNum);
        if ((err as { status?: number }).status === 404) return;
        toast('Delete failed: ' + errorMessage(err), true);
        refreshRef.current();
      }
    },
    [deletions, navigate, pendingMonitorIds, revision, toast],
  );

  const openAction = (action: 'view' | 'check' | 'edit' | 'duplicate' | 'delete', m: Monitor) => {
    if (action === 'view') navigate('/monitors/' + m.id);
    else if (action === 'edit') navigate('/monitors/' + m.id + '/edit', { modal: true, fallback: '/monitors' });
    else if (action === 'duplicate') navigate('/monitors/new?copy=' + m.id, { modal: true, fallback: '/monitors' });
    else if (action === 'delete') void deleteMonitor(Number(m.id));
    else if (action === 'check') void probeNow(Number(m.id));
  };

  const toggleSelection = (id: number) => {
    if (busyAction) return;
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setBulkResult(null);
  };

  const selectedMonitors = useMemo(
    () => monitors.filter((m) => selection.has(Number(m.id))),
    [monitors, selection],
  );

  // Drop selection entries for monitors that no longer exist.
  useEffect(() => {
    const ids = new Set(monitors.map((m) => Number(m.id)));
    setSelection((prev) => {
      let changed = false;
      for (const id of prev) {
        if (!ids.has(id)) changed = true;
      }
      if (!changed) return prev;
      const next = new Set<number>();
      for (const id of prev) if (ids.has(id)) next.add(id);
      return next;
    });
  }, [monitors]);

  const states = useMemo(() => {
    const map: Record<number, DashboardState> = {};
    for (const m of monitors) map[Number(m.id)] = monitorState(m, now);
    return map;
  }, [monitors, now]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: monitors.length, down: 0, up: 0, pending: 0, stale: 0, paused: 0 };
    for (const m of monitors) {
      const key = states[Number(m.id)]?.key;
      if (key && key in c) c[key] += 1;
    }
    return c;
  }, [monitors, states]);

  const query = prefs.search.trim().toLowerCase();
  const visible = useMemo(() => {
    let list = monitors.filter((m) => {
      const st = states[Number(m.id)];
      if (!st) return false;
      if (prefs.filter !== 'all' && st.key !== prefs.filter) return false;
      if (query) {
        const hay = [m.name, m.target, kindLabel(m.kind), monitorTarget(m), st.key, st.raw]
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
    list = sortDashMonitors(list, prefs.sort, now);
    return list;
  }, [monitors, states, prefs.filter, prefs.sort, prefs.search, query, now]);

  const shown = prefs.view === 'wallboard' ? visible : visible.slice(0, limit);
  const visibleIds = useMemo(() => new Set(shown.map((m) => Number(m.id))), [shown]);
  let hiddenSelected = 0;
  for (const id of selection) if (!visibleIds.has(id)) hiddenSelected++;

  const runBulkEnabled = async (enable: boolean) => {
    if (busyAction || selection.size === 0) return;
    const targets = selectedMonitors;
    if (!targets.length) return;
    setBusyAction(enable ? 'resume' : 'pause');
    setBulkResult(null);
    const ok: BulkResult['ok'] = [];
    const failed: BulkResult['failed'] = [];
    await applyToSelection(targets, async (m) => {
      const id = Number(m.id);
      try {
        const res = await api<{ monitor: Monitor }>(`/api/monitors/${id}`, {
          method: 'PUT',
          body: { enabled: !!enable },
        });
        if (res && res.monitor) {
          setMonitors((prev) => prev.map((item) => (Number(item.id) === id ? { ...item, ...res.monitor } : item)));
        }
        ok.push({ id, name: m.name });
      } catch (err) {
        failed.push({ id, name: m.name, error: errorMessage(err) });
      }
    });
    ok.sort((a, b) => a.id - b.id);
    failed.sort((a, b) => a.id - b.id);
    const action = enable ? 'resume' : 'pause';
    setBulkResult({
      action,
      ok,
      failed,
      note: 'Only the enabled flag changed; monitor settings and notification links were preserved.',
    });
    setBusyAction('');
    const verb = enable ? 'Resumed' : 'Paused';
    if (failed.length) toast(`${verb} ${ok.length} of ${targets.length}; ${failed.length} failed`, true);
    else toast(`${verb} ${ok.length} monitor${ok.length === 1 ? '' : 's'}`);
    refreshRef.current();
  };

  const dismissBulkResult = () => setBulkResult(null);

  if (!loaded) {
    if (sync.error) {
      return (
        <div className="dash" id="dash-root">
          <div className="page-head dash-head">
            <div>
              <h1>Monitors</h1>
              <p className="subtitle">Select a status to filter your monitors.</p>
            </div>
            <div className="row dash-head-actions">
              <button className="btn ghost" id="refresh-btn" type="button" onClick={() => refresh()}>
                Refresh
              </button>
              <button className="btn primary" id="add-monitor-btn" type="button" onClick={() => navigate('/monitors/new', { modal: true, fallback: '/monitors' })}>
                + Add monitor
              </button>
            </div>
          </div>
          <div className="empty dash-empty" data-key="dash-items" role="alert">
            <h3>Could not sync monitors</h3>
            <p>{sync.error}</p>
            <button className="btn primary" id="retry-btn" type="button" onClick={() => refresh()}>
              Retry
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="dash" id="dash-root">
        <div className="page-head dash-head">
          <div>
            <h1>Monitors</h1>
            <p className="subtitle">Select a status to filter your monitors.</p>
          </div>
          <div className="row dash-head-actions">
            <span className="sync-state" data-sync-state="pending">
              Syncing…
            </span>
            <button className="btn ghost" id="refresh-btn" type="button" onClick={() => refresh()}>
              Refresh
            </button>
            <button className="btn primary" id="add-monitor-btn" type="button" onClick={() => navigate('/monitors/new', { modal: true, fallback: '/monitors' })}>
              + Add monitor
            </button>
          </div>
        </div>
        <div className="empty dash-empty">
          <h3>Loading monitors…</h3>
          <p>Fetching current monitor state and statistics.</p>
        </div>
      </div>
    );
  }

  const statDefs: Array<[string, string, number]> = [
    ['all', 'Total', counts.all],
    ['down', 'Down', counts.down],
    ['up', 'Up', counts.up],
    ['pending', 'Pending', counts.pending],
    ['stale', 'Stale', counts.stale],
    ['paused', 'Paused', counts.paused],
  ];
  const totalLabel = monitors.length === 1 ? '1 monitor' : monitors.length + ' monitors';
  const countText =
    monitors.length === 0
      ? '0 monitors'
      : visible.length === monitors.length
        ? totalLabel
        : `Showing ${visible.length} of ${monitors.length}`;
  const busy = !!busyAction;
  const allVisibleSelected = shown.length > 0 && shown.every((m) => selection.has(Number(m.id)));
  const someVisibleSelected = shown.some((m) => selection.has(Number(m.id)));
  const scopeBase =
    selection.size === 0
      ? 'Select monitors below to pause, resume, or assign notification channels.'
      : `Scope: ${selection.size} selected ${selection.size === 1 ? 'monitor' : 'monitors'}. Actions affect only selected monitors; unselected monitors and their settings are untouched.`;
  let scope = scopeBase;
  if (hiddenSelected > 0) {
    scope += ` ${hiddenSelected} selected ${hiddenSelected === 1 ? 'is' : 'are'} outside the current view.`;
  }
  if (selection.size > 0) {
    scope += ' Pause and resume update only the enabled flag, preserving monitor settings and notification links.';
  }

  return (
    <div
      className={'dash' + (selectMode ? ' is-selecting' : '')}
      id="dash-root"
      data-dash-view={prefs.view}
      data-dash-filter={prefs.filter}
      data-dash-selecting={selectMode ? 'true' : 'false'}
    >
      <div className="page-head dash-head">
        <div>
          <h1>Monitors</h1>
          <p className="subtitle">Select a status to filter your monitors.</p>
        </div>
        <div className="row dash-head-actions">
          <span
            className={'sync-state' + (sync.error ? ' bad' : '')}
            data-sync-state={sync.error ? 'failed' : sync.lastOk ? 'ok' : 'pending'}
          >
            {sync.error ? 'Sync failed' : sync.lastOk ? 'Synced ' + fmtRelative(sync.lastOk) : 'Syncing…'}
          </span>
          <button className="btn ghost" id="refresh-btn" type="button" onClick={() => refresh()}>
            Refresh
          </button>
          <button className="btn primary" id="add-monitor-btn" type="button" onClick={() => navigate('/monitors/new', { modal: true, fallback: '/monitors' })}>
            + Add monitor
          </button>
        </div>
      </div>
      {sync.error ? (
        <div className="sync-banner" role="alert" data-sync-error>
          <strong>Sync failed</strong>
          <span className="grow">
            Showing last known data{sync.lastOk ? ' from ' + fmtRelative(sync.lastOk) : ''} · {sync.error}
          </span>
          <button type="button" className="btn sm ghost" id="sync-retry-btn" onClick={() => refresh()}>
            Retry sync
          </button>
        </div>
      ) : null}
      <div className="summary-strip dash-stats" role="group" aria-label="Filter by status">
        {statDefs.map(([key, label, value]) => {
          const active = prefs.filter === key;
          return (
            <button
              key={key}
              type="button"
              className={`stat-tile glass dash-stat dash-stat-${key}${active ? ' active' : ''}`}
              data-filter={key}
              aria-pressed={active ? 'true' : 'false'}
              title={'Show ' + label.toLowerCase() + ' monitors'}
              onClick={() => setPrefs({ ...prefs, filter: key === 'all' ? 'all' : prefs.filter === key ? 'all' : key })}
            >
              <span className="k">{label}</span>
              <span className="v">{value}</span>
            </button>
          );
        })}
      </div>

      {monitors.length === 0 ? (
        <div className="empty dash-empty">
          <h3>No monitors yet</h3>
          <p>Add your first HTTP(S), TCP, ICMP ping or DNS monitor to start collecting heartbeats.</p>
          <button className="btn primary" id="empty-add-btn" type="button" onClick={() => navigate('/monitors/new', { modal: true, fallback: '/monitors' })}>
            + Add monitor
          </button>
        </div>
      ) : (
        <>
          <div className="dash-toolbar">
            <div className="dash-search-wrap">
              <input
                id="dash-search"
                type="search"
                autoComplete="off"
                spellCheck={false}
                placeholder="Search name, target, type…"
                aria-label="Search monitors"
                value={prefs.search}
                onChange={(e) => setPrefs({ ...prefs, search: e.target.value.slice(0, 120) })}
              />
              <button
                type="button"
                className="dash-search-clear"
                id="dash-search-clear"
                aria-label="Clear search"
                title="Clear search"
                hidden={!prefs.search}
                onClick={() => {
                  setPrefs({ ...prefs, search: '' });
                  requestAnimationFrame(() => document.getElementById('dash-search')?.focus());
                }}
              >
                ×
              </button>
            </div>
            <select
              id="dash-sort"
              aria-label="Sort monitors"
              value={prefs.sort}
              onChange={(e) => setPrefs({ ...prefs, sort: e.target.value })}
            >
              {[
                ['incident', 'Incident first'],
                ['name', 'Name A–Z'],
                ['latency', 'Slowest latency'],
                ['uptime24', 'Lowest 24h uptime'],
                ['next', 'Next check'],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <div className="seg dash-view-seg" role="group" aria-label="View mode">
              {[
                ['list', 'List'],
                ['cards', 'Cards'],
                ['wallboard', 'Wallboard'],
              ].map(([value, label]) => {
                const active = prefs.view === value;
                return (
                  <button
                    key={value}
                    type="button"
                    data-view={value}
                    className={active ? 'active' : ''}
                    aria-pressed={active ? 'true' : 'false'}
                    onClick={() => setPrefs({ ...prefs, view: value as DashPrefs['view'] })}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={'btn ghost sm dash-select-toggle' + (selectMode ? ' active' : '')}
              id="dash-select-toggle"
              aria-pressed={selectMode ? 'true' : 'false'}
              title="Select monitors for bulk actions"
              onClick={() => {
                if (busy) return;
                setSelectMode((v) => !v);
                setSelection(new Set());
                setBulkResult(null);
              }}
            >
              {selectMode ? 'Done selecting' : 'Select'}
            </button>
            <span className="dash-count muted small" aria-live="polite">
              {countText}
            </span>
          </div>

          {selectMode ? (
            <div
              className="dash-bulk glass"
              id="dash-bulk"
              role="region"
              aria-label="Bulk actions"
              aria-describedby="dash-bulk-scope"
              aria-busy={busy ? 'true' : undefined}
            >
              <div className="dash-bulk-main">
                <label className="checkbox-line dash-bulk-all">
                  <input
                    type="checkbox"
                    id="dash-select-all"
                    checked={allVisibleSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected;
                    }}
                    disabled={busy || shown.length === 0}
                    onChange={(e) => {
                      if (busy) return;
                      const ids = shown.map((m) => Number(m.id));
                      setSelection((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) ids.forEach((id) => next.add(id));
                        else ids.forEach((id) => next.delete(id));
                        return next;
                      });
                      setBulkResult(null);
                    }}
                  />{' '}
                  <span>Select all shown ({shown.length})</span>
                </label>
                <span className="dash-bulk-count" aria-live="polite">
                  {selection.size} selected
                </span>
                <div className="dash-bulk-buttons">
                  <button
                    type="button"
                    className="btn sm"
                    data-bulk="pause"
                    disabled={busy || selection.size === 0}
                    onClick={() => void runBulkEnabled(false)}
                  >
                    {busyAction === 'pause' ? 'Working…' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    data-bulk="resume"
                    disabled={busy || selection.size === 0}
                    onClick={() => void runBulkEnabled(true)}
                  >
                    {busyAction === 'resume' ? 'Working…' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    data-bulk="channels"
                    disabled={busy || selection.size === 0}
                    onClick={() => setBulkChannelsOpen(true)}
                  >
                    {busyAction === 'channels' ? 'Working…' : 'Assign channels…'}
                  </button>
                  <button
                    type="button"
                    className="btn sm ghost"
                    id="dash-bulk-clear"
                    disabled={busy || selection.size === 0}
                    onClick={() => {
                      setSelection(new Set());
                      setBulkResult(null);
                    }}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="btn sm ghost"
                    id="dash-bulk-done"
                    disabled={busy}
                    onClick={() => {
                      setSelectMode(false);
                      setSelection(new Set());
                      setBulkResult(null);
                    }}
                  >
                    Done
                  </button>
                </div>
              </div>
              <p className="dash-bulk-scope muted small" id="dash-bulk-scope">
                {scope}
              </p>
              {bulkResult ? (
                <div
                  className={'dash-bulk-result' + (bulkResult.failed.length ? ' has-errors' : '')}
                  id="dash-bulk-results"
                  tabIndex={-1}
                  role={bulkResult.failed.length ? 'alert' : 'status'}
                >
                  <div className="dash-bulk-result-head">
                    <strong>
                      {(() => {
                        const total = bulkResult.ok.length + bulkResult.failed.length;
                        const verb =
                          bulkResult.action === 'pause'
                            ? 'Paused'
                            : bulkResult.action === 'resume'
                              ? 'Resumed'
                              : 'Assigned channels to';
                        const noun = total === 1 ? 'monitor' : 'monitors';
                        let summary = `${verb} ${bulkResult.ok.length} of ${total} ${noun}`;
                        if (bulkResult.failed.length) summary += ` · ${bulkResult.failed.length} failed`;
                        return summary;
                      })()}
                    </strong>
                    <button
                      type="button"
                      className="btn sm ghost"
                      id="dash-bulk-result-dismiss"
                      aria-label="Dismiss bulk action results"
                      onClick={dismissBulkResult}
                    >
                      Dismiss
                    </button>
                  </div>
                  {bulkResult.note ? <p className="muted small dash-bulk-note">{bulkResult.note}</p> : null}
                  {bulkResult.failed.length ? (
                    <ul className="dash-bulk-errors">
                      {bulkResult.failed.map((item) => (
                        <li key={item.id}>
                          <strong>{item.name}</strong>: {item.error}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {visible.length === 0 ? (
            <div className="empty dash-no-match">
              <h3>No monitors match</h3>
              <p>Try a different status filter or search term.</p>
              <button
                className="btn"
                id="dash-clear-filters"
                type="button"
                onClick={() => setPrefs({ ...prefs, filter: 'all', search: '' })}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <div className={'monitor-grid dash-' + prefs.view}>
                {shown.map((m) => {
                  const id = Number(m.id);
                  const st = states[id] || monitorState(m, now);
                  return (
                    <MonitorCard
                      key={id}
                      monitor={m}
                      state={st}
                      now={now}
                      selected={selection.has(id)}
                      selectMode={selectMode}
                      menuOpen={openMenuId === id}
                      checking={checking.has(id)}
                      onToggleSelect={toggleSelection}
                      onOpenMenu={setOpenMenuId}
                      onAction={openAction}
                    />
                  );
                })}
              </div>
              {visible.length > limit && prefs.view !== 'wallboard' ? (
                <button className="btn ghost" id="dash-more" type="button" onClick={() => setLimit((v) => v + 50)}>
                  Show more · {limit} of {visible.length}
                </button>
              ) : null}
            </>
          )}
        </>
      )}

      {bulkChannelsOpen ? (
        <BulkChannelsModal
          targets={selectedMonitors}
          onClose={() => setBulkChannelsOpen(false)}
          onAssigned={(picked, { ok, failed }) => {
            setBulkChannelsOpen(false);
            setBulkResult({
              action: 'channels',
              ok,
              failed,
              note: `${picked.length} channel${picked.length === 1 ? '' : 's'} requested. Existing links and triggers were preserved; already-linked channels kept their original triggers.`,
            });
          }}
        />
      ) : null}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useDeletions, useToast } from '../context';
import {
  fmtMs,
  fmtNullablePct,
  fmtPct,
  fmtRelative,
  fmtShortStamp,
  fmtDuration,
  fmtTime,
  kindLabel,
  memberIds,
  monitorState,
  monitorTarget,
} from '../format';
import { useMeta, usePolling } from '../hooks';
import { useRouter } from '../router';
import type {
  Channel,
  ChartPoint,
  DaySummary,
  Heartbeat,
  Incident,
  Monitor,
  MonitorAnalytics,
  MonitorDetailResponse,
  Policy,
  Stats,
} from '../types';
import { Modal } from '../components/Modal';
import { AvailabilityStrip } from '../components/AvailabilityStrip';
import { StatusPill } from '../components/Icons';

interface ChartResponse {
  points: ChartPoint[];
}

function maintenanceNotice(m: Partial<MonitorDetailResponse>) {
  if (!m.maintenance_end) return null;
  return (
    <p className="muted small">
      Maintenance · {fmtTime(m.maintenance_start)} – {fmtTime(m.maintenance_end)}
      {m.maintenance_message ? ' · ' + m.maintenance_message : ''}
    </p>
  );
}

function chartSvg(points: ChartPoint[], range: string, now: number) {
  const span = ({ '24h': 86400, '7d': 604800, '14d': 1209600 } as Record<string, number>)[range] || 86400;
  const step = ({ '24h': 300, '7d': 1800, '14d': 3600 } as Record<string, number>)[range] || 300;
  const start = now - span;
  const samples = (points || []).filter((p) => p.up + p.down > 0);
  if (!samples.length) return <p className="muted">No completed checks in this range.</p>;
  const max = Math.max(1, ...samples.map((p) => p.max_ms));
  const x = (t: number) => 48 + 732 * Math.max(0, Math.min(1, (t - start) / span));
  const y = (ms: number) => 161 - (145 * ms) / max;
  const grid = [0, 1, 2, 3].map((i) => max * (i / 3));
  let prev: { cx: number; cy: number; ts: number } | null = null;
  return (
    <svg className="chart-svg" viewBox="0 0 800 190" role="img" aria-label={`Average latency and min–max range over ${range}`}>
      {grid.map((value, idx) => (
        <g key={idx}>
          <path stroke="#bb9aa033" d={`M48 ${y(value)}h732`} />
          <text fill="#bb9aa0" fontSize="11" textAnchor="end" x="43" y={y(value) + 4}>
            {Math.round(value)}
          </text>
        </g>
      ))}
      {samples.map((p) => {
        const cx = (x(p.ts) + x(p.ts + step)) / 2;
        const cy = y(p.latency_ms);
        const color = p.down ? '#ff5069' : '#ffa2b1';
        const label =
          fmtTime(Math.max(start, p.ts)) +
          ' · avg ' +
          fmtMs(p.latency_ms) +
          ' · min ' +
          fmtMs(p.min_ms) +
          ' · max ' +
          fmtMs(p.max_ms) +
          ' · ' +
          p.down +
          ' down of ' +
          (p.up + p.down);
        const line =
          prev && p.ts - prev.ts === step ? (
            <path stroke={color} fill="none" strokeWidth="1.6" d={`M${prev.cx} ${prev.cy}L${cx} ${cy}`} />
          ) : null;
        const node = (
          <g key={p.ts}>
            <title>{label}</title>
            {p.down ? (
              <rect
                x={x(p.ts)}
                width={Math.max(2, x(p.ts + step) - x(p.ts))}
                y={16}
                height={145}
                fill="#ff204566"
              />
            ) : null}
            {line}
            <path stroke={color} opacity=".45" d={`M${cx} ${y(p.min_ms)}V${y(p.max_ms)}`} />
            <circle cx={cx} cy={cy} r="1.6" fill={color} />
          </g>
        );
        prev = { cx, cy, ts: p.ts };
        return node;
      })}
      <text x="48" y="184" fontSize="12" fill="#bb9aa0">
        {fmtShortStamp(start)}
      </text>
      <text textAnchor="end" x="780" y="184" fontSize="12" fill="#bb9aa0">
        {fmtShortStamp(now)}
      </text>
    </svg>
  );
}

function PolicyModal({
  monitor,
  policy,
  channels,
  onClose,
  onSaved,
}: {
  monitor: Monitor;
  policy?: Policy;
  channels: Channel[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const [options, setOptions] = useState<Monitor[] | null>(null);
  const [dependency, setDependency] = useState(String(policy?.dependency || 0));
  const [channel, setChannel] = useState(String(policy?.channel || 0));
  const [delaySec, setDelaySec] = useState(String(policy?.delay_sec || 900));
  const [cooldownSec, setCooldownSec] = useState(String(policy?.cooldown_sec || 0));
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await api<{ monitors: Monitor[] }>('/api/monitors/options', { signal: controller.signal });
        setOptions(res.monitors || []);
      } catch (err) {
        if ((err as { status?: number }).status === 401) onUnauthorized();
        else toast(errorMessage(err), true);
      }
    })();
    return () => controller.abort();
  }, [onUnauthorized, toast]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const ch = Number(channel || 0);
    try {
      await api(`/api/monitors/${monitor.id}/policy`, {
        method: 'POST',
        body: {
          channel: ch,
          dependency: Number(dependency || 0),
          delay_sec: ch ? Number(delaySec || 0) : 0,
          cooldown_sec: Number(cooldownSec || 0),
        },
      });
      onClose();
      toast('Alert rules saved');
      onSaved();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal title="Alert rules" onClose={onClose}>
      <form id="policy-form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="dependency">Only alert when this monitor is up</label>
          <select id="dependency" value={dependency} onChange={(e) => setDependency(e.target.value)}>
            <option value="0">None</option>
            {(options || [])
              .filter((x) => x.id !== monitor.id)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
          <span className="hint">Checks and incident recording continue during dependency outages.</span>
        </div>
        <div className="field">
          <label htmlFor="channel">Escalate unacknowledged incidents to</label>
          <select id="channel" value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="0">None</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="delay_sec">Escalation delay in seconds</label>
          <input
            type="number"
            id="delay_sec"
            min={1}
            max={604800}
            required
            disabled={Number(channel || 0) === 0}
            value={delaySec}
            onChange={(e) => setDelaySec(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="cooldown_sec">Repeat outage cooldown in seconds</label>
          <input
            type="number"
            id="cooldown_sec"
            min={0}
            max={604800}
            required
            value={cooldownSec}
            onChange={(e) => setCooldownSec(e.target.value)}
          />
          <span className="hint">Suppress repeated down alerts and summarize them on recovery. Zero disables this rule.</span>
        </div>
        <div className="modal-actions">
          <button type="submit" className="btn primary" disabled={saving} aria-busy={saving}>
            {saving ? 'Saving…' : 'Save rules'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ScheduleModal({
  kind,
  monitorId,
  onClose,
  onSaved,
}: {
  kind: 'silence' | 'maintenance';
  monitorId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const maintenance = kind === 'maintenance';
  const [startLocal, setStartLocal] = useState('');
  const [duration, setDuration] = useState('3600');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const start = Math.floor((startLocal ? new Date(startLocal).getTime() : Date.now()) / 1000);
    const body = {
      start,
      end: start + Number(duration),
      message: maintenance ? message : '',
    };
    try {
      await api(`/api/monitors/${monitorId}/${kind}`, { method: 'POST', body });
      onClose();
      toast('Schedule saved');
      onSaved();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal title={maintenance ? 'Schedule maintenance' : 'Silence alerts'} onClose={onClose}>
      <form id="silence-form" onSubmit={submit}>
        <p>
          Checks and incident recording continue. Only new alerts for this monitor are muted. Existing deliveries and parent
          groups are unaffected.
        </p>
        {maintenance ? (
          <div className="field">
            <label htmlFor="maintenance-message">Public maintenance notice</label>
            <textarea
              maxLength={250}
              id="maintenance-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <span className="hint">Shown on public pages. Availability still reflects actual checks.</span>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="silence-start">Start in local time (blank for now)</label>
          <input id="silence-start" type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="silence-duration">Duration</label>
          <select id="silence-duration" value={duration} onChange={(e) => setDuration(e.target.value)}>
            <option value="900">15 minutes</option>
            <option value="3600">1 hour</option>
            <option value="14400">4 hours</option>
            <option value="86400">24 hours</option>
          </select>
        </div>
        <div className="modal-actions">
          <button className="btn primary" type="submit" disabled={saving} aria-busy={saving}>
            {saving ? 'Saving…' : maintenance ? 'Schedule maintenance' : 'Silence alerts'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function MonitorDetailPage({ id }: { id: number }) {
  const { navigate, query } = useRouter();
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const { revision, bumpRevision } = useDataRevision();
  const deletions = useDeletions();
  const range = query.get('range') === '7d' ? '7d' : query.get('range') === '14d' ? '14d' : '24h';

  const [detail, setDetail] = useState<MonitorDetailResponse | null>(null);
  const [heartbeats, setHeartbeats] = useState<Heartbeat[]>([]);
  const [chart, setChart] = useState<ChartResponse | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [allMonitors, setAllMonitors] = useState<Monitor[]>([]);
  const [loadedRange, setLoadedRange] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [runningCheck, setRunningCheck] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [savingLinks, setSavingLinks] = useState(false);
  const [modal, setModal] = useState<'policy' | 'silence' | 'maintenance' | null>(null);
  const [linksDraft, setLinksDraft] = useState<Record<number, { enabled: boolean; on_down: boolean; on_up: boolean }> | null>(
    null,
  );
  const aliveRef = useRef(true);
  const detailRef = useRef<MonitorDetailResponse | null>(null);
  const cacheRef = useRef<{ id: number; range: string; stamp: number; at: number; hb: Heartbeat[]; chart: ChartResponse; chans: Channel[]; mon: Monitor[] } | null>(null);
  const revisionRef = useRef(revision);
  const linksDraftRef = useRef(linksDraft);
  linksDraftRef.current = linksDraft;

  const m = detail?.monitor;
  useMeta(m ? `${m.name} — buptime` : 'Monitor — buptime', 'Lightweight self-hosted uptime monitoring');

  useEffect(() => {
    aliveRef.current = true;
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15000);
    return () => {
      aliveRef.current = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setLinksDraft(null);
    cacheRef.current = null;
    detailRef.current = null;
    setDetail(null);
    setLoaded(false);
    setError('');
    setSyncError('');
    setHeartbeats([]);
    setChart(null);
    setLoadedRange('');
    // Reset only when the monitor or range changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, range]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      const url = '/api/monitors/' + id;
      try {
        const d = await api<MonitorDetailResponse>(url, { signal });
        const stamp = Number(d.monitor.last_checked_at) || 0;
        const cache = cacheRef.current;
        const reusable =
          cache && cache.id === id && cache.range === range && cache.stamp === stamp && Date.now() - cache.at < 60000;
        const [hbData, chartData, chanData, monData] = await Promise.all([
          reusable
            ? Promise.resolve({ heartbeats: cache.hb })
            : api<{ heartbeats: Heartbeat[] }>(`${url}/heartbeats?range=${range}&limit=60`, { signal }),
          reusable
            ? Promise.resolve(cache.chart)
            : api<ChartResponse>(`${url}/history?range=${range}`, { signal }),
          cache
            ? Promise.resolve({ channels: cache.chans })
            : api<{ channels: Channel[] }>('/api/notifications', { signal }),
          d.monitor.kind === 'group'
            ? cache
              ? Promise.resolve({ monitors: cache.mon })
              : api<{ monitors: Monitor[] }>('/api/monitors/options', { signal })
            : Promise.resolve({ monitors: [] as Monitor[] }),
        ]);
        if (!aliveRef.current) return;
        cacheRef.current = {
          id,
          range,
          stamp,
          at: reusable && cache ? cache.at : Date.now(),
          hb: hbData.heartbeats || [],
          chart: chartData,
          chans: chanData.channels || [],
          mon: monData.monitors || [],
        };
        setDetail(d);
        detailRef.current = d;
        setHeartbeats(hbData.heartbeats || []);
        setChart(chartData);
        setChannels(chanData.channels || []);
        setAllMonitors(monData.monitors || []);
        setLoadedRange(range);
        setLoaded(true);
        setError('');
        setSyncError('');
        setLinksDraft((prev) => {
          if (prev) return prev;
          const next: Record<number, { enabled: boolean; on_down: boolean; on_up: boolean }> = {};
          for (const ch of chanData.channels || []) {
            const link = (d.notifications || []).find((l) => Number(l.channel_id) === Number(ch.id));
            next[Number(ch.id)] = {
              enabled: !!(link && (link.on_down || link.on_up)),
              on_down: !!link?.on_down,
              on_up: !!link?.on_up,
            };
          }
          return next;
        });
      } catch (err) {
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        if (!aliveRef.current) return;
        if (detailRef.current) setSyncError(errorMessage(err));
        else {
          setError(errorMessage(err));
          setLoaded(true);
        }
      }
    },
    [id, range, onUnauthorized],
  );

  const refresh = usePolling(load, 10000, { resetKey: `${id}:${range}` });

  useEffect(() => {
    if (revisionRef.current !== revision) {
      revisionRef.current = revision;
      refresh();
    }
  }, [revision, refresh]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  const probeNow = async () => {
    if (!m || runningCheck) return;
    setRunningCheck(true);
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
      if (aliveRef.current) toast('Still waiting for ' + before.name + '. Results will refresh automatically.');
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) setRunningCheck(false);
    }
  };

  const deleteMonitor = async () => {
    if (!m || !window.confirm('Delete this monitor and all of its heartbeats?')) return;
    const idNum = Number(m.id);
    deletions.markPending('monitors', idNum);
    navigate('/monitors', { replace: true });
    toast('Monitor deleted');
    try {
      await api(`/api/monitors/${idNum}`, { method: 'DELETE', keepalive: true });
      deletions.clearPending('monitors', idNum);
      bumpRevision();
    } catch (err) {
      deletions.clearPending('monitors', idNum);
      if ((err as { status?: number }).status !== 404) toast('Delete failed: ' + errorMessage(err), true);
      bumpRevision();
    }
  };

  const copyPushUrl = async (text: string) => {
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch {
        copied = false;
      }
    }
    toast(copied ? 'Push URL copied' : 'Could not copy push URL', !copied);
  };

  const rotatePush = async () => {
    if (!m || rotating) return;
    if (!window.confirm('Regenerate this push token? The old push URL will stop working immediately.')) return;
    setRotating(true);
    try {
      await api(`/api/monitors/${id}/push/rotate`, { method: 'POST' });
      toast('Push token regenerated');
      refreshRef.current();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) setRotating(false);
    }
  };

  const openWindow = async (kind: 'silence' | 'maintenance') => {
    if (!detail) return;
    if (detail[kind + '_end']) {
      try {
        await api(`/api/monitors/${id}/${kind}`, { method: 'POST', body: { end: 0 } });
        toast('Schedule cancelled');
        refreshRef.current();
      } catch (err) {
        if ((err as { status?: number }).status === 401) onUnauthorized();
        else toast(errorMessage(err), true);
      }
      return;
    }
    setModal(kind);
  };

  const saveLinks = async () => {
    if (!linksDraft || savingLinks) return;
    const rows: Array<{ channel_id: number; on_down: boolean; on_up: boolean }> = [];
    for (const [cid, row] of Object.entries(linksDraft)) {
      const onDown = row.enabled && row.on_down;
      const onUp = row.enabled && row.on_up;
      if (onDown || onUp) rows.push({ channel_id: Number(cid), on_down: onDown, on_up: onUp });
    }
    setSavingLinks(true);
    try {
      await api(`/api/monitors/${id}/notifications`, { method: 'PUT', body: { channels: rows } });
      toast('Associations saved');
      refreshRef.current();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      if (aliveRef.current) setSavingLinks(false);
    }
  };

  if (!loaded && !error) {
    return (
      <>
        <div className="row" style={{ marginBottom: 12 }}>
          <a className="navlink" href="/monitors">
            ← All monitors
          </a>
        </div>
        <div className="empty">
          <h3>Loading monitor…</h3>
        </div>
      </>
    );
  }
  if (!detail || !m) {
    return (
      <>
        <div className="empty">
          <h3>Could not load monitor</h3>
          <p>{error}</p>
          <a className="btn" href="/monitors">
            Back to monitors
          </a>
        </div>
      </>
    );
  }

  const stats = detail.stats || {};
  const analytics = detail.analytics || {};
  const an: MonitorAnalytics | undefined = analytics[range];
  const links = detail.notifications || [];
  const ids = memberIds(m);
  const memberMap: Record<number, Monitor> = {};
  for (const mon of allMonitors) memberMap[Number(mon.id)] = mon;
  const state = monitorState(m, now);
  const nowSec = Math.floor(Date.now() / 1000);
  const usesTls = m.kind === 'https' || /^https:\/\//i.test(String(m.target || ''));

  const renderAnalytics = () => {
    if (!an) return null;
    const sel: Partial<Stats> = (stats[range] as Stats | undefined) || {};
    const slowest = Array.isArray(an.slowest_checks) ? an.slowest_checks : [];
    const tile = (k: string, v: string, cls = '') => (
      <div key={k} className={'analytics-tile' + (cls ? ' ' + cls : '')}>
        <div className="k">{k}</div>
        <div className="v">{v}</div>
      </div>
    );
    const outages =
      Number(an.outages || 0) + (Number(an.ongoing_outages || 0) ? ` (${Number(an.ongoing_outages)} ongoing)` : '');
    return (
      <section className="card glass" aria-labelledby="md-analytics-title">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <h2 className="section-title" id="md-analytics-title" style={{ margin: 0 }}>
            Monitoring analytics
          </h2>
          <span className="muted small">Last {range}</span>
        </div>
        <div className="analytics-grid">
          {tile('Completed checks', String(an.completed_checks || 0))}
          {tile('Failed checks', String(an.failed_checks || 0), Number(an.failed_checks || 0) > 0 ? 'bad' : '')}
          {tile('Pending checks', String(an.pending_checks || 0))}
          {tile('Failure rate', fmtNullablePct(an.failure_rate_pct))}
          {tile('Pending rate', fmtNullablePct(an.pending_rate_pct))}
          {tile('Latency samples', String(an.latency_samples || 0))}
          {tile('Outages', outages)}
          {tile('Downtime', fmtDuration(an.downtime_sec))}
          {tile('Longest outage', fmtDuration(an.longest_outage_sec))}
        </div>
        <div className="analytics-grid analytics-pcts" aria-label="Latency distribution">
          {tile('p50', fmtMs(sel.p50_ms))}
          {tile('p90', fmtMs(sel.p90_ms))}
          {tile('p95', fmtMs(sel.p95_ms))}
          {tile('p99', fmtMs(sel.p99_ms))}
        </div>
        <h3 className="section-title" style={{ margin: '14px 0 8px', fontSize: '.9rem' }}>
          Slowest completed checks
        </h3>
        {slowest.length === 0 ? (
          <p className="muted small">No completed checks in this range.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Status</th>
                  <th scope="col">Latency</th>
                  <th scope="col">Code</th>
                </tr>
              </thead>
              <tbody>
                {slowest.map((h, idx) => (
                  <tr key={idx}>
                    <td className="muted small">{fmtTime(h.ts)}</td>
                    <td>
                      <StatusPill status={h.status} />
                    </td>
                    <td>{fmtMs(h.latency_ms)}</td>
                    <td className="mono">{h.status_code ? String(h.status_code) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          Pending checks are excluded from uptime, failure rate and latency. Percentiles use retained raw completed checks, so
          pruning can show fewer samples than total checks. Missing values display as —.
        </p>
      </section>
    );
  };

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <a className="navlink" href="/monitors">
          ← All monitors
        </a>
      </div>
      {syncError ? (
        <p role="alert" className="form-error" data-sync-error>
          Refresh failed. Showing the last known result. {syncError}
        </p>
      ) : null}
      <div className="detail-head">
        <div>
          <h1 style={{ margin: '0 0 4px' }}>
            {m.name} <StatusPill status={state.key} /> <span className="kind-badge">{kindLabel(m.kind)}</span>
          </h1>
          <div className="muted small mono">{monitorTarget(m)}</div>
          <div className="muted small" style={{ marginTop: 4 }}>
            {m.kind === 'group'
              ? `Aggregates ${ids.length} monitor${ids.length === 1 ? '' : 's'} · down if any member is down`
              : m.kind === 'push'
                ? `Heartbeat every ${m.interval_sec}s${Number(m.push_grace_sec) > 0 ? ` + ${m.push_grace_sec}s grace` : ''} · retries ${m.retries} · last heartbeat ${Number(m.push_last_heartbeat_at) > 0 ? fmtRelative(m.push_last_heartbeat_at) : 'never'}`
                : `Every ${m.interval_sec}s · timeout ${m.timeout_ms}ms · retries ${m.retries}${
                    m.kind === 'dns'
                      ? ` · record ${(m.dns_type || 'A').toUpperCase()}${m.dns_server ? ' · resolver ' + m.dns_server : ' · system resolver'}`
                      : ''
                  }${m.keyword ? (m.kind === 'dns' ? ' · expected answer "' : ' · keyword "') + m.keyword + '"' : ''}${
                    m.expected_status ? ` · expect HTTP ${m.expected_status}` : ''
                  }`}{' '}
            · last checked {fmtRelative(m.last_checked_at)}
          </div>
          {m.notes ? (
            <p className="muted small" style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>
              {m.notes}
            </p>
          ) : null}
        </div>
        <div className="row">
          {!m.enabled || m.kind === 'group' || m.kind === 'push' ? null : (
            <button className="btn ghost" id="md-check" type="button" disabled={runningCheck} onClick={() => void probeNow()}>
              {runningCheck ? 'Checking…' : 'Check now'}
            </button>
          )}
          <button className="btn" id="md-maintenance" type="button" onClick={() => void openWindow('maintenance')}>
            {detail.maintenance_end ? 'Cancel maintenance' : 'Maintenance'}
          </button>
          <button className="btn" id="md-silence" type="button" onClick={() => void openWindow('silence')}>
            {detail.silence_end ? 'Cancel silence' : 'Silence alerts'}
          </button>
          <button className="btn" id="md-edit" type="button" onClick={() => navigate(`/monitors/${id}/edit`, { modal: true, fallback: `/monitors/${id}${window.location.search}` })}>
            Edit
          </button>
          <button className="btn danger" id="md-delete" type="button" onClick={() => void deleteMonitor()}>
            Delete
          </button>
        </div>
      </div>
      {maintenanceNotice(detail)}
      {detail.silence_end ? (
        <p className="muted">
          Alerts silenced from {fmtTime(detail.silence_start)} until {fmtTime(detail.silence_end)}
        </p>
      ) : null}

      {m.kind === 'group' ? (
        <section className="card glass">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <h2 className="section-title" style={{ margin: 0 }}>
              Group members
            </h2>
            <span className="muted small">
              {ids.length} monitor{ids.length === 1 ? '' : 's'}
            </span>
          </div>
          {ids.length === 0 ? (
            <p className="muted small">No member monitors selected.</p>
          ) : (
            <div className="group-members">
              {ids.map((mid) => {
                const mem = memberMap[mid];
                if (!mem) {
                  return (
                    <div className="group-member-row" key={mid}>
                      <span className="muted small">Monitor #{mid} is not available</span>
                    </div>
                  );
                }
                return (
                  <a className="group-member-row" href={'/monitors/' + mem.id} key={mem.id}>
                    <span className="picker-main">
                      <span className="name">{mem.name}</span>
                      <span className="muted small">
                        {kindLabel(mem.kind)} · {monitorTarget(mem)}
                      </span>
                    </span>
                    <StatusPill status={mem.last_status} />
                  </a>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {m.kind === 'push'
        ? (() => {
            const tokenPath = m.push_url || (m.push_token ? '/api/push/' + m.push_token : '');
            const fullUrl = tokenPath
              ? (window.location.origin && window.location.origin !== 'null' ? window.location.origin : '') + tokenPath
              : '';
            const grace = Number(m.push_grace_sec) || 0;
            const lastHeartbeat =
              Number(m.push_last_heartbeat_at) > 0 ? fmtRelative(m.push_last_heartbeat_at) : 'never';
            return (
              <section className="card glass push-card" aria-labelledby="md-push-title">
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                  <h2 className="section-title" id="md-push-title" style={{ margin: 0 }}>
                    Heartbeat endpoint
                  </h2>
                  <span className="pill pending">SECRET</span>
                </div>
                <p className="muted small">
                  Have your scheduled job send an HTTP <span className="mono">POST</span> to this URL on each run. buptime
                  expects a heartbeat at least every {m.interval_sec}s
                  {grace > 0 ? ' plus a ' + grace + 's grace period' : ''}. Missing it triggers the normal down incident and
                  alerts; the next valid heartbeat recovers the monitor.
                </p>
                {fullUrl ? (
                  <div className="push-url-row">
                    <code className="push-url" id="md-push-url">
                      {fullUrl}
                    </code>
                    <button className="btn sm" id="md-copy-push" type="button" onClick={() => void copyPushUrl(fullUrl)}>
                      Copy URL
                    </button>
                  </div>
                ) : (
                  <p className="form-error">No push token is available for this monitor.</p>
                )}
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn ghost sm" id="md-rotate-push" type="button" disabled={rotating} onClick={() => void rotatePush()}>
                    {rotating ? 'Regenerating…' : 'Regenerate token'}
                  </button>
                  <span className="muted small">Last heartbeat: {lastHeartbeat}</span>
                </div>
                <p className="muted small" style={{ margin: '10px 0 0' }}>
                  Anyone with this URL can send heartbeats. Keep it secret, use HTTPS when jobs run over a network, and
                  regenerate it if it may have leaked. The token is stored in SQLite and returned only on authenticated admin
                  requests.
                </p>
              </section>
            );
          })()
        : null}

      {usesTls
        ? (() => {
            const cs = String(m.cert_expiry_state || 'unavailable');
            const rawDays = m.cert_days_remaining;
            const days = rawDays == null ? null : Number(rawDays);
            const certPill =
              cs === 'expired' ? (
                <span className="pill down">EXPIRED</span>
              ) : cs === 'warning' ? (
                <span className="pill warn">WARNING</span>
              ) : cs === 'valid' ? (
                <span className="pill up">VALID</span>
              ) : (
                <span className="pill badge">UNAVAILABLE</span>
              );
            let certDetail = (
              <span className="muted small">
                No certificate expiry collected yet. Reachable HTTPS probes report the leaf certificate expiry; unreachable
                probes keep the last known value.
              </span>
            );
            if (cs !== 'unavailable' && Number(m.cert_not_after) > 0) {
              const dayWord = days != null && Math.abs(days) === 1 ? 'day' : 'days';
              const daysText =
                days == null || !Number.isFinite(days)
                  ? 'days remaining unavailable'
                  : days < 0
                    ? `expired ${Math.abs(days)} ${dayWord} ago`
                    : `${days} ${dayWord} remaining`;
              certDetail = <>Expires {fmtTime(m.cert_not_after)} · {daysText}</>;
            }
            const warnDays = Number.isFinite(Number(m.cert_warn_days)) ? Number(m.cert_warn_days) : 14;
            return (
              <section className="card glass cert-card" aria-labelledby="md-cert-title">
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                  <h2 className="section-title" id="md-cert-title" style={{ margin: 0 }}>
                    TLS certificate
                  </h2>
                  {certPill}
                </div>
                <p className="muted small" style={{ margin: 0 }}>
                  {certDetail}
                </p>
                <p className="muted small" style={{ margin: '6px 0 0' }}>
                  Warning threshold: {warnDays} day{warnDays === 1 ? '' : 's'}. Certificate alerts use channels with “on down”
                  enabled.
                </p>
              </section>
            );
          })()
        : null}

      {detail.incidents && detail.incidents.length ? (
        <section className="card glass">
          <h2 className="section-title">Incidents</h2>
          {detail.incidents.slice(0, 5).map((inc: Incident) => (
            <div className={'incident-row ' + (inc.end ? 'resolved' : 'ongoing')} key={inc.id}>
              <div className="incident-main">
                {fmtShortStamp(inc.start)} · {fmtDuration((inc.end || nowSec) - inc.start)}
                {inc.end ? ' · Resolved ' + fmtShortStamp(inc.end) : ' · Recovery unconfirmed'}
              </div>
              {inc.acknowledged_at ? (
                <span className="muted small">Acknowledged {fmtShortStamp(inc.acknowledged_at)}</span>
              ) : inc.end ? null : (
                <button
                  className="btn sm"
                  data-ack={inc.id}
                  type="button"
                  onClick={async () => {
                    try {
                      await api('/api/incidents/acknowledge?id=' + inc.id, { method: 'POST' });
                      refreshRef.current();
                    } catch (err) {
                      if ((err as { status?: number }).status === 401) onUnauthorized();
                      else toast(errorMessage(err), true);
                    }
                  }}
                >
                  Acknowledge
                </button>
              )}
            </div>
          ))}
        </section>
      ) : null}

      <div className="stat-grid">
        {['24h', '7d', '14d'].map((statRange) => {
          const s: Stats = (stats[statRange] as Stats | undefined) || {
            uptime_pct: 100,
            samples: 0,
            avg_ms: 0,
            min_ms: 0,
            max_ms: 0,
            up: 0,
            down: 0,
            pending: 0,
            latency_samples: 0,
            p50_ms: null,
            p90_ms: null,
            p95_ms: null,
            p99_ms: null,
          };
          const hasPercentiles = Number(s.latency_samples) > 0;
          return (
            <div className="stat-box" key={statRange}>
              <h4>Last {statRange}</h4>
              <div className="big">
                {fmtPct(s.uptime_pct, s.up + s.down)}{' '}
                <span className="muted small" style={{ fontWeight: 500 }}>
                  uptime
                </span>
              </div>
              <div className="sub">
                {s.up} up · {s.down} down{s.pending ? ` · ${s.pending} pending` : ''}
              </div>
              <div className="sub">
                avg {fmtMs(s.avg_ms)} · min {fmtMs(s.min_ms)} · max {fmtMs(s.max_ms)}
              </div>
              <div className="sub">
                {hasPercentiles
                  ? `p50 ${fmtMs(s.p50_ms)} · p90 ${fmtMs(s.p90_ms)} · p95 ${fmtMs(s.p95_ms)} · p99 ${fmtMs(s.p99_ms)}`
                  : 'Percentiles unavailable (no retained completed checks)'}
              </div>
            </div>
          );
        })}
      </div>

      <section className="card glass">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h2 className="section-title" style={{ margin: 0 }}>
            Latency
          </h2>
          <div className="seg" role="group" aria-label="Time range">
            {['24h', '7d', '14d'].map((r) => (
              <button
                key={r}
                type="button"
                data-range={r}
                className={range === r ? 'active' : ''}
                onClick={() => {
                  if (r === range) return;
                  navigate(`/monitors/${id}?range=${encodeURIComponent(r)}`, { replace: true, preserveScroll: true });
                }}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
        <div className="chart-wrap">
          {loadedRange === range && chart ? chartSvg(chart.points, range, nowSec) : <p className="muted">Loading chart…</p>}
        </div>
        <div className="chart-legend">
          <span>
            <span className="legend-dot" style={{ background: '#ff5573' }} />
            mean and min–max (ms)
          </span>
          <span>
            <span className="legend-dot" style={{ background: '#ff4d6d' }} />
            interval with failures
          </span>
          <span>{chart ? chart.points.length : 0} populated intervals</span>
        </div>
      </section>

      {renderAnalytics()}

      <section className="card glass">
        <h2 className="section-title">Availability</h2>
        <AvailabilityStrip days={detail.days as DaySummary[] | undefined} now={nowSec} />
        <p className="muted small">
          {(detail.days || []).filter((d) => d.up + d.down > 0).length} days with completed checks in the last year ·{' '}
          {(detail.days || []).filter((d) => d.down > 0).length} days with failures
        </p>
      </section>

      <section className="card glass">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 className="section-title" style={{ margin: 0 }}>
            Notifications for this monitor
          </h2>
          <button className="btn sm" id="md-policy" type="button" onClick={() => setModal('policy')}>
            Alert rules
          </button>
        </div>
        {channels.length === 0 ? (
          <p className="muted small">
            No notification channels configured yet. Create one in <a href="/notifications">Notifications</a>.
          </p>
        ) : (
          <>
            <div className="notify-assoc" id="md-notify">
              {channels.map((ch) => {
                const row = linksDraft?.[Number(ch.id)] || {
                  enabled: false,
                  on_down: false,
                  on_up: false,
                };
                const updateRow = (patch: Partial<typeof row>) => {
                  setLinksDraft((current) => {
                    const base = current ? { ...current } : {};
                    base[Number(ch.id)] = { ...row, ...patch };
                    return base;
                  });
                };
                return (
                  <div className="notify-assoc-row" data-ch={ch.id} key={ch.id}>
                    <label className="checkbox-line">
                      <input
                        type="checkbox"
                        className="nc-enabled"
                        checked={row.enabled}
                        onChange={(e) => updateRow({ enabled: e.target.checked })}
                      />{' '}
                      <span className="name">{ch.name}</span>
                    </label>
                    <span className="kind-badge">{ch.kind}</span>
                    <label className="checkbox-line small">
                      <input
                        type="checkbox"
                        className="nc-down"
                        checked={row.on_down}
                        onChange={(e) => updateRow({ on_down: e.target.checked })}
                      />{' '}
                      on down
                    </label>
                    <label className="checkbox-line small">
                      <input
                        type="checkbox"
                        className="nc-up"
                        checked={row.on_up}
                        onChange={(e) => updateRow({ on_up: e.target.checked })}
                      />{' '}
                      on up
                    </label>
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button
                className="btn primary sm"
                id="md-notify-save"
                type="button"
                disabled={savingLinks}
                onClick={() => void saveLinks()}
              >
                {savingLinks ? 'Saving…' : 'Save associations'}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="card glass">
        <h2 className="section-title">Recent heartbeats</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Status</th>
                <th>Latency</th>
                <th>Code</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {heartbeats.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted">
                    No heartbeats yet. Click “Check now” or wait for the scheduler.
                  </td>
                </tr>
              ) : (
                heartbeats
                  .slice()
                  .reverse()
                  .slice(0, 60)
                  .map((h, idx) => (
                    <tr key={h.id ?? `${h.ts}-${idx}`}>
                      <td className="muted small">{fmtTime(h.ts)}</td>
                      <td>
                        <StatusPill status={h.status} />
                      </td>
                      <td>{fmtMs(h.latency_ms)}</td>
                      <td className="mono">{h.status_code ? String(h.status_code) : '—'}</td>
                      <td className="small">{h.message || ''}</td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {modal === 'policy' ? (
        <PolicyModal
          monitor={m}
          policy={detail.policy}
          channels={channels}
          onClose={() => setModal(null)}
          onSaved={() => refreshRef.current()}
        />
      ) : null}
      {modal === 'silence' || modal === 'maintenance' ? (
        <ScheduleModal
          kind={modal}
          monitorId={id}
          onClose={() => setModal(null)}
          onSaved={() => refreshRef.current()}
        />
      ) : null}
    </>
  );
}

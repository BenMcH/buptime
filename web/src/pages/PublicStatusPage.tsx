import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, errorMessage } from '../api';
import {
  fmtDuration,
  fmtMs,
  fmtPct,
  fmtRelative,
  fmtShortStamp,
  fmtTime,
  kindLabel,
  memberIds,
  num,
  pctTone,
  setMetaDescription,
} from '../format';
import { usePolling } from '../hooks';
import type { PublicMonitor, PublicStatusResponse, Stats } from '../types';
import { AvailabilityStrip } from '../components/AvailabilityStrip';
import { BrandMark, CheckTickIcon, OverallGlyph, StatusPill } from '../components/Icons';

function PublicError({ title, message }: { title: string; message: string }) {
  return (
    <div className="status-shell">
      <header className="status-header">
        <div className="status-top">
          <div className="status-brand">
            <BrandMark />
          </div>
        </div>
      </header>
      <div className="empty glass status-error">
        <h3>{title}</h3>
        <p>{message}</p>
      </div>
    </div>
  );
}

export function PublicStatusPage({ slug }: { slug: string }) {
  const [data, setData] = useState<PublicStatusResponse | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const aliveRef = useRef(true);
  const dataRef = useRef<PublicStatusResponse | null>(null);
  const metaRef = useRef({ title: 'Status — buptime', description: 'Lightweight self-hosted uptime monitoring' });

  useEffect(() => {
    aliveRef.current = true;
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15000);
    return () => {
      aliveRef.current = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setData(null);
    setLoaded(false);
    setNotFound(false);
    setError('');
    setStale(false);
    dataRef.current = null;
  }, [slug]);

  useEffect(() => {
    document.title = metaRef.current.title;
    setMetaDescription(metaRef.current.description);
  }, [loaded, data, error, notFound, stale]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const res = await fetch('/api/public/status/' + encodeURIComponent(slug) + '?history=daily', {
          headers: { Accept: 'application/json' },
          signal,
        });
        if (res.status === 404) {
          if (!aliveRef.current) return;
          metaRef.current = { title: 'Status page not found — buptime', description: 'Status page not found' };
          setNotFound(true);
          setLoaded(true);
          setData(null);
          setError('');
          return;
        }
        if (!res.ok) throw new Error('request failed (' + res.status + ')');
        const body = (await res.json()) as PublicStatusResponse;
        if (!aliveRef.current) return;
        dataRef.current = body;
        const page = body.page || {};
        metaRef.current = {
          title: (page.title || 'Status') + ' — buptime',
          description: page.description || (page.title || 'Service') + ' status page',
        };
        setData(body);
        setStale(false);
        setError('');
        setLoaded(true);
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError') return;
        if (!aliveRef.current) return;
        if (dataRef.current) {
          setStale(true);
          setLoaded(true);
        } else {
          metaRef.current = { title: 'Unable to load status — buptime', description: 'Unable to load status' };
          setError(errorMessage(err));
          setLoaded(true);
        }
      }
    },
    [slug],
  );

  usePolling(load, 30000, { resetKey: slug });

  if (!loaded) {
    return null;
  }
  if (notFound) {
    return <PublicError title="Status page not found" message="This status page does not exist or is hidden." />;
  }
  if (!data) {
    return <PublicError title="Unable to load status" message={error} />;
  }

  const page = data.page || {};
  const monitors = Array.isArray(data.monitors) ? data.monitors : [];
  let overall: string = data.overall_status === 'up' || data.overall_status === 'down' ? data.overall_status : 'pending';
  const nowSec = Math.floor(Date.now() / 1000);
  const generatedAt = Number(data.generated_at) || nowSec;
  const accent = /^#[0-9a-fA-F]{6}$/.test(page.accent_color || '') ? (page.accent_color as string) : '#c8102e';
  const total = monitors.length;
  const serviceWord = (n: number) => (n === 1 ? 'service' : 'services');
  const counts = { up: 0, down: 0, pending: 0 };
  for (const m of monitors) {
    const st = m.status === 'up' || m.status === 'down' ? m.status : 'pending';
    counts[st] += 1;
  }
  let overallText = 'Checking systems…';
  let overallSub = 'Waiting for the next check';
  if (stale) {
    overall = 'pending';
    overallText = 'Current status unavailable';
    overallSub = `Showing the last update from ${fmtTime(generatedAt)}. Retrying in 30 seconds.`;
  } else if (overall === 'up') {
    overallText = 'All systems operational';
    overallSub = `${counts.up} of ${total} ${serviceWord(total)} responding normally`;
  } else if (overall === 'down') {
    overallText = 'Some systems are down';
    overallSub = `${counts.down} of ${total} ${serviceWord(total)} currently down${counts.pending ? ' · ' + counts.pending + ' pending' : ''}`;
  } else if (monitors.some((m) => m.status === 'maintenance')) {
    overallText = 'Maintenance in progress';
    overallSub = `${monitors.filter((m) => m.status === 'maintenance').length} of ${total} ${serviceWord(total)} under maintenance`;
  } else if (total > 0) {
    overallText = 'Monitoring incomplete';
    overallSub = `${counts.pending} of ${total} ${serviceWord(total)} awaiting a current result${counts.up ? ' · ' + counts.up + ' operational' : ''}`;
  }

  let sumUp = 0;
  let sumTotal = 0;
  let latSum = 0;
  let latWeight = 0;
  for (const m of monitors) {
    const s24 = (m.stats?.['24h'] || {}) as Partial<Stats>;
    const up = num(s24.up, 0);
    const down = num(s24.down, 0);
    const checks = up + down;
    sumUp += up;
    sumTotal += checks;
    const avgMs = Number(s24.avg_ms);
    if (checks > 0 && Number.isFinite(avgMs) && avgMs > 0) {
      latSum += avgMs * checks;
      latWeight += checks;
    }
  }
  const overallUptime = sumTotal > 0 ? (sumUp / sumTotal) * 100 : NaN;
  const overallAvgMs = latWeight > 0 ? latSum / latWeight : NaN;

  const byId = new Map<number, PublicMonitor>();
  for (const m of monitors) {
    if (m && m.id != null) byId.set(Number(m.id), m);
  }

  const incidents = (data.incidents || [])
    .map((i) => ({
      ...i,
      monitor: byId.get(Number(i.monitor_id)),
      ongoing: !i.end,
      update: typeof i.public_update === 'string' ? i.public_update.trim() : '',
    }))
    .filter((i) => !!i.monitor);

  return (
    <div className="status-shell" style={{ ['--page-accent' as any]: accent }}>
      <header className="status-header">
        <div className="status-top">
          <div className="status-brand">
            {page.logo_url ? <img className="status-logo" src={page.logo_url} alt="" /> : <BrandMark />}
          </div>
          <span className={'status-live' + (stale ? ' stale' : '')} title={stale ? 'Automatic refresh failed' : 'Refreshes automatically every 30 seconds'}>
            <span className="status-live-dot" aria-hidden="true" />
            {stale ? 'Stale' : 'Live'}
          </span>
        </div>
        <h1 className="status-title">{page.title || 'Status'}</h1>
        {page.description ? <p className="status-desc">{page.description}</p> : null}
      </header>

      {total === 0 ? (
        <div className="empty glass status-error">
          <h3>No services listed</h3>
          <p>This status page has no monitors assigned yet.</p>
        </div>
      ) : (
        <>
          <section className={`overall ${overall}`} role="status" aria-live="polite">
            <span className="overall-icon">
              <OverallGlyph overall={overall} />
            </span>
            <div className="overall-copy">
              <div className="overall-title">{overallText}</div>
              <div className="overall-sub">{overallSub}</div>
            </div>
          </section>

          <div className="status-summary" aria-label="Status summary">
            <div className="summary-tile">
              <div className="k">Services up</div>
              <div className="v">
                {counts.up} / {total}
              </div>
              <div className="s">
                {counts.down ? counts.down + ' down' : counts.pending ? counts.pending + ' pending' : 'all operational'}
              </div>
            </div>
            <div className="summary-tile">
              <div className="k">24h uptime</div>
              <div className={'v ' + pctTone(overallUptime, sumTotal)}>{fmtPct(overallUptime, sumTotal)}</div>
              <div className="s">weighted across services</div>
            </div>
            <div className="summary-tile">
              <div className="k">Avg response</div>
              <div className="v">{latWeight > 0 ? fmtMs(overallAvgMs) : '—'}</div>
              <div className="s">24h average latency</div>
            </div>
          </div>

          {monitors.map((m) => {
            const st = m.status === 'up' || m.status === 'down' ? m.status : 'pending';
            const s24 = (m.stats?.['24h'] || {}) as Partial<Stats>;
            const s7 = (m.stats?.['7d'] || {}) as Partial<Stats>;
            const s14 = (m.stats?.['14d'] || {}) as Partial<Stats>;
            let groupHtml: ReactNode = null;
            if (m.kind === 'group') {
              const ids = memberIds(m);
              if (ids.length) {
                const shown = ids.map((id) => byId.get(Number(id))).filter(Boolean) as PublicMonitor[];
                const names = shown.map((x) => x.name);
                const missing = ids.length - shown.length;
                if (names.length) {
                  groupHtml = (
                    <div className="pub-members">
                      <span>Includes</span>{' '}
                      {names.map((name, idx) => (
                        <span key={idx}>
                          {idx > 0 ? ', ' : ' '}
                          <b>{name}</b>
                        </span>
                      ))}
                      {missing > 0 ? ` +${missing} more` : ''}
                    </div>
                  );
                }
              }
            }
            const avg24 = num(s24.samples, 0) > 0 ? Number(s24.avg_ms) : NaN;
            let certPublicHtml: ReactNode = null;
            if (m.cert_expiry_state && m.cert_expiry_state !== 'unavailable') {
              const cs = String(m.cert_expiry_state);
              const rawDays = m.cert_days_remaining;
              const days = rawDays == null ? null : Number(rawDays);
              const certLabel =
                cs === 'expired' ? 'TLS certificate expired' : cs === 'warning' ? 'TLS certificate warning' : 'TLS certificate valid';
              let daysText = '';
              if (days != null && Number.isFinite(days)) {
                const dayWord = Math.abs(days) === 1 ? 'day' : 'days';
                daysText = days < 0 ? ` · expired ${Math.abs(days)} ${dayWord} ago` : ` · ${days} ${dayWord} remaining`;
              }
              certPublicHtml = <div className={`pub-cert ${cs}`}>{certLabel + daysText}</div>;
            }
            const cardClass = 'pub-monitor glass' + (st === 'down' ? ' down' : st === 'pending' ? ' pending' : '');
            return (
              <article className={cardClass} key={String(m.id ?? m.name ?? '')}>
                <div className="pub-mon-head">
                  <div className="pub-mon-id">
                    <span className={'status-dot ' + st} aria-hidden="true" />
                    <div className="pub-mon-info">
                      <div className="pub-mon-name">
                        {m.name} <span className="kind-badge">{kindLabel(m.kind)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="pub-mon-side">
                    {Number(m.latency_ms) > 0 ? <span className="pub-latency">{fmtMs(m.latency_ms)}</span> : null}
                    <StatusPill status={m.status || 'pending'} />
                  </div>
                </div>
                {groupHtml}
                {certPublicHtml}
                <div className="pub-metrics">
                  <div className="pub-uptime-main">
                    <div className="pub-uptime-label">24h uptime</div>
                    <div className={'pub-uptime-value ' + pctTone(s24.uptime_pct, (s24.up || 0) + (s24.down || 0))}>
                      {fmtPct(s24.uptime_pct, (s24.up || 0) + (s24.down || 0))}
                    </div>
                  </div>
                  <div className="pub-metric-grid">
                    <div>
                      <span>7 days</span>
                      <b>{fmtPct(s7.uptime_pct, (s7.up || 0) + (s7.down || 0))}</b>
                    </div>
                    <div>
                      <span>14 days</span>
                      <b>{fmtPct(s14.uptime_pct, (s14.up || 0) + (s14.down || 0))}</b>
                    </div>
                    <div>
                      <span>Avg response</span>
                      <b>{Number.isFinite(avg24) && avg24 > 0 ? fmtMs(avg24) : '—'}</b>
                    </div>
                    <div>
                      <span>Last checked</span>
                      <b>{fmtRelative(m.last_checked_at)}</b>
                    </div>
                  </div>
                </div>
                {m.maintenance_end ? (
                  <p className="muted small">
                    Maintenance · {fmtTime(m.maintenance_start)} – {fmtTime(m.maintenance_end)}
                    {m.maintenance_message ? ' · ' + m.maintenance_message : ''}
                  </p>
                ) : null}
                <AvailabilityStrip days={m.days} now={generatedAt} />
              </article>
            );
          })}

          <section className="incidents-section" aria-label="Recent incidents">
            <div className="incidents-head">
              <h2>Recent incidents</h2>
              <span className="muted">Confirmed outages and public updates</span>
            </div>
            {incidents.length === 0 ? (
              <div className="incidents-empty glass">
                <span className="tick" aria-hidden="true">
                  <CheckTickIcon />
                </span>
                <span>No confirmed incidents recorded.</span>
              </div>
            ) : (
              <>
                <div className="incident-list">
                  {incidents.slice(0, 6).map((inc) => {
                    const m = inc.monitor!;
                    const end = inc.ongoing ? nowSec : inc.end || nowSec;
                    const dur = Math.max(0, end - inc.start);
                    const when = inc.ongoing
                      ? 'Ongoing for ' + fmtDuration(dur) + ' · started ' + fmtShortStamp(inc.start)
                      : 'Started ' + fmtShortStamp(inc.start) + ' · resolved ' + fmtShortStamp(inc.end) + ' · lasted ' + fmtDuration(dur);
                    return (
                      <div
                        className={'incident-row ' + (inc.ongoing ? 'ongoing' : 'resolved')}
                        key={`${m.id ?? m.name}-${inc.start}`}
                        style={{ alignItems: 'flex-start' }}
                      >
                        <span className="incident-dot" aria-hidden="true" />
                        <div className="incident-main">
                          <div className="incident-title">
                            {m.name}
                            {inc.ongoing ? ' · recovery unconfirmed' : ' experienced downtime'}
                          </div>
                          <div className="incident-sub">{when}</div>
                          {inc.update ? (
                            <div
                              style={{
                                marginTop: 7,
                                padding: '8px 10px',
                                borderLeft: '3px solid var(--page-accent, #c8102e)',
                                background: 'rgba(255,255,255,.035)',
                                borderRadius: 8,
                                whiteSpace: 'pre-wrap',
                                overflowWrap: 'anywhere',
                                fontSize: '.84rem',
                              }}
                            >
                              <strong
                                style={{
                                  display: 'block',
                                  fontSize: '.66rem',
                                  textTransform: 'uppercase',
                                  letterSpacing: '.08em',
                                  color: 'var(--muted)',
                                  marginBottom: 2,
                                }}
                              >
                                Public update
                              </strong>
                              {inc.update}
                            </div>
                          ) : null}
                        </div>
                        <span className="incident-status">
                          {inc.ongoing ? <span className="pill down">Ongoing</span> : <span className="pill badge">Resolved</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {incidents.length > 6 ? (
                  <div className="incidents-more muted">Showing the 6 most recent of {incidents.length} recorded incidents.</div>
                ) : null}
              </>
            )}
          </section>
        </>
      )}

      <footer className="status-footer">
        <span>
          Powered by <a href="/">buptime</a>
        </span>
        <span>Updated {fmtShortStamp(generatedAt)} · auto-refreshes every 30s</span>
      </footer>
    </div>
  );
}

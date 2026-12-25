import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useToast } from '../context';
import { fmtDuration, fmtTime } from '../format';
import { useMeta, usePolling } from '../hooks';
import type { Incident } from '../types';

function IncidentCard({
  incident: i,
  now,
  onChanged,
}: {
  incident: Incident;
  now: number;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const { onUnauthorized } = useAuth();
  const [expanded, setExpanded] = useState(!i.end && !i.acknowledged_at);
  const [notes, setNotes] = useState(i.notes || '');
  const [resolution, setResolution] = useState(i.resolution || '');
  const [publicUpdate, setPublicUpdate] = useState(i.public_update || '');
  const [saving, setSaving] = useState(false);
  const [acking, setAcking] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    setNotes(i.notes || '');
    setResolution(i.resolution || '');
    setPublicUpdate(i.public_update || '');
  }, [i.id]);

  const id = Number(i.id);
  const monitorName = i.monitor_name || 'Monitor #' + i.monitor_id;
  const label = i.end ? 'Resolved' : i.acknowledged_at ? 'Acknowledged' : 'Open';
  const firstFailure = Number(i.first_failure_at) || Number(i.start) || 0;
  const failedChecks = Number(i.failed_checks) || 0;
  const duration = fmtDuration(Math.max(0, (i.end || now) - i.start));
  const deliveries = Array.isArray(i.deliveries) ? i.deliveries : [];

  const metaBits: string[] = [];
  metaBits.push('Started ' + fmtTime(i.start));
  if (i.end) metaBits.push('Resolved ' + fmtTime(i.end));
  metaBits.push('Lasted ' + duration);
  if (firstFailure && firstFailure !== Number(i.start)) metaBits.push('First failed check ' + fmtTime(firstFailure));
  if (failedChecks > 0) metaBits.push(`${failedChecks} failed check${failedChecks === 1 ? '' : 's'}`);
  if (i.acknowledged_at) metaBits.push('Acknowledged ' + fmtTime(i.acknowledged_at));

  const acknowledge = async () => {
    if (acking) return;
    setAcking(true);
    try {
      await api('/api/incidents/acknowledge?id=' + id, { method: 'POST' });
      onChanged();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
      setAcking(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await api('/api/incidents/update', {
        method: 'POST',
        body: { id, notes, resolution, public_update: publicUpdate },
      });
      toast('Incident updated');
      onChanged();
    } catch (err) {
      if ((err as { status?: number }).status === 401) onUnauthorized();
      else toast(errorMessage(err), true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <article className={'incident-row ' + (i.end ? 'resolved' : 'ongoing')} style={{ display: 'block' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, flexWrap: 'wrap' }}>
        <span className="incident-dot" aria-hidden="true" />
        <div className="incident-main">
          <a className="incident-title" href={'/monitors/' + i.monitor_id}>
            {monitorName}
          </a>
          <div className="incident-sub" style={{ display: 'flex', gap: '4px 12px', flexWrap: 'wrap', marginTop: 3 }}>
            {metaBits.map((bit, idx) => (
              <span key={idx}>{bit}</span>
            ))}
          </div>
          {i.failure_reason ? (
            <div className="incident-sub" style={{ marginTop: 4 }}>
              <strong style={{ color: '#e7c9ce' }}>Reason:</strong> {i.failure_reason}
            </div>
          ) : null}
        </div>
        <span className={'pill ' + (i.end ? 'up' : 'down')}>{label}</span>
        {!i.end && !i.acknowledged_at ? (
          <button className="btn sm" data-ack={id} disabled={acking} onClick={() => void acknowledge()}>
            {acking ? 'Acknowledging…' : 'Acknowledge'}
          </button>
        ) : null}
      </div>
      {i.public_update ? (
        <div
          style={{
            marginTop: 9,
            padding: '9px 11px',
            border: '1px solid var(--border)',
            borderRadius: 11,
            background: 'rgba(255,255,255,.025)',
          }}
        >
          <div
            style={{
              fontSize: '.68rem',
              fontWeight: 750,
              textTransform: 'uppercase',
              letterSpacing: '.08em',
              color: 'var(--muted)',
            }}
          >
            Public update
          </div>
          <div style={{ marginTop: 3, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{i.public_update}</div>
        </div>
      ) : null}
      <details
        data-incident-id={id}
        open={expanded}
        onToggle={(e) => setExpanded((e.currentTarget as HTMLDetailsElement).open)}
        style={{ marginTop: 9 }}
      >
        <summary style={{ cursor: 'pointer', fontSize: '.8rem', fontWeight: 650, color: 'var(--muted)' }}>
          Notes, resolution, public update{deliveries.length ? ` & deliveries (${deliveries.length})` : ''}
        </summary>
        <form data-incident-update={id} style={{ marginTop: 10 }} onSubmit={save}>
          <div className="field">
            <label htmlFor={`inc-notes-${id}`}>Operator notes (private)</label>
            <textarea
              id={`inc-notes-${id}`}
              data-field="notes"
              maxLength={4000}
              placeholder="Internal context. Never shown on public pages."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`inc-resolution-${id}`}>Resolution summary (private)</label>
            <textarea
              id={`inc-resolution-${id}`}
              data-field="resolution"
              maxLength={4000}
              placeholder="What fixed the outage and any follow-up."
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`inc-public-${id}`}>Public update</label>
            <textarea
              id={`inc-public-${id}`}
              data-field="public_update"
              maxLength={4000}
              placeholder="Customer-facing update shown on status pages."
              value={publicUpdate}
              onChange={(e) => setPublicUpdate(e.target.value)}
            />
            <span className="hint">Only this text is public. Notes and resolution stay private to admins.</span>
          </div>
          <div className="row" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary sm" type="submit" disabled={saving} aria-busy={saving}>
              {saving ? 'Saving…' : 'Save update'}
            </button>
            <span className="hint">Clearing a field removes that text from future public responses.</span>
          </div>
        </form>
        <div style={{ marginTop: 10 }}>
          <div className="field-label" style={{ marginBottom: 2 }}>
            Related delivery history
          </div>
          {deliveries.length ? (
            deliveries.map((d) => (
              <div
                key={d.id}
                className="incident-sub"
                style={{ display: 'flex', alignItems: 'center', gap: '6px 10px', flexWrap: 'wrap', marginTop: 4 }}
              >
                <span className={'pill ' + (d.ok ? 'up' : 'down')}>{d.ok ? 'Delivered' : 'Failed'}</span>
                <span>
                  <strong>{d.channel_name || 'Channel #' + d.channel_id}</strong> · {d.event || 'alert'} ·{' '}
                  {fmtTime(d.created_at)}
                </span>
                {d.error ? (
                  <span className="form-error" style={{ margin: 0, padding: '2px 7px' }}>
                    {d.error}
                  </span>
                ) : null}
              </div>
            ))
          ) : (
            <div className="hint" style={{ marginTop: 6 }}>
              No alert deliveries recorded during this incident.
            </div>
          )}
        </div>
      </details>
    </article>
  );
}

export function IncidentsPage() {
  const { onUnauthorized } = useAuth();
  useMeta('Incidents — buptime', 'Lightweight self-hosted uptime monitoring');
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const data = await api<{ incidents: Incident[] }>('/api/incidents', { signal });
        setIncidents(data.incidents || []);
        setError('');
        setLoaded(true);
        setNow(Math.floor(Date.now() / 1000));
      } catch (err) {
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        setError(errorMessage(err));
        setLoaded(true);
      }
    },
    [onUnauthorized],
  );
  const refresh = usePolling(load, 15000);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Incidents</h1>
          <p className="subtitle">
            Up to 100 outages. Add private notes, a public update, and review alert delivery history.
          </p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="form-error" data-sync-error>
          Incident sync failed. Retrying automatically. {error}
        </p>
      ) : null}
      {!loaded ? (
        <div className="empty">
          <h3>Loading incidents…</h3>
        </div>
      ) : incidents.length === 0 ? (
        <div className="empty">No incidents recorded.</div>
      ) : (
        <div className="incident-list">
          {incidents.map((incident) => (
            <IncidentCard
              key={incident.id}
              incident={incident}
              now={now}
              onChanged={() => refresh()}
            />
          ))}
        </div>
      )}
    </div>
  );
}

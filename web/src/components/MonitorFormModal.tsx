import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useToast } from '../context';
import { kindLabel, memberIds, monitorTarget } from '../format';
import { useRouter } from '../router';
import type { Monitor, RequestHeader } from '../types';
import { Modal } from './Modal';
import { StatusPill } from './Icons';

const KINDS = [
  ['http', 'HTTP'],
  ['https', 'HTTPS'],
  ['tcp', 'TCP port'],
  ['ping', 'ICMP ping'],
  ['dns', 'DNS query'],
  ['group', 'Group'],
  ['push', 'Push heartbeat'],
] as const;

const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'PTR'];

interface FormState {
  name: string;
  kind: string;
  target: string;
  port: string;
  interval_sec: string;
  timeout_ms: string;
  retries: string;
  push_grace_sec: string;
  cert_warn_days: string;
  enabled: boolean;
  method: string;
  expected_status: string;
  keyword: string;
  dns_type: string;
  dns_server: string;
  notes: string;
  headers: RequestHeader[];
  member_ids: number[];
}

function defaultForm(): FormState {
  return {
    name: '',
    kind: 'http',
    target: '',
    port: '',
    interval_sec: '60',
    timeout_ms: '10000',
    retries: '0',
    push_grace_sec: '60',
    cert_warn_days: '14',
    enabled: true,
    method: 'GET',
    expected_status: '0',
    keyword: '',
    dns_type: 'A',
    dns_server: '',
    notes: '',
    headers: [],
    member_ids: [],
  };
}

function formFromMonitor(monitor: Monitor, copy: boolean): FormState {
  return {
    name: copy ? monitor.name.slice(0, 193) + ' (copy)' : monitor.name || '',
    kind: monitor.kind || 'http',
    target: monitor.target || '',
    port: monitor.port ? String(monitor.port) : '',
    interval_sec: String(monitor.interval_sec ?? 60),
    timeout_ms: String(monitor.timeout_ms ?? 10000),
    retries: String(monitor.retries ?? 0),
    push_grace_sec: String(Number.isFinite(Number(monitor.push_grace_sec)) ? Number(monitor.push_grace_sec) : 60),
    cert_warn_days: String(Number.isFinite(Number(monitor.cert_warn_days)) ? Number(monitor.cert_warn_days) : 14),
    enabled: monitor.enabled !== false && (monitor.enabled as unknown) !== 0,
    method: String(monitor.method || 'GET').toUpperCase(),
    expected_status: String(monitor.expected_status || 0),
    keyword: monitor.keyword || '',
    dns_type: String(monitor.dns_type || 'A').toUpperCase(),
    dns_server: monitor.dns_server || '',
    notes: monitor.notes || '',
    headers: Array.isArray(monitor.headers)
      ? monitor.headers.filter((h) => h && typeof h.name === 'string').map((h) => ({ name: h.name, value: h.value || '' }))
      : [],
    member_ids: memberIds(monitor),
  };
}

export function MonitorFormModal({
  monitorId,
  copyId,
}: {
  monitorId: number | null;
  copyId: number | null;
}) {
  const { closeModal } = useRouter();
  const { toast } = useToast();
  const { bumpRevision } = useDataRevision();
  const { onUnauthorized } = useAuth();
  const isEdit = monitorId != null;
  const fallback = isEdit ? `/monitors/${monitorId}` : '/monitors';

  const [form, setForm] = useState<FormState | null>(null);
  const [candidates, setCandidates] = useState<Monitor[]>([]);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const aliveRef = useRef(true);
  const headersEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const sourceId = monitorId ?? copyId;
    const load = async () => {
      try {
        const [options, detail] = await Promise.all([
          api<{ monitors: Monitor[] }>('/api/monitors/options', { signal: controller.signal }),
          sourceId != null
            ? api<{ monitor: Monitor }>(`/api/monitors/${sourceId}`, { signal: controller.signal })
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        const all = options.monitors || [];
        setCandidates(all.filter((x) => x.id !== monitorId));
        if (detail) {
          setForm(formFromMonitor(detail.monitor, copyId != null));
        } else {
          setForm(defaultForm());
        }
        setLoadError('');
      } catch (err) {
        if (cancelled) return;
        const status = (err as { status?: number }).status;
        if (status === 401) {
          onUnauthorized();
          return;
        }
        setLoadError(errorMessage(err));
        toast('Could not load monitor: ' + errorMessage(err), true);
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [monitorId, copyId, onUnauthorized, toast]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || savingRef.current) return;
    const kind = form.kind;
    const isHttp = kind === 'http' || kind === 'https';
    const isDns = kind === 'dns';
    const isGroup = kind === 'group';
    const isPush = kind === 'push';
    const headers = isHttp
      ? form.headers.map((h) => ({ name: h.name.trim(), value: h.value })).filter((h) => h.name)
      : [];
    const payload = {
      name: form.name.trim(),
      kind,
      target: isGroup || isPush ? '' : form.target.trim(),
      port: kind === 'tcp' ? Number(form.port || 0) : 0,
      interval_sec: Number(form.interval_sec || 60),
      timeout_ms: isPush ? 10000 : Number(form.timeout_ms || 10000),
      retries: Number(form.retries || 0),
      push_grace_sec: Number(form.push_grace_sec || 0),
      enabled: form.enabled,
      method: isHttp ? form.method : 'GET',
      expected_status: isHttp ? Number(form.expected_status || 0) : 0,
      keyword: isHttp || isDns ? form.keyword : '',
      dns_type: isDns ? form.dns_type : 'A',
      dns_server: isDns ? form.dns_server.trim() : '',
      cert_warn_days: Number(form.cert_warn_days === '' ? 14 : form.cert_warn_days),
      headers,
      notes: form.notes,
      member_ids: isGroup ? form.member_ids : [],
    };
    savingRef.current = true;
    setSaving(true);
    try {
      if (isEdit) await api(`/api/monitors/${monitorId}`, { method: 'PUT', body: payload });
      else await api('/api/monitors', { method: 'POST', body: payload });
      bumpRevision();
      if (!aliveRef.current) return;
      closeModal(fallback);
      toast(isEdit ? 'Monitor updated' : 'Monitor created');
    } catch (err) {
      if (!aliveRef.current) return;
      if ((err as { status?: number }).status === 401) {
        onUnauthorized();
        return;
      }
      savingRef.current = false;
      setSaving(false);
      toast(errorMessage(err), true);
    }
  };

  if (!form) {
    return (
      <Modal title={isEdit ? 'Edit monitor' : 'Add monitor'} onClose={() => closeModal(fallback)}>
        {loadError ? (
          <div className="form-error" role="alert">
            {loadError}
          </div>
        ) : (
          <p className="muted small">Loading monitor…</p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => closeModal(fallback)}>
            Close
          </button>
        </div>
      </Modal>
    );
  }

  const kind = form.kind;
  const tcp = kind === 'tcp';
  const isHttp = kind === 'http' || kind === 'https';
  const isDns = kind === 'dns';
  const isPing = kind === 'ping';
  const isGroup = kind === 'group';
  const isPush = kind === 'push';
  const socketKind = isGroup || isPush;

  const targetPlaceholder =
    kind === 'https'
      ? 'https://example.com/health'
      : kind === 'http'
        ? 'http://example.com/health'
        : tcp
          ? '127.0.0.1 or hostname'
          : isPing
            ? 'example.com or 127.0.0.1'
            : isDns
              ? 'example.com'
              : '';
  const targetHint = isHttp
    ? 'Full URL for HTTP(S); https is supported via the HTTP client.'
    : tcp
      ? 'Hostname or IP address to open a TCP connection to.'
      : isPing
        ? 'Hostname or IP address to send one ICMP echo request to.'
        : isDns
          ? 'Hostname to resolve with the DNS query.'
          : '';

  const addHeader = () => {
    setForm((current) => (current ? { ...current, headers: [...current.headers, { name: '', value: '' }] } : current));
    requestAnimationFrame(() => {
      const names = headersEndRef.current?.querySelectorAll<HTMLInputElement>('.mf-header-name');
      names?.[names.length - 1]?.focus();
    });
  };

  return (
    <Modal title={isEdit ? 'Edit monitor' : 'Add monitor'} onClose={() => closeModal(fallback)}>
      <form id="monitor-form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="mf-name">Name</label>
          <input
            id="mf-name"
            type="text"
            required
            maxLength={200}
            value={form.name}
            onChange={(e) => update('name', e.target.value)}
          />
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="mf-kind">Type</label>
            <select id="mf-kind" value={form.kind} onChange={(e) => update('kind', e.target.value)}>
              {KINDS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field" id="mf-port-wrap" style={{ display: tcp ? '' : 'none' }}>
            <label htmlFor="mf-port">TCP port</label>
            <input
              id="mf-port"
              type="number"
              min={1}
              max={65535}
              value={form.port}
              onChange={(e) => update('port', e.target.value)}
            />
          </div>
        </div>
        <div className="field" id="mf-target-wrap" style={{ display: socketKind ? 'none' : '' }}>
          <label htmlFor="mf-target">Target</label>
          <input
            id="mf-target"
            type="text"
            required={!socketKind}
            maxLength={2048}
            value={form.target}
            placeholder={targetPlaceholder}
            onChange={(e) => update('target', e.target.value)}
          />
          <span className="hint" id="mf-target-hint">
            {targetHint}
          </span>
        </div>
        <div className="field" id="mf-push-wrap" style={{ display: isPush ? '' : 'none' }}>
          <span className="hint">
            Push monitors do not probe the network. Save the monitor, then POST to its secret push URL from your scheduled job.
            The URL is shown on the monitor detail page and only on authenticated admin responses.
          </span>
        </div>
        <div id="mf-dns-wrap" style={{ display: isDns ? '' : 'none' }}>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="mf-dns-type">DNS record type</label>
              <select id="mf-dns-type" value={form.dns_type} onChange={(e) => update('dns_type', e.target.value)}>
                {DNS_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="mf-dns-server">Resolver (optional)</label>
              <input
                id="mf-dns-server"
                type="text"
                maxLength={255}
                placeholder="default from /etc/resolv.conf"
                value={form.dns_server}
                onChange={(e) => update('dns_server', e.target.value)}
              />
              <span className="hint">IP or hostname, optionally with :port (e.g. 1.1.1.1 or 127.0.0.53:53).</span>
            </div>
          </div>
        </div>
        <div className="field" id="mf-group-wrap" style={{ display: isGroup ? '' : 'none' }}>
          <span className="field-label">Group members</span>
          <span className="hint">
            The group is down if any selected monitor is down. An empty group stays pending. Tap rows to select.
          </span>
          <div className="picker-list" id="mf-group-members" role="group" aria-label="Group members">
            {candidates.length === 0 ? (
              <div className="picker-empty muted small">
                No other monitors yet. Create a monitor first, then add it to a group.
              </div>
            ) : (
              candidates.map((x) => {
                const checked = form.member_ids.includes(Number(x.id));
                return (
                  <label className="picker-row" key={x.id}>
                    <input
                      type="checkbox"
                      className="mf-member"
                      value={x.id}
                      checked={checked}
                      onChange={(e) => {
                        const id = Number(x.id);
                        update(
                          'member_ids',
                          e.target.checked
                            ? [...form.member_ids, id]
                            : form.member_ids.filter((mid) => mid !== id),
                        );
                      }}
                    />
                    <span className="picker-main">
                      <span className="name">{x.name}</span>
                      <span className="muted small">
                        {kindLabel(x.kind)} · {monitorTarget(x)}
                      </span>
                    </span>
                    <StatusPill status={x.last_status} />
                  </label>
                );
              })
            )}
          </div>
        </div>
        <div className="grid-3">
          <div className="field">
            <label htmlFor="mf-interval" id="mf-interval-label">
              {isPush ? 'Expected heartbeat interval (s)' : 'Interval (s)'}
            </label>
            <input
              id="mf-interval"
              type="number"
              min={5}
              max={86400}
              required
              value={form.interval_sec}
              onChange={(e) => update('interval_sec', e.target.value)}
            />
          </div>
          <div className="field" id="mf-timeout-field" style={{ display: isPush ? 'none' : '' }}>
            <label htmlFor="mf-timeout">Timeout (ms)</label>
            <input
              id="mf-timeout"
              type="number"
              min={200}
              max={60000}
              required
              value={form.timeout_ms}
              onChange={(e) => update('timeout_ms', e.target.value)}
            />
          </div>
          <div className="field" id="mf-grace-field" style={{ display: isPush ? '' : 'none' }}>
            <label htmlFor="mf-grace">Grace period (s)</label>
            <input
              id="mf-grace"
              type="number"
              min={0}
              max={86400}
              value={form.push_grace_sec}
              onChange={(e) => update('push_grace_sec', e.target.value)}
            />
            <span className="hint">Allowed lateness after the interval.</span>
          </div>
          <div className="field">
            <label htmlFor="mf-retries" id="mf-retries-label">
              {isPush ? 'Missed checks before down' : 'Retries before down'}
            </label>
            <input
              id="mf-retries"
              type="number"
              min={0}
              max={10}
              required
              value={form.retries}
              onChange={(e) => update('retries', e.target.value)}
            />
          </div>
        </div>
        <div id="mf-http-wrap" style={{ display: isHttp ? '' : 'none' }}>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="mf-method">HTTP method</label>
              <select id="mf-method" value={form.method} onChange={(e) => update('method', e.target.value)}>
                {['GET', 'HEAD', 'POST'].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="mf-status">Expected status (0 = any 2xx/3xx)</label>
              <input
                id="mf-status"
                type="number"
                min={0}
                max={599}
                value={form.expected_status}
                onChange={(e) => update('expected_status', e.target.value)}
              />
            </div>
          </div>
          <div className="field" id="mf-headers-wrap">
            <span className="field-label">Request headers (optional)</span>
            <span className="hint">
              Sent with each HTTP(S) probe. Use Host to override the Host header while still connecting and validating TLS
              against the URL host. Authorization, Cookie and other secrets are never shown on public status pages.
            </span>
            <div className="header-rows" id="mf-headers" ref={headersEndRef}>
              {form.headers.map((h, index) => (
                <div className="header-row" key={index}>
                  <input
                    type="text"
                    className="mf-header-name"
                    maxLength={128}
                    placeholder="Header name (e.g. Host)"
                    aria-label="Header name"
                    value={h.name}
                    onChange={(e) => {
                      const next = form.headers.slice();
                      next[index] = { ...next[index], name: e.target.value };
                      update('headers', next);
                    }}
                  />
                  <input
                    type="text"
                    className="mf-header-value"
                    maxLength={4096}
                    placeholder="Value"
                    aria-label="Header value"
                    value={h.value}
                    onChange={(e) => {
                      const next = form.headers.slice();
                      next[index] = { ...next[index], value: e.target.value };
                      update('headers', next);
                    }}
                  />
                  <button
                    type="button"
                    className="btn ghost sm mf-header-remove"
                    aria-label="Remove header"
                    onClick={() => update('headers', form.headers.filter((_, i) => i !== index))}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <div className="header-actions">
              <button type="button" className="btn ghost sm" id="mf-add-header" onClick={addHeader}>
                + Add header
              </button>
            </div>
          </div>
          <div className="field" id="mf-cert-wrap">
            <label htmlFor="mf-cert-warn">TLS certificate warning days</label>
            <input
              id="mf-cert-warn"
              type="number"
              min={0}
              max={3650}
              value={form.cert_warn_days}
              onChange={(e) => update('cert_warn_days', e.target.value)}
            />
            <span className="hint">
              Warn when an HTTPS certificate has this many days left. 0 disables pre-expiry warnings; expired certificates
              still alert. Certificate alerts use channels with on down enabled.
            </span>
          </div>
        </div>
        <div className="field" id="mf-keyword-wrap" style={{ display: isPing || isGroup || isPush ? 'none' : '' }}>
          <label htmlFor="mf-keyword" id="mf-keyword-label">
            {isDns ? 'Expected answer substring (optional)' : 'Keyword in body (optional)'}
          </label>
          <input
            id="mf-keyword"
            type="text"
            maxLength={500}
            value={form.keyword}
            onChange={(e) => update('keyword', e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="mf-notes">Notes (optional)</label>
          <textarea
            id="mf-notes"
            maxLength={4000}
            value={form.notes}
            onChange={(e) => update('notes', e.target.value)}
          />
        </div>
        <label className="checkbox-line">
          <input
            id="mf-enabled"
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => update('enabled', e.target.checked)}
          />{' '}
          Enabled
        </label>
        <div className="modal-actions">
          <button type="button" className="btn ghost" id="mf-cancel" onClick={() => closeModal(fallback)}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving} aria-busy={saving}>
            {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create monitor'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

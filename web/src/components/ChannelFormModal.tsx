import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useToast } from '../context';
import { useRouter } from '../router';
import type { Channel } from '../types';
import { Modal } from './Modal';

interface ChannelFormState {
  name: string;
  kind: string;
  enabled: boolean;
  config: Record<string, any>;
}

function blankForm(): ChannelFormState {
  return { name: '', kind: 'ntfy', enabled: true, config: {} };
}

function formFromChannel(ch: Channel): ChannelFormState {
  return { name: ch.name || '', kind: ch.kind || 'ntfy', enabled: ch.enabled !== false, config: ch.config || {} };
}

export function ChannelFormModal({ channelId }: { channelId: number | null }) {
  const { closeModal } = useRouter();
  const { toast } = useToast();
  const { bumpRevision } = useDataRevision();
  const { onUnauthorized } = useAuth();
  const isEdit = channelId != null;
  const [form, setForm] = useState<ChannelFormState | null>(channelId == null ? blankForm() : null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (channelId == null) return;
    const controller = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const res = await api<{ channels: Channel[] }>('/api/notifications', { signal: controller.signal });
        if (cancelled) return;
        const found = (res.channels || []).find((c) => Number(c.id) === Number(channelId));
        if (!found) {
          toast('Channel not found', true);
          closeModal('/notifications');
          return;
        }
        setForm(formFromChannel(found));
      } catch (err) {
        if (cancelled) return;
        if ((err as { status?: number }).status === 401) {
          onUnauthorized();
          return;
        }
        setLoadError(errorMessage(err));
        toast(errorMessage(err), true);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [channelId, closeModal, onUnauthorized, toast]);

  const setConfig = (key: string, value: unknown) => {
    setForm((current) => (current ? { ...current, config: { ...current.config, [key]: value } } : current));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || savingRef.current) return;
    const kind = form.kind;
    const c = form.config || {};
    let config: Record<string, any>;
    if (kind === 'discord') {
      config = {
        webhook_url: String(c.webhook_url || '').trim(),
        username: String(c.username || '').trim(),
        avatar_url: String(c.avatar_url || '').trim(),
        message: String(c.message || ''),
        embed: !!c.embed,
      };
    } else if (kind === 'ntfy') {
      config = {
        server_url: String(c.server_url ?? 'https://ntfy.sh').trim(),
        topic: String(c.topic || '').trim(),
        token: String(c.token || ''),
        username: String(c.username || ''),
        password: String(c.password || ''),
        priority: Number(c.priority || 3),
        tags: String(c.tags || '').trim(),
        click: String(c.click || '').trim(),
        title: String(c.title || ''),
      };
    } else {
      const headers: Record<string, string> = {};
      const rawHeaders = c.headersText != null
        ? String(c.headersText)
        : c.headers && typeof c.headers === 'object'
          ? Object.keys(c.headers).map((k) => `${k}: ${c.headers[k]}`).join('\n')
          : '';
      for (const line of rawHeaders.split('\n')) {
        const idx = line.indexOf(':');
        if (idx > 0) {
          const k = line.slice(0, idx).trim();
          const v = line.slice(idx + 1).trim();
          if (k) headers[k] = v;
        }
      }
      config = {
        url: String(c.url || '').trim(),
        method: String(c.method || 'POST'),
        content_type: String(c.content_type || '').trim(),
        headers,
        body_template: String(c.body_template || ''),
      };
    }
    const payload = { name: form.name.trim(), kind, enabled: form.enabled, config };
    savingRef.current = true;
    setSaving(true);
    try {
      if (isEdit) await api(`/api/notifications/${channelId}`, { method: 'PUT', body: payload });
      else await api('/api/notifications', { method: 'POST', body: payload });
      bumpRevision();
      if (!aliveRef.current) return;
      closeModal('/notifications');
      toast(isEdit ? 'Channel updated' : 'Channel created');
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

  const title = isEdit ? 'Edit channel' : 'Add notification channel';
  if (!form) {
    return (
      <Modal title={title} onClose={() => closeModal('/notifications')}>
        {loadError ? (
          <div className="form-error" role="alert">
            {loadError}
          </div>
        ) : (
          <p className="muted small">Loading channel…</p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => closeModal('/notifications')}>
            Close
          </button>
        </div>
      </Modal>
    );
  }

  const c = form.config || {};
  const headerText =
    typeof c.headersText === 'string'
      ? c.headersText
      : c.headers && typeof c.headers === 'object'
        ? Object.keys(c.headers)
            .map((k) => `${k}: ${c.headers[k]}`)
            .join('\n')
        : '';

  return (
    <Modal title={title} onClose={() => closeModal('/notifications')}>
      <form id="channel-form" onSubmit={submit}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="cf-name">Name</label>
            <input
              id="cf-name"
              type="text"
              required
              maxLength={100}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="cf-kind">Provider</label>
            <select
              id="cf-kind"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value, config: {} })}
            >
              {['ntfy', 'discord', 'webhook'].map((k) => (
                <option key={k} value={k}>
                  {k === 'webhook' ? 'Generic webhook' : k === 'ntfy' ? 'ntfy' : 'Discord'}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div id="cf-fields">
          {form.kind === 'discord' ? (
            <>
              <div className="field">
                <label htmlFor="cf-webhook">Discord webhook URL</label>
                <input
                  id="cf-webhook"
                  type="text"
                  required
                  placeholder="https://discord.com/api/webhooks/..."
                  value={String(c.webhook_url || '')}
                  onChange={(e) => setConfig('webhook_url', e.target.value)}
                />
                <span className="hint">Use the webhook URL from Discord channel settings → Integrations.</span>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="cf-username">Username override</label>
                  <input
                    id="cf-username"
                    type="text"
                    value={String(c.username || '')}
                    onChange={(e) => setConfig('username', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cf-avatar">Avatar URL</label>
                  <input
                    id="cf-avatar"
                    type="text"
                    value={String(c.avatar_url || '')}
                    onChange={(e) => setConfig('avatar_url', e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="cf-message">Message template (optional)</label>
                <input
                  id="cf-message"
                  type="text"
                  placeholder="{{text}}"
                  value={String(c.message || '')}
                  onChange={(e) => setConfig('message', e.target.value)}
                />
                <span className="hint">
                  Placeholders: {'{{event}}'} {'{{monitor}}'} {'{{status}}'} {'{{message}}'} {'{{latency_ms}}'}{' '}
                  {'{{timestamp}}'} {'{{text}}'}
                </span>
              </div>
              <label className="checkbox-line">
                <input
                  id="cf-embed"
                  type="checkbox"
                  checked={!!c.embed}
                  onChange={(e) => setConfig('embed', e.target.checked)}
                />{' '}
                Send as rich embed
              </label>
            </>
          ) : form.kind === 'ntfy' ? (
            <>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="cf-server">Server URL</label>
                  <input
                    id="cf-server"
                    type="text"
                    required
                    value={String(c.server_url ?? 'https://ntfy.sh')}
                    onChange={(e) => setConfig('server_url', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cf-topic">Topic</label>
                  <input
                    id="cf-topic"
                    type="text"
                    required
                    placeholder="buptime-alerts"
                    value={String(c.topic || '')}
                    onChange={(e) => setConfig('topic', e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="cf-token">Access token (optional)</label>
                <input
                  id="cf-token"
                  type="password"
                  autoComplete="off"
                  value={String(c.token || '')}
                  onChange={(e) => setConfig('token', e.target.value)}
                />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="cf-nt-user">Basic auth username (optional)</label>
                  <input
                    id="cf-nt-user"
                    type="text"
                    value={String(c.username || '')}
                    onChange={(e) => setConfig('username', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cf-nt-pass">Basic auth password (optional)</label>
                  <input
                    id="cf-nt-pass"
                    type="password"
                    autoComplete="off"
                    value={String(c.password || '')}
                    onChange={(e) => setConfig('password', e.target.value)}
                  />
                </div>
              </div>
              <div className="grid-3">
                <div className="field">
                  <label htmlFor="cf-priority">Priority (1–5)</label>
                  <input
                    id="cf-priority"
                    type="number"
                    min={1}
                    max={5}
                    value={String(c.priority || 3)}
                    onChange={(e) => setConfig('priority', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cf-tags">Tags</label>
                  <input
                    id="cf-tags"
                    type="text"
                    placeholder="rotating_light"
                    value={String(c.tags || '')}
                    onChange={(e) => setConfig('tags', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cf-click">Click URL</label>
                  <input
                    id="cf-click"
                    type="text"
                    value={String(c.click || '')}
                    onChange={(e) => setConfig('click', e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="cf-title">Title template (optional)</label>
                <input
                  id="cf-title"
                  type="text"
                  placeholder="{{event}} {{monitor}}"
                  value={String(c.title || '')}
                  onChange={(e) => setConfig('title', e.target.value)}
                />
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="cf-url">Webhook URL</label>
                <input
                  id="cf-url"
                  type="text"
                  required
                  placeholder="https://example.com/hook"
                  value={String(c.url || '')}
                  onChange={(e) => setConfig('url', e.target.value)}
                />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="cf-method">Method</label>
                  <select
                    id="cf-method"
                    value={String(c.method || 'POST').toUpperCase()}
                    onChange={(e) => setConfig('method', e.target.value)}
                  >
                    {['POST', 'PUT', 'PATCH', 'GET'].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="cf-content-type">Content-Type (optional)</label>
                  <input
                    id="cf-content-type"
                    type="text"
                    placeholder="application/json"
                    value={String(c.content_type || '')}
                    onChange={(e) => setConfig('content_type', e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="cf-headers">Headers (one per line, Name: value)</label>
                <textarea
                  id="cf-headers"
                  placeholder="Authorization: Bearer ..."
                  value={headerText}
                  onChange={(e) => setConfig('headersText', e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="cf-template">JSON/text body template (optional)</label>
                <textarea
                  id="cf-template"
                  placeholder='{"event":"{{event}}","monitor":"{{monitor}}"}'
                  value={String(c.body_template || '')}
                  onChange={(e) => setConfig('body_template', e.target.value)}
                />
                <span className="hint">
                  Leave empty for the default JSON payload. Placeholders: {'{{event}}'} {'{{monitor}}'} {'{{monitor_id}}'}{' '}
                  {'{{status}}'} {'{{message}}'} {'{{latency_ms}}'} {'{{timestamp}}'} {'{{text}}'}
                </span>
              </div>
            </>
          )}
        </div>
        <label className="checkbox-line" style={{ marginTop: 6 }}>
          <input
            id="cf-enabled"
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />{' '}
          Enabled
        </label>
        <div className="modal-actions">
          <button type="button" className="btn ghost" id="cf-cancel" onClick={() => closeModal('/notifications')}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving} aria-busy={saving}>
            {saving ? 'Saving…' : isEdit ? 'Save channel' : 'Create channel'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

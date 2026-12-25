import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth, useDataRevision, useToast } from '../context';
import { kindLabel } from '../format';
import { useRouter } from '../router';
import type { Monitor, StatusPage } from '../types';
import { Modal } from './Modal';

interface PageFormState {
  title: string;
  slug: string;
  description: string;
  logo_url: string;
  accent_color: string;
  visible: boolean;
  monitors: Array<{ monitor: Monitor; checked: boolean; order: string }>;
}

export function StatusPageFormModal({ pageId }: { pageId: number | null }) {
  const { closeModal } = useRouter();
  const { toast } = useToast();
  const { bumpRevision } = useDataRevision();
  const { onUnauthorized } = useAuth();
  const isEdit = pageId != null;
  const [form, setForm] = useState<PageFormState | null>(null);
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
    const controller = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const [pagesRes, monitorsRes] = await Promise.all([
          pageId != null ? api<{ status_pages: StatusPage[] }>('/api/status-pages', { signal: controller.signal }) : Promise.resolve(null),
          api<{ monitors: Monitor[] }>('/api/monitors/options', { signal: controller.signal }),
        ]);
        if (cancelled) return;
        const monitors = monitorsRes.monitors || [];
        let page: Partial<StatusPage> | null = null;
        if (pagesRes) {
          page = (pagesRes.status_pages || []).find((p) => Number(p.id) === Number(pageId)) || null;
          if (!page) {
            toast('Status page not found', true);
            closeModal('/status-pages');
            return;
          }
        }
        const selectedIds = (page?.monitor_ids || []).map(Number);
        const order = new Map<number, number>(selectedIds.map((id, index) => [id, index]));
        const selectedCount = order.size;
        setForm({
          title: page?.title || '',
          slug: page?.slug || '',
          description: page?.description || '',
          logo_url: page?.logo_url || '',
          accent_color: page?.accent_color || '#c8102e',
          visible: page ? page.visible !== false : true,
          monitors: monitors.map((monitor, idx) => {
            const id = Number(monitor.id);
            const checked = order.has(id);
            return {
              monitor,
              checked,
              order: String(checked ? order.get(id) : selectedCount + idx),
            };
          }),
        });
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
  }, [pageId, closeModal, onUnauthorized, toast]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || savingRef.current) return;
    const picked = form.monitors
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => row.checked)
      .map(({ row, idx }) => ({
        id: Number(row.monitor.id),
        order: Number(row.order || 0),
        idx,
      }));
    picked.sort((a, b) => a.order - b.order || a.idx - b.idx);
    const payload = {
      title: form.title.trim(),
      slug: form.slug.trim(),
      description: form.description,
      logo_url: form.logo_url.trim(),
      accent_color: form.accent_color,
      visible: form.visible,
      monitor_ids: picked.map((p) => p.id),
    };
    savingRef.current = true;
    setSaving(true);
    try {
      if (isEdit) await api(`/api/status-pages/${pageId}`, { method: 'PUT', body: payload });
      else await api('/api/status-pages', { method: 'POST', body: payload });
      bumpRevision();
      if (!aliveRef.current) return;
      closeModal('/status-pages');
      toast(isEdit ? 'Status page updated' : 'Status page created');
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

  const title = isEdit ? 'Edit status page' : 'New status page';
  if (!form) {
    return (
      <Modal title={title} onClose={() => closeModal('/status-pages')}>
        {loadError ? (
          <div className="form-error" role="alert">
            {loadError}
          </div>
        ) : (
          <p className="muted small">Loading status page…</p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => closeModal('/status-pages')}>
            Close
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={title} onClose={() => closeModal('/status-pages')}>
      <form id="page-form" onSubmit={submit}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="pf-title">Title</label>
            <input
              id="pf-title"
              type="text"
              required
              maxLength={200}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="pf-slug">Slug (optional)</label>
            <input
              id="pf-slug"
              type="text"
              maxLength={64}
              placeholder="homelab"
              value={form.slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
            />
            <span className="hint">Public URL: /status/&lt;slug&gt;</span>
          </div>
        </div>
        <div className="field">
          <label htmlFor="pf-desc">Description</label>
          <textarea
            id="pf-desc"
            maxLength={2000}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="pf-logo">Logo URL (optional)</label>
            <input
              id="pf-logo"
              type="text"
              maxLength={500}
              placeholder="https://… or /logo.png"
              value={form.logo_url}
              onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="pf-accent">Accent color</label>
            <input
              id="pf-accent"
              type="color"
              value={form.accent_color}
              onChange={(e) => setForm({ ...form, accent_color: e.target.value })}
            />
          </div>
        </div>
        <label className="checkbox-line">
          <input
            id="pf-visible"
            type="checkbox"
            checked={form.visible}
            onChange={(e) => setForm({ ...form, visible: e.target.checked })}
          />{' '}
          Visible publicly
        </label>
        <div className="field" style={{ marginTop: 14 }}>
          <span className="field-label">Monitors shown (edit order numbers to sort)</span>
          <div className="notify-assoc" id="pf-monitors">
            {form.monitors.length === 0 ? (
              <p className="muted small">No monitors yet — create monitors first.</p>
            ) : (
              form.monitors.map((row, idx) => (
                <div className="notify-assoc-row" data-mid={row.monitor.id} key={row.monitor.id}>
                  <label className="checkbox-line grow">
                    <input
                      type="checkbox"
                      className="sp-mon"
                      checked={row.checked}
                      onChange={(e) => {
                        const next = form.monitors.slice();
                        next[idx] = { ...next[idx], checked: e.target.checked };
                        setForm({ ...form, monitors: next });
                      }}
                    />{' '}
                    {row.monitor.name}{' '}
                    <span className="muted small">({kindLabel(row.monitor.kind)})</span>
                  </label>
                  <label className="muted small">
                    order{' '}
                    <input
                      type="number"
                      className="sp-order"
                      min={0}
                      value={row.order}
                      style={{ width: 74, display: 'inline-block', marginLeft: 4 }}
                      onChange={(e) => {
                        const next = form.monitors.slice();
                        next[idx] = { ...next[idx], order: e.target.value };
                        setForm({ ...form, monitors: next });
                      }}
                    />
                  </label>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn ghost" id="pf-cancel" onClick={() => closeModal('/status-pages')}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving} aria-busy={saving}>
            {saving ? 'Saving…' : isEdit ? 'Save page' : 'Create page'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

import type { Monitor } from './types';

export function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function fmtMs(ms: unknown): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1000) return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ms';
  return (n / 1000).toFixed(2) + ' s';
}

export function fmtPct(v: unknown, samples: unknown): string {
  if (Number(samples) === 0) return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (n === 100 || n === 0) return n.toFixed(0) + '%';
  return n.toFixed(2) + '%';
}

export function fmtNullablePct(v: unknown): string {
  if (v == null) return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (n === 100 || n === 0) return n.toFixed(0) + '%';
  return n.toFixed(2) + '%';
}

export function fmtTime(ts: unknown): string {
  if (!ts) return '—';
  try {
    return new Date(Number(ts) * 1000).toLocaleString();
  } catch {
    return String(ts);
  }
}

export function fmtRelative(ts: unknown): string {
  if (!ts) return 'never';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(ts));
  if (diff < 5) return 'just now';
  if (diff < 60) return diff + 's ago';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return Math.floor(diff / 86400) + 'd ago';
}

export function fmtDuration(sec: unknown): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? m + 'm ' + (s % 60) + 's' : m + 'm';
  const h = Math.floor(m / 60);
  return m % 60 ? h + 'h ' + (m % 60) + 'm' : h + 'h';
}

export function fmtShortStamp(ts: unknown): string {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const opts: Intl.DateTimeFormatOptions =
    d.toDateString() === now.toDateString()
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleString([], opts);
}

export function kindLabel(kind: unknown): string {
  if (kind === 'http' || kind === 'https') return 'HTTP' + (kind === 'https' ? 'S' : '');
  if (kind === 'ping') return 'PING';
  if (kind === 'dns') return 'DNS';
  if (kind === 'group') return 'GROUP';
  if (kind === 'push') return 'PUSH';
  return String(kind || '').toUpperCase();
}

export function memberIds(m: Partial<Monitor> | null | undefined): number[] {
  if (!m || !Array.isArray(m.member_ids)) return [];
  return m.member_ids.map(Number).filter((id) => Number.isFinite(id) && id > 0);
}

export function monitorTarget(m: Partial<Monitor> | null | undefined): string {
  if (!m) return '';
  if (m.kind === 'tcp') return (m.target || '') + ':' + (m.port || '');
  if (m.kind === 'ping') return 'PING ' + (m.target || '');
  if (m.kind === 'dns') {
    const type = (m.dns_type || 'A').toUpperCase();
    const server = m.dns_server ? ' @ ' + m.dns_server : '';
    return 'DNS ' + type + ' ' + (m.target || '') + server;
  }
  if (m.kind === 'group') {
    const ids = memberIds(m);
    return 'Group · ' + ids.length + ' monitor' + (ids.length === 1 ? '' : 's');
  }
  if (m.kind === 'push') {
    const grace = Number(m.push_grace_sec) > 0 ? ' + ' + m.push_grace_sec + 's grace' : '';
    return 'Push · every ' + (m.interval_sec || 60) + 's' + grace;
  }
  return m.target || '';
}

export function normalizeRange(value: string | null | undefined): '24h' | '7d' | '14d' {
  return value === '7d' || value === '14d' ? value : '24h';
}

export function setMetaDescription(text: string): void {
  let meta = document.querySelector('meta[name="description"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'description');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', text);
}

export function pctTone(pct: unknown, samples: unknown): string {
  if (!Number(samples)) return '';
  const n = Number(pct);
  if (!Number.isFinite(n)) return '';
  if (n >= 99) return 'good';
  if (n >= 95) return 'warn';
  return 'bad';
}

export function statusPillLabel(status: string): string {
  if (status === 'paused' || status === 'stale' || status === 'maintenance') return status.toUpperCase();
  const s = status === 'up' || status === 'down' ? status : 'pending';
  return s === 'up' ? 'UP' : s === 'down' ? 'DOWN' : 'PENDING';
}

export function monitorEnabled(m: Partial<Monitor> | null | undefined): boolean {
  return !(m && (m.enabled === false || (m.enabled as unknown) === 0 || (m.enabled as unknown) === '0'));
}

export function isStale(m: Partial<Monitor>, now: number): boolean {
  if (!monitorEnabled(m)) return false;
  const interval = Math.max(1, Number(m.interval_sec) || 60);
  const last = Number(m.last_checked_at) || 0;
  const next = Number(m.next_check_at) || 0;
  const grace = Math.max(30, Math.min(120, Math.round(interval * 0.5)));
  if (next > 0) return next + grace < now;
  if (last > 0) return now - last > interval * 2 + grace;
  return false;
}

export interface DashboardState {
  enabled: boolean;
  stale: boolean;
  raw: 'up' | 'down' | 'pending';
  key: 'down' | 'stale' | 'up' | 'paused' | 'pending';
}

export function monitorState(m: Partial<Monitor>, now: number): DashboardState {
  const enabled = monitorEnabled(m);
  const stale = isStale(m, now);
  const raw = m.last_status === 'up' || m.last_status === 'down' ? m.last_status : 'pending';
  let key: DashboardState['key'] = 'pending';
  if (!enabled) key = 'paused';
  else if (raw === 'down') key = 'down';
  else if (stale) key = 'stale';
  else if (raw === 'up') key = 'up';
  return { enabled, stale, raw, key };
}

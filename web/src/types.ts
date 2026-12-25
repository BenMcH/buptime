export interface AuthStatus {
  authenticated: boolean;
  needs_setup?: boolean;
  auth_mode?: string;
}

export interface RequestHeader {
  name: string;
  value: string;
}

export interface Stats {
  up: number;
  down: number;
  pending: number;
  samples: number;
  uptime_pct: number;
  avg_ms: number;
  min_ms: number;
  max_ms: number;
  latency_samples: number;
  p50_ms: number | null;
  p90_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
}

export interface MonitorAnalytics {
  completed_checks: number;
  failed_checks: number;
  pending_checks: number;
  failure_rate_pct: number | null;
  pending_rate_pct: number | null;
  latency_samples: number;
  outages: number;
  ongoing_outages: number;
  downtime_sec: number;
  longest_outage_sec: number;
  slowest_checks: Array<{ ts: number; latency_ms: number; status: string; status_code: number }>;
}

export interface MonitorStats {
  [range: string]: Stats | number | undefined;
  '24h'?: Stats;
  '7d'?: Stats;
  '14d'?: Stats;
  up_hours?: number;
  down_hours?: number;
}

export interface Monitor {
  id: number;
  name: string;
  kind: string;
  target: string;
  port: number;
  interval_sec: number;
  timeout_ms: number;
  retries: number;
  enabled: boolean;
  method: string;
  expected_status: number;
  keyword: string;
  dns_type: string;
  dns_server: string;
  headers: RequestHeader[];
  push_grace_sec?: number;
  push_token?: string;
  push_url?: string;
  push_last_heartbeat_at?: number;
  cert_not_after?: number;
  cert_warn_days?: number;
  cert_expiry_state?: string;
  cert_days_remaining?: number | null;
  notes: string;
  last_status: string;
  last_latency_ms: number;
  last_checked_at: number;
  consecutive_failures?: number;
  next_check_at?: number;
  created_at?: number;
  updated_at?: number;
  member_ids?: number[];
  stats?: MonitorStats;
  [key: string]: unknown;
}

export interface Heartbeat {
  id?: number;
  monitor_id?: number;
  ts: number;
  status: string;
  latency_ms: number;
  status_code: number;
  message: string;
}

export interface ChartPoint {
  ts: number;
  up: number;
  down: number;
  latency_ms: number;
  min_ms: number;
  max_ms: number;
}

export interface DaySummary {
  ts: number;
  up: number;
  down: number;
}

export interface Incident {
  id: number;
  monitor_id: number;
  monitor_name?: string;
  start: number;
  end?: number;
  first_failure_at?: number;
  failed_checks?: number;
  failure_reason?: string;
  notes?: string;
  resolution?: string;
  public_update?: string;
  acknowledged_at?: number;
  deliveries?: Array<{
    id: number;
    channel_id: number;
    channel_name?: string;
    event: string;
    ok: boolean;
    error?: string;
    created_at: number;
  }>;
}

export interface Policy {
  dependency?: number;
  channel?: number;
  delay_sec?: number;
  cooldown_sec?: number;
}

export interface MonitorDetailResponse {
  monitor: Monitor;
  stats?: MonitorStats;
  analytics?: Record<string, MonitorAnalytics>;
  notifications?: Array<{ channel_id: number; on_down: boolean; on_up: boolean }>;
  days?: DaySummary[];
  incidents?: Incident[];
  policy?: Policy;
  maintenance_start?: number;
  maintenance_end?: number;
  maintenance_message?: string;
  silence_start?: number;
  silence_end?: number;
  [key: string]: unknown;
}

export interface Channel {
  id: number;
  name: string;
  kind: string;
  config: Record<string, any>;
  enabled: boolean;
  created_at?: number;
  updated_at?: number;
}

export interface NotificationEvent {
  id: number;
  channel_id: number;
  monitor_id: number;
  event: string;
  ok: boolean;
  error?: string;
  created_at: number;
}

export interface DeliveryJob {
  id: number;
  channel_id: number;
  monitor_id: number;
  event: string;
  state: string;
  attempts: number;
  next_attempt_at: number;
  event_ts: number;
  last_error?: string;
}

export interface StatusPage {
  id: number;
  slug: string;
  title: string;
  description: string;
  logo_url: string;
  accent_color: string;
  visible: boolean;
  monitor_ids?: number[];
}

export interface SettingsResponse {
  retention_days: number;
  auth_mode: string;
  version: string;
  scheduler?: {
    last_tick_at: number;
    probes_in_flight: number;
    probe_capacity: number;
    oldest_due_sec: number;
    outbox_pending: number;
    outbox_in_flight: number;
    outbox_dead: number;
  };
}

export interface PublicMonitor extends Monitor {
  status?: string;
  latency_ms?: number;
  days?: DaySummary[];
  member_ids?: number[];
}

export interface PublicStatusResponse {
  page?: Partial<StatusPage>;
  monitors?: PublicMonitor[];
  overall_status?: string;
  generated_at?: number;
  incidents?: Incident[];
}

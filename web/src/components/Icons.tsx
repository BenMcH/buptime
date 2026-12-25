export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="bm" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff5573" />
          <stop offset="1" stopColor="#8a0f28" />
        </linearGradient>
      </defs>
      <path d="M32 5c-6.5 10.5-16 19-16 30.5a16 16 0 0 0 32 0C48 24 38.5 15.5 32 5z" fill="url(#bm)" />
      <ellipse cx="26.5" cy="38" rx="4" ry="7.5" fill="#ffe1e6" opacity=".42" transform="rotate(-18 26.5 38)" />
      <path
        className="brand-drip"
        d="M32 47c0 5-2.6 7.5-2.6 10.2a2.6 2.6 0 0 0 5.2 0C34.6 54.5 32 52 32 47z"
        fill="#ff4767"
      />
    </svg>
  );
}

export function NavIcon({ name }: { name: string }) {
  if (name === 'monitors') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M3.5 12h4l2.4-6 4.2 12 2.3-6h4.1" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (name === 'incidents') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 4 3.6 19h16.8L12 4z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M12 9.5v4.2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        <circle cx="12" cy="16.5" r="1" fill="currentColor" />
      </svg>
    );
  }
  if (name === 'notifications') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M6.5 17h11l-1.6-2.6V10a3.9 3.9 0 0 0-7.8 0v4.4L6.5 17z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M9.8 19.2a2.3 2.3 0 0 0 4.4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'status-pages') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect x="3.5" y="4.5" width="17" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M8 20.5h8M12 17.5v3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h9M18 7h2M4 17h2M11 17h9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="15.5" cy="7" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="8.5" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function OverallGlyph({ overall }: { overall: string }) {
  if (overall === 'up') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 6.5 9.4 17.1 4 11.7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (overall === 'down') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5v9" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="12" cy="19" r="1.6" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="6" cy="12" r="1.7" fill="currentColor" />
      <circle cx="12" cy="12" r="1.7" fill="currentColor" opacity=".7" />
      <circle cx="18" cy="12" r="1.7" fill="currentColor" opacity=".4" />
    </svg>
  );
}

export function StatusPill({ status }: { status: string }) {
  if (status === 'paused' || status === 'stale' || status === 'maintenance') {
    return <span className="pill badge">{status.toUpperCase()}</span>;
  }
  const s = status === 'up' || status === 'down' ? status : 'pending';
  const label = s === 'up' ? 'UP' : s === 'down' ? 'DOWN' : 'PENDING';
  return <span className={`pill ${s}`}>{label}</span>;
}

export function CheckTickIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M20 6.5 9.4 17.1 4 11.7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

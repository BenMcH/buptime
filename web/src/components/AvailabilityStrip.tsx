import { useMemo, useRef, useState } from 'react';
import { fmtPct } from '../format';
import type { DaySummary } from '../types';

export function AvailabilityStrip({ days, now }: { days?: DaySummary[]; now: number }) {
  const [selected, setSelected] = useState(90);
  const [valueText, setValueText] = useState('');
  const barsRef = useRef<HTMLDivElement>(null);

  const bars = useMemo(() => {
    const today = Math.floor(now / 86400) * 86400;
    const byDay = new Map((days || []).map((d) => [d.ts, d]));
    const list: Array<{ ts: number; status: string; title: string }> = [];
    for (let i = 89; i >= 0; i--) {
      const ts = today - i * 86400;
      const d = byDay.get(ts);
      const date = new Date(ts * 1000).toISOString().slice(0, 10);
      const status = !d || (!d.up && !d.down) ? 'unknown' : d.down ? 'down' : 'up';
      const title =
        date +
        ' UTC · ' +
        (status === 'unknown'
          ? 'No completed checks'
          : fmtPct((100 * d!.up) / (d!.up + d!.down), d!.up + d!.down) +
            ' · ' +
            d!.down +
            ' failed of ' +
            (d!.up + d!.down));
      list.push({ ts, status, title });
    }
    return list;
  }, [days, now]);

  const select = (n: number) => {
    const next = Math.max(1, Math.min(90, n));
    setSelected(next);
    setValueText(bars[next - 1]?.title || '');
  };

  const selectPointer = (clientX: number) => {
    const el = barsRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    select(Math.floor((90 * (clientX - rect.left)) / rect.width) + 1);
  };

  const detail = valueText || bars[Math.max(0, selected - 1)]?.title || 'Red marks days with failed checks. Gray means no data.';

  return (
    <div className="pub-history">
      <div className="bars-head">
        <span>90 days of availability</span>
        <span>Today</span>
      </div>
      <div
        className="bars"
        ref={barsRef}
        tabIndex={0}
        role="slider"
        aria-label="Daily availability in UTC"
        aria-valuemin={1}
        aria-valuemax={90}
        aria-valuenow={selected}
        aria-valuetext={valueText}
        onFocus={() => select(selected)}
        onKeyDown={(e) => {
          const nextMap: Record<string, number> = {
            ArrowLeft: selected - 1,
            ArrowDown: selected - 1,
            ArrowRight: selected + 1,
            ArrowUp: selected + 1,
            Home: 1,
            End: 90,
          };
          const next = nextMap[e.key];
          if (next !== undefined) {
            e.preventDefault();
            select(next);
          }
        }}
        onPointerMove={(e) => selectPointer(e.clientX)}
        onClick={(e) => selectPointer(e.clientX)}
      >
        {bars.map((bar, idx) => (
          <span
            key={bar.ts}
            className={`bar ${bar.status}${idx === selected - 1 ? ' selected' : ''}`}
            title={bar.title}
          />
        ))}
      </div>
      <div className="muted small day-value">{detail}</div>
    </div>
  );
}

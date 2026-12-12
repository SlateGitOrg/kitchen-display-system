import { useEffect, useState, type KeyboardEvent } from 'react';
import type { QueueStep } from '../core/views.js';
import { formatDuration } from './format.js';

export interface StationScreenProps {
  station: string;
  steps: QueueStep[];
  /** Seconds since service start; injected so the screen can be driven by a fake clock. */
  clock: () => number;
  onBump: (stepId: string) => void;
  tickMs?: number;
}

/** What a station cooks next: steps due now, then the following ones with countdowns. */
export function StationScreen({
  station,
  steps,
  clock,
  onBump,
  tickMs = 1000,
}: StationScreenProps) {
  const [now, setNow] = useState(clock);
  const [focused, setFocused] = useState<string | null>(null);

  useEffect(() => {
    setNow(clock());
    const timer = setInterval(() => setNow(clock()), tickMs);
    return () => clearInterval(timer);
  }, [clock, tickMs]);

  const ordered = [...steps].sort((a, b) => a.start - b.start || (a.stepId < b.stepId ? -1 : 1));
  const startNow = ordered.filter((s) => s.start <= now);
  const next = ordered.filter((s) => s.start > now);

  // The b key bumps the step that holds focus (rows are focusable; focus inside a row counts).
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key.toLowerCase() !== 'b' || !focused) return;
    // A step that is not due yet cannot be bumped (the server answers 409 not_due).
    if (startNow.some((s) => s.stepId === focused)) onBump(focused);
  };

  const row = (s: QueueStep, label: string, due: boolean) => (
    <li
      key={s.stepId}
      tabIndex={0}
      aria-label={`${s.dish}, table ${s.table}`}
      className={focused === s.stepId ? 'row row-focused' : 'row'}
      onFocus={() => setFocused(s.stepId)}
    >
      <span className="dish">{s.dish}</span>
      <span className="meta">
        table {s.table}, course {s.courseN}, {s.label}
      </span>
      <span className="timer">{label}</span>
      <button
        type="button"
        disabled={!due}
        onClick={() => onBump(s.stepId)}
        aria-keyshortcuts={due ? 'b' : undefined}
      >
        Bump (b)
      </button>
    </li>
  );

  return (
    <section className="screen" aria-label={`${station} station`} onKeyDown={onKeyDown}>
      <h2>{station}</h2>
      <h3>Start now</h3>
      {startNow.length === 0 ? <p className="empty">Nothing due</p> : null}
      <ul>{startNow.map((s) => row(s, 'Start now', true))}</ul>
      <h3>Next</h3>
      <ul>{next.map((s) => row(s, `Start in ${formatDuration(s.start - now)}`, false))}</ul>
    </section>
  );
}

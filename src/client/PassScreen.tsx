import { useEffect, useState } from 'react';
import type { HeldCourse, PassCourse } from '../core/views.js';
import { formatDuration } from './format.js';

export interface PassScreenProps {
  courses: PassCourse[];
  /** Courses taken but not fired yet; each gets a Fire button. */
  held?: HeldCourse[];
  clock: () => number;
  tickMs?: number;
  onFire?: (ticketId: string, n: number) => void;
  onRemake?: (dishId: string) => void;
}

/** The expediter's view: courses by ready time with per-dish progress. */
export function PassScreen({
  courses,
  held = [],
  clock,
  tickMs = 1000,
  onFire,
  onRemake,
}: PassScreenProps) {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    setNow(clock());
    const timer = setInterval(() => setNow(clock()), tickMs);
    return () => clearInterval(timer);
  }, [clock, tickMs]);

  const open = courses
    .filter((c) => !c.complete)
    .sort((a, b) => a.readyAt - b.readyAt || (a.ticketId < b.ticketId ? -1 : 1) || a.n - b.n);

  return (
    <section className="screen" aria-label="pass">
      <h2>Pass</h2>
      {held.length > 0 ? (
        <>
          <h3>Waiting to fire</h3>
          <ul aria-label="held courses">
            {held.map((h) => (
              <li key={`${h.ticketId}-${h.n}`} className="held">
                <strong>
                  Table {h.table}, course {h.n}
                </strong>
                <span className="meta">{h.dishes.map((d) => d.name).join(', ')}</span>
                <button type="button" onClick={() => onFire?.(h.ticketId, h.n)}>
                  Fire course
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {open.length === 0 ? <p className="empty">No courses in flight</p> : null}
      <ol>
        {open.map((c) => (
          <li key={`${c.ticketId}-${c.n}`} className="course">
            <header>
              <strong>
                Table {c.table}, course {c.n}
              </strong>
              <span className="timer">
                {c.readyAt <= now ? 'Ready' : `Ready in ${formatDuration(c.readyAt - now)}`}
              </span>
              {c.delayedBy > 0 ? (
                <span className="delay">Delayed {formatDuration(c.delayedBy)}</span>
              ) : null}
            </header>
            <ul>
              {c.dishes.map((d) => (
                <li key={d.id}>
                  <span>{d.name}</span>
                  <progress
                    max={d.stepsTotal}
                    value={d.stepsDone}
                    aria-label={`${d.name} progress`}
                  />
                  <span className="meta">
                    {d.stepsDone}/{d.stepsTotal} steps
                  </span>
                  {onRemake ? (
                    <button
                      type="button"
                      aria-label={`Remake ${d.name}, table ${c.table}`}
                      onClick={() => onRemake(d.id)}
                    >
                      Remake
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

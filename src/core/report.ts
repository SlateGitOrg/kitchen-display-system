import { SERVICE_START_CLOCK, type Metrics } from './simulate.js';
import type { Course, Seconds, ServiceDoc, StepRun, Ticket } from './types.js';

/** Wall clock for a service second, h:mm:ss, with t = 0 at 18:00. */
export function formatClock(t: Seconds): string {
  const total = SERVICE_START_CLOCK + t;
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const mmss = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export interface PolicyRow {
  policy: string;
  metrics: Metrics;
}

/** The comparison table of the seeded service, one row per policy. */
export function comparisonTable(rows: PolicyRow[]): string {
  const header = [
    'policy',
    'mean hold s',
    'p95 hold s',
    'mean spread s',
    'spread > 120 s',
    'peak grill util',
  ];
  const body = rows.map(({ policy, metrics: m }) => [
    policy,
    m.meanHold.toFixed(1),
    m.p95Hold.toFixed(0),
    m.meanSpread.toFixed(1),
    String(m.coursesSpreadOver120),
    `${(m.peakGrillUtilisation * 100).toFixed(1)}%`,
  ]);
  const widths = header.map((h, i) =>
    Math.max(h.length, ...body.map((r) => (r[i] as string).length)),
  );
  const line = (cells: string[]) =>
    cells
      .map((c, i) => (i === 0 ? c.padEnd(widths[i] as number) : c.padStart(widths[i] as number)))
      .join('  ');
  return [line(header), line(widths.map((w) => '-'.repeat(w))), ...body.map(line)].join('\n');
}

/** First fired course with exactly `dishCount` dishes that never had to move. */
export function findCourse(
  doc: ServiceDoc,
  dishCount: number,
): { ticket: Ticket; course: Course } | null {
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      const fired = course.dishes.filter((d) => d.status === 'fired');
      if (course.status === 'fired' && course.moves === 0 && fired.length === dishCount) {
        return { ticket, course };
      }
    }
  }
  return null;
}

const stepLine = (s: StepRun): string => {
  const where = s.station ?? 'rest';
  const times = `${formatClock(s.start as number)} - ${formatClock(s.end as number)}`;
  return `${where.padEnd(6)} ${times}  (${mmss(s.duration)})${s.station === null ? '  passive' : ''}`;
};

/** Text timeline of one course: each station interval and the shared ready time. */
export function courseTimeline(ticket: Ticket, course: Course): string {
  const dishes = course.dishes.filter((d) => d.status === 'fired');
  const lines = [
    `Table ${ticket.table}, course ${course.n}: ${dishes.length} dishes, fired ${formatClock(course.firedAt as number)}`,
  ];
  const nameWidth = Math.max(...dishes.map((d) => d.name.length));
  for (const dish of dishes) {
    dish.steps.forEach((s, i) => {
      lines.push(`  ${(i === 0 ? dish.name : '').padEnd(nameWidth)}  ${stepLine(s)}`);
    });
  }
  lines.push(
    `  Shared ready time ${formatClock(course.readyAt as number)}: every dish finishes there`,
  );
  return lines.join('\n');
}

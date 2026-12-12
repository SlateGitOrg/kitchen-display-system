import { createTicket, dishFinish, eightySix, fireCourse, remakeDish } from './events.js';
import { chainDuration, menuItems } from './menu.js';
import { makeRng, type Rng } from './rng.js';
import {
  cmpStr,
  DomainError,
  GRID,
  newServiceDoc,
  type Kitchen,
  type MenuItem,
  type Policy,
  type Seconds,
  type ServiceDoc,
} from './types.js';

/** Service clock: t = 0 is 18:00 and the night's orders run for four hours. */
export const SERVICE_START_CLOCK = 18 * 3600;
export const PEAK_FROM = 5400; // 19:30
export const PEAK_TO = 9000; // 20:30
export const EIGHTY_SIX_AT = 7200; // 20:00
export const ORDER_WINDOW = 4 * 3600;

export interface PlannedCourse {
  n: number;
  fireAt: Seconds;
  items: string[];
}

export interface PlannedTicket {
  table: string;
  orderAt: Seconds;
  covers: number;
  courses: PlannedCourse[];
}

export interface PlannedRemake {
  at: Seconds;
  table: string;
  courseN: number;
  /** 1-based dish position inside the ticket course. */
  dish: number;
}

export interface ServicePlan {
  seed: number;
  tickets: PlannedTicket[];
  remakes: PlannedRemake[];
  eightySix: { at: Seconds; itemId: string };
}

const roundGrid = (t: number): number => Math.round(t / GRID) * GRID;

/** Popular items come up more often; everything else is 1. */
const POPULAR: Record<string, number> = { sirloin: 2, burger: 2, caesar: 2, salmon: 2, fondant: 2 };

function chooseItems(rng: Rng, pool: MenuItem[], count: number): string[] {
  const picked: string[] = [];
  for (let i = 0; i < count; i++) {
    let item = rng.weighted(pool, (m) => POPULAR[m.id] ?? 1);
    // The pass holds two plates at once and every dish of a course ends together, so a course
    // never plates more dishes at the pass than it has slots there.
    let guard = 0;
    while (
      item.steps[item.steps.length - 1]?.station === 'pass' &&
      picked.filter((id) => id === item.id).length >= 2 &&
      guard++ < 20
    ) {
      item = rng.weighted(pool, (m) => POPULAR[m.id] ?? 1);
    }
    picked.push(item.id);
  }
  return picked;
}

/**
 * A seeded Saturday service: 60 tables of 2-6 covers on 2-3 courses (about 250 dishes), more than
 * half of them seated in the 19:30-20:30 peak, 5% of dishes sent back for a remake, and one item
 * 86'd at 20:00.
 */
export function generateService(kitchen: Kitchen, seed = 37): ServicePlan {
  const rng = makeRng(seed);
  const items = menuItems(kitchen);
  const byCourse = (c: 1 | 2 | 3) => items.filter((m) => m.course === c);
  const tickets: PlannedTicket[] = [];
  for (let i = 0; i < 60; i++) {
    const peak = rng.next() < 0.35;
    const orderAt = peak
      ? roundGrid(PEAK_FROM + rng.next() * (PEAK_TO - PEAK_FROM))
      : roundGrid(rng.next() * (ORDER_WINDOW - 3600));
    const covers = rng.int(2, 6);
    const courseCount = rng.int(2, 3);
    const courses: PlannedCourse[] = [];
    let fireAt = orderAt + GRID * rng.int(2, 12);
    for (let n = 1; n <= courseCount; n++) {
      // Tables share starters and mains, so a course has fewer dishes than covers.
      const base =
        covers <= 3
          ? 1
          : covers <= 5
            ? 1 + (rng.next() < 0.5 ? 1 : 0)
            : 2 + (rng.next() < 0.4 ? 1 : 0);
      const extra = rng.next() < (covers >= 5 ? 0.25 : 0.05) ? 1 : 0;
      const count = Math.min(4, base + extra);
      const classes: (1 | 2 | 3)[] = courseCount === 2 ? [1, 2] : [1, 2, 3];
      courses.push({
        n,
        fireAt,
        items: chooseItems(rng, byCourse(classes[n - 1] as 1 | 2 | 3), count),
      });
      fireAt += roundGrid(1200 + rng.next() * 900);
    }
    tickets.push({ table: `T${String(i + 1).padStart(2, '0')}`, orderAt, covers, courses });
  }

  const remakes: PlannedRemake[] = [];
  for (const t of tickets) {
    for (const c of t.courses) {
      c.items.forEach((itemId, di) => {
        if (rng.next() >= 0.05) return;
        const chain = chainDuration(kitchen.menu[itemId] as MenuItem);
        const at = c.fireAt + roundGrid(chain * (0.4 + 0.5 * rng.next()));
        remakes.push({ at, table: t.table, courseN: c.n, dish: di + 1 });
      });
    }
  }
  return { seed, tickets, remakes, eightySix: { at: EIGHTY_SIX_AT, itemId: 'seabass' } };
}

// ---------------------------------------------------------------------------------------------
// Running a plan under a policy
// ---------------------------------------------------------------------------------------------

type PlanEvent =
  | { at: number; rank: 0; kind: 'order'; ticket: PlannedTicket }
  | { at: number; rank: 1; kind: 'eighty_six'; itemId: string }
  | { at: number; rank: 2; kind: 'fire'; table: string; courseN: number }
  | { at: number; rank: 3; kind: 'remake'; table: string; courseN: number; dish: number };

const eventKey = (e: PlanEvent): string =>
  e.kind === 'order'
    ? e.ticket.table
    : e.kind === 'eighty_six'
      ? e.itemId
      : `${e.table}/${e.courseN}/${e.kind === 'remake' ? e.dish : 0}`;

export function planEvents(plan: ServicePlan): PlanEvent[] {
  const events: PlanEvent[] = [];
  for (const ticket of plan.tickets) {
    events.push({ at: ticket.orderAt, rank: 0, kind: 'order', ticket });
    for (const c of ticket.courses) {
      events.push({ at: c.fireAt, rank: 2, kind: 'fire', table: ticket.table, courseN: c.n });
    }
  }
  events.push({
    at: plan.eightySix.at,
    rank: 1,
    kind: 'eighty_six',
    itemId: plan.eightySix.itemId,
  });
  for (const r of plan.remakes) {
    events.push({
      at: r.at,
      rank: 3,
      kind: 'remake',
      table: r.table,
      courseN: r.courseN,
      dish: r.dish,
    });
  }
  return events.sort((a, b) => a.at - b.at || a.rank - b.rank || cmpStr(eventKey(a), eventKey(b)));
}

export interface RunResult {
  policy: Policy;
  doc: ServiceDoc;
  rejectedTables: string[];
  remakesApplied: number;
  remakesSkipped: number;
}

export interface RunHooks {
  /** Called after each event; `kind` is the event kind that was just applied. */
  afterEvent?: (doc: ServiceDoc, kind: PlanEvent['kind'], at: Seconds) => void;
}

/** Replay the plan through the same event functions the server uses. */
export function runService(
  plan: ServicePlan,
  kitchen: Kitchen,
  policy: Policy,
  hooks: RunHooks = {},
): RunResult {
  const doc = newServiceDoc(`service-${plan.seed}`, kitchen);
  const ctx = { kitchen, policy };
  const ticketIds = new Map<string, string>();
  const rejectedTables: string[] = [];
  let remakesApplied = 0;
  let remakesSkipped = 0;

  for (const e of planEvents(plan)) {
    if (e.kind === 'order') {
      try {
        const ticket = createTicket(
          doc,
          ctx,
          { table: e.ticket.table, courses: e.ticket.courses.map((c) => c.items) },
          e.at,
        );
        ticketIds.set(e.ticket.table, ticket.id);
      } catch (err) {
        if (!(err instanceof DomainError) || err.code !== 'item_86') throw err;
        rejectedTables.push(e.ticket.table);
      }
    } else if (e.kind === 'eighty_six') {
      eightySix(doc, ctx, e.itemId);
    } else if (e.kind === 'fire') {
      const id = ticketIds.get(e.table);
      const course = id
        ? doc.tickets.find((t) => t.id === id)?.courses.find((c) => c.n === e.courseN)
        : undefined;
      if (id && course && course.dishes.some((d) => d.status === 'held'))
        fireCourse(doc, ctx, id, e.courseN, e.at);
    } else {
      const id = ticketIds.get(e.table);
      const course = id
        ? doc.tickets.find((t) => t.id === id)?.courses.find((c) => c.n === e.courseN)
        : undefined;
      const dish = course?.dishes[e.dish - 1];
      // A dish can be sent back until its course has gone out at the ready time.
      if (
        course &&
        dish &&
        dish.status === 'fired' &&
        course.readyAt !== null &&
        e.at < course.readyAt
      ) {
        remakeDish(doc, ctx, dish.id, e.at);
        remakesApplied++;
      } else remakesSkipped++;
    }
    hooks.afterEvent?.(doc, e.kind, e.at);
  }
  return { policy, doc, rejectedTables, remakesApplied, remakesSkipped };
}

// ---------------------------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------------------------

export interface DishOutcome {
  ticketId: string;
  courseN: number;
  dishId: string;
  finish: Seconds;
  readyAt: Seconds;
  /** Ready time minus finish time: how long the plate waits for the rest of its course. */
  hold: Seconds;
}

export interface CourseOutcome {
  ticketId: string;
  courseN: number;
  dishCount: number;
  firedAt: Seconds;
  readyAt: Seconds;
  /** Latest minus earliest dish finish. */
  spread: Seconds;
}

export interface Metrics {
  dishes: number;
  courses: number;
  meanHold: number;
  p95Hold: number;
  meanSpread: number;
  coursesSpreadOver120: number;
  meanTimeToReady: number;
  peakGrillUtilisation: number;
}

export const SPREAD_LIMIT = 120;
export const UTILISATION_WINDOW = 900;

export function outcomes(doc: ServiceDoc): { dishes: DishOutcome[]; courses: CourseOutcome[] } {
  const dishes: DishOutcome[] = [];
  const courses: CourseOutcome[] = [];
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      if (course.status !== 'fired' || course.readyAt === null || course.firedAt === null) continue;
      const finishes: number[] = [];
      for (const dish of course.dishes) {
        const finish = dishFinish(dish);
        if (dish.status !== 'fired' || finish === null) continue;
        finishes.push(finish);
        dishes.push({
          ticketId: ticket.id,
          courseN: course.n,
          dishId: dish.id,
          finish,
          readyAt: course.readyAt,
          hold: course.readyAt - finish,
        });
      }
      courses.push({
        ticketId: ticket.id,
        courseN: course.n,
        dishCount: finishes.length,
        firedAt: course.firedAt,
        readyAt: course.readyAt,
        spread: Math.max(...finishes) - Math.min(...finishes),
      });
    }
  }
  return { dishes, courses };
}

/** Nearest-rank percentile of a list of numbers. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] as number;
}

const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;

/** Busiest 15-minute window of a station: busy seconds over capacity times window length. */
export function peakUtilisation(doc: ServiceDoc, kitchen: Kitchen, station: string): number {
  const capacity = kitchen.stations[station] as number;
  const intervals = doc.timelines[station] ?? [];
  const horizon = Math.max(0, ...intervals.map((iv) => iv.end));
  let peak = 0;
  for (let from = 0; from < horizon; from += UTILISATION_WINDOW) {
    const to = from + UTILISATION_WINDOW;
    let busy = 0;
    for (const iv of intervals)
      busy += Math.max(0, Math.min(iv.end, to) - Math.max(iv.start, from));
    peak = Math.max(peak, busy / (capacity * UTILISATION_WINDOW));
  }
  return peak;
}

export function computeMetrics(doc: ServiceDoc, kitchen: Kitchen): Metrics {
  const { dishes, courses } = outcomes(doc);
  return {
    dishes: dishes.length,
    courses: courses.length,
    meanHold: mean(dishes.map((d) => d.hold)),
    p95Hold: percentile(
      dishes.map((d) => d.hold),
      0.95,
    ),
    meanSpread: mean(courses.map((c) => c.spread)),
    coursesSpreadOver120: courses.filter((c) => c.spread > SPREAD_LIMIT).length,
    meanTimeToReady: mean(courses.map((c) => c.readyAt - c.firedAt)),
    peakGrillUtilisation: peakUtilisation(doc, kitchen, 'grill'),
  };
}

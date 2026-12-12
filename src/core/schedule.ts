import { StationTimeline } from './timeline.js';
import { ceilToGrid, cmpStr, GRID, type Seconds, type StationId } from './types.js';

export type TimelineSet = Map<StationId, StationTimeline>;

export interface PlanStep {
  stepId: string;
  station: StationId | null;
  duration: Seconds;
}

export interface DishPlan {
  dishId: string;
  steps: PlanStep[];
}

export interface Placement {
  stepId: string;
  station: StationId | null;
  start: Seconds;
  end: Seconds;
}

export interface CourseSchedule {
  readyAt: Seconds;
  /** Placements per dish id, in step order. */
  placements: Map<string, Placement[]>;
  /** Candidate ready times examined, including the one chosen. */
  candidatesTried: number;
  /**
   * True when every dish's last step ends exactly at readyAt. False only when more dishes end on
   * one station than it has slots (two desserts from a one-slot pastry station); then only the
   * dishes ending on that station are released from the alignment (the extras finish earlier and
   * wait), while dishes ending on stations with free capacity still end exactly at readyAt.
   */
  aligned: boolean;
}

export interface ScheduleOptions {
  now: Seconds;
  /** Never pick a ready time earlier than this (a remake may not pull the course earlier). */
  minReadyAt?: Seconds;
  /** How far past the lower bound the search may go before giving up. */
  horizon?: Seconds;
}

/** Courses up to this many dishes try every dish order; larger ones use longest-first only. */
export const EXHAUSTIVE_ORDER_LIMIT = 6;
export const DEFAULT_HORIZON = 6 * 3600;

export const chainLength = (plan: DishPlan): Seconds =>
  plan.steps.reduce((sum, s) => sum + s.duration, 0);

const signature = (plan: DishPlan): string =>
  plan.steps.map((s) => `${s.station ?? '-'}:${s.duration}`).join('|');

function timelineFor(timelines: TimelineSet, station: StationId): StationTimeline {
  const tl = timelines.get(station);
  if (!tl) throw new Error(`no timeline for station ${station}`);
  return tl;
}

function rollback(timelines: TimelineSet, placed: Placement[]): void {
  for (const p of placed)
    if (p.station !== null) timelineFor(timelines, p.station).remove(p.stepId);
}

/**
 * Place one dish backward from the ready time T. The last step occupies exactly [T - d, T);
 * every earlier step ends no later than the next step starts and is as late as capacity allows.
 * No step starts before notBefore. On success the intervals are added to the timelines.
 */
export function placeBackward(
  timelines: TimelineSet,
  plan: DishPlan,
  readyAt: Seconds,
  notBefore: Seconds,
  alignLast = true,
): Placement[] | null {
  const placed: Placement[] = [];
  let end = readyAt;
  for (let i = plan.steps.length - 1; i >= 0; i--) {
    const s = plan.steps[i] as PlanStep;
    let start: Seconds | null;
    if (s.station === null) {
      start = end - s.duration >= notBefore ? end - s.duration : null;
    } else {
      const tl = timelineFor(timelines, s.station);
      if (i === plan.steps.length - 1 && alignLast) {
        start =
          end - s.duration >= notBefore && tl.fits(end - s.duration, end) ? end - s.duration : null;
      } else {
        start = tl.fitsLatest(end, s.duration, notBefore);
      }
      if (start !== null) tl.add({ stepId: s.stepId, start, end: start + s.duration });
    }
    if (start === null) {
      rollback(timelines, placed);
      return null;
    }
    placed.unshift({ stepId: s.stepId, station: s.station, start, end: start + s.duration });
    end = start;
  }
  return placed;
}

/** Dish orders to try: longest chain first, then (for small courses) every distinct order. */
function* orderings(plans: DishPlan[]): Generator<DishPlan[]> {
  const longestFirst = [...plans].sort(
    (a, b) => chainLength(b) - chainLength(a) || cmpStr(a.dishId, b.dishId),
  );
  yield longestFirst;
  if (plans.length < 2 || plans.length > EXHAUSTIVE_ORDER_LIMIT) return;
  const first = longestFirst.map(signature).join('/');
  const seen = new Set<string>([first]);
  const base = [...longestFirst];
  const used = new Array<boolean>(base.length).fill(false);
  const current: DishPlan[] = [];
  function* walk(): Generator<DishPlan[]> {
    if (current.length === base.length) {
      const key = current.map(signature).join('/');
      if (!seen.has(key)) {
        seen.add(key);
        yield [...current];
      }
      return;
    }
    for (let i = 0; i < base.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      current.push(base[i] as DishPlan);
      yield* walk();
      current.pop();
      used[i] = false;
    }
  }
  yield* walk();
}

/** Whether a dish's last step must end exactly at T: not when its station is oversubscribed. */
const alignsAtEnd = (plan: DishPlan, loose: ReadonlySet<StationId>): boolean => {
  const station = (plan.steps[plan.steps.length - 1] as PlanStep).station;
  return station === null || !loose.has(station);
};

function attempt(
  timelines: TimelineSet,
  order: DishPlan[],
  readyAt: Seconds,
  now: Seconds,
  loose: ReadonlySet<StationId>,
): Map<string, Placement[]> | null {
  const all: Placement[] = [];
  const result = new Map<string, Placement[]>();
  for (const plan of order) {
    const placed = placeBackward(timelines, plan, readyAt, now, alignsAtEnd(plan, loose));
    if (!placed) {
      rollback(timelines, all);
      return null;
    }
    all.push(...placed);
    result.set(plan.dishId, placed);
  }
  rollback(timelines, all);
  return result;
}

/**
 * Earliest common ready time T on the GRID, from the lower bound now + longest chain, at which
 * every dish fits when placed backward from T. The timelines are left unchanged; the caller
 * commits the returned placements. Returns null when no T within the horizon works.
 */
export function scheduleCourse(
  timelines: TimelineSet,
  plans: DishPlan[],
  options: ScheduleOptions,
): CourseSchedule | null {
  if (plans.length === 0) return null;
  const { now } = options;
  const lowerBound = now + Math.max(...plans.map(chainLength));
  const first = ceilToGrid(Math.max(lowerBound, options.minReadyAt ?? 0));
  const last = first + (options.horizon ?? DEFAULT_HORIZON);

  // Every last step ends at T, so more dishes than slots on one station can never all meet there.
  const finalByStation = new Map<StationId, number>();
  for (const plan of plans) {
    const station = (plan.steps[plan.steps.length - 1] as PlanStep).station;
    if (station !== null) finalByStation.set(station, (finalByStation.get(station) ?? 0) + 1);
  }
  const loose = new Set<StationId>();
  for (const [station, count] of finalByStation) {
    if (count > timelineFor(timelines, station).capacity) loose.add(station);
  }
  const aligned = loose.size === 0;

  let tried = 0;
  for (let readyAt = first; readyAt <= last; readyAt += GRID) {
    tried++;
    // Each dish must fit alone; this rejects most candidates before any ordering is tried.
    let aloneOk = true;
    for (const plan of plans) {
      const placed = placeBackward(timelines, plan, readyAt, now, alignsAtEnd(plan, loose));
      if (!placed) {
        aloneOk = false;
        break;
      }
      rollback(timelines, placed);
    }
    if (!aloneOk) continue;
    for (const order of orderings(plans)) {
      const placements = attempt(timelines, order, readyAt, now, loose);
      if (placements) return { readyAt, placements, candidatesTried: tried, aligned };
    }
  }
  return null;
}

/** Commit placements into the timelines. */
export function commitPlacements(timelines: TimelineSet, placements: Iterable<Placement[]>): void {
  for (const list of placements) {
    for (const p of list) {
      if (p.station !== null) {
        timelineFor(timelines, p.station).add({ stepId: p.stepId, start: p.start, end: p.end });
      }
    }
  }
}

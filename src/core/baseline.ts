import { commitPlacements, type DishPlan, type Placement, type TimelineSet } from './schedule.js';
import type { Seconds } from './types.js';

/**
 * Fire-on-arrival: the policy of a display that shows every ticket to every station at once.
 * Each step starts as soon as its predecessor is done and its station has a free slot, in the
 * order the dishes were fired (first in, first out). Nothing is aligned to the other dishes.
 */
export function placeFireOnArrival(
  timelines: TimelineSet,
  plans: DishPlan[],
  now: Seconds,
): Map<string, Placement[]> {
  const result = new Map<string, Placement[]>();
  for (const plan of plans) {
    const placed: Placement[] = [];
    let at = now;
    for (const s of plan.steps) {
      let start = at;
      if (s.station !== null) {
        const tl = timelines.get(s.station);
        if (!tl) throw new Error(`no timeline for station ${s.station}`);
        start = tl.earliestFit(at, s.duration);
      }
      const p: Placement = { stepId: s.stepId, station: s.station, start, end: start + s.duration };
      placed.push(p);
      commitPlacements(timelines, [[p]]);
      at = p.end;
    }
    result.set(plan.dishId, placed);
  }
  return result;
}

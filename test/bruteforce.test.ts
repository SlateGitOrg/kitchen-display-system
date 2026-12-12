import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/rng.js';
import { scheduleCourse, type DishPlan, type TimelineSet } from '../src/core/schedule.js';
import { StationTimeline, peakConcurrency } from '../src/core/timeline.js';

const SLOT = 30;
const HORIZON = 6000;
const SLOTS = HORIZON / SLOT + 40;

interface Instance {
  now: number;
  capacity: Record<string, number>;
  committed: { station: string; start: number; end: number }[];
  dishes: { station: string; duration: number }[];
}

/** Random instance: committed work is placed greedily so it never exceeds capacity. */
function makeInstance(seed: number): Instance {
  const rng = makeRng(seed);
  const capacity = { s1: rng.int(1, 2), s2: rng.int(1, 2) };
  const now = SLOT * rng.int(0, 10);
  const usage: Record<string, number[]> = {
    s1: new Array<number>(SLOTS).fill(0),
    s2: new Array<number>(SLOTS).fill(0),
  };
  const committed: Instance['committed'] = [];
  for (let i = rng.int(0, 10); i > 0; i--) {
    const station = rng.pick(['s1', 's2']);
    const start = SLOT * rng.int(0, 40);
    const end = start + SLOT * rng.int(1, 10);
    const slots = usage[station]!;
    let ok = true;
    for (let k = start / SLOT; k < end / SLOT; k++)
      if (slots[k]! >= capacity[station as 's1']) ok = false;
    if (!ok) continue;
    for (let k = start / SLOT; k < end / SLOT; k++) slots[k]!++;
    committed.push({ station, start, end });
  }
  const dishes: Instance['dishes'] = [];
  const perStation: Record<string, number> = { s1: 0, s2: 0 };
  for (let i = rng.int(1, 3); i > 0; i--) {
    const station = rng.pick(['s1', 's2']);
    // Every dish ends at T, so a station takes no more dishes than it has slots.
    if (perStation[station]! >= capacity[station as 's1']) continue;
    perStation[station]!++;
    dishes.push({ station, duration: SLOT * rng.int(1, 10) });
  }
  if (dishes.length === 0) dishes.push({ station: 's1', duration: SLOT });
  return { now, capacity, committed, dishes };
}

/** Plain slot-by-slot search over a 30 s grid, sharing no code with the scheduler. */
function bruteForce(inst: Instance): number | null {
  const base: Record<string, number[]> = {
    s1: new Array<number>(SLOTS).fill(0),
    s2: new Array<number>(SLOTS).fill(0),
  };
  for (const c of inst.committed)
    for (let k = c.start / SLOT; k < c.end / SLOT; k++) base[c.station]![k]!++;
  for (let T = inst.now; T <= inst.now + HORIZON; T += SLOT) {
    const load = { s1: [...base.s1!], s2: [...base.s2!] };
    let ok = true;
    for (const d of inst.dishes) {
      const start = T - d.duration;
      if (start < inst.now) {
        ok = false;
        break;
      }
      for (let k = start / SLOT; k < T / SLOT; k++) load[d.station as 's1']![k]!++;
    }
    if (!ok) continue;
    for (const st of ['s1', 's2'] as const) {
      if (load[st].some((n) => n > inst.capacity[st]!)) ok = false;
    }
    if (ok) return T;
  }
  return null;
}

describe('earliest ready time against brute force', () => {
  it('matches a 30 s grid search on 1,000 seeded small instances', () => {
    let feasible = 0;
    for (let seed = 1; seed <= 1000; seed++) {
      const inst = makeInstance(seed);
      const timelines: TimelineSet = new Map(
        Object.entries(inst.capacity).map(([station, cap]) => [
          station,
          new StationTimeline(
            cap,
            inst.committed
              .filter((c) => c.station === station)
              .map((c, i) => ({ stepId: `c${i}`, start: c.start, end: c.end })),
          ),
        ]),
      );
      const plans: DishPlan[] = inst.dishes.map((d, i) => ({
        dishId: `d${i}`,
        steps: [{ stepId: `d${i}-s`, station: d.station, duration: d.duration }],
      }));
      const got = scheduleCourse(timelines, plans, { now: inst.now, horizon: HORIZON });
      const want = bruteForce(inst);
      expect(got?.readyAt ?? null, `seed ${seed}`).toBe(want);
      if (want !== null) feasible++;
    }
    expect(feasible).toBeGreaterThan(900);
  });
});

interface MultiInstance extends Omit<Instance, 'dishes'> {
  dishes: { steps: { station: string | null; duration: number }[] }[];
}

/** Like makeInstance, but dishes have one to three steps (some passive) and share stations. */
function makeMultiInstance(seed: number): MultiInstance {
  const base = makeInstance(seed + 100_000);
  const rng = makeRng(seed);
  const finals: Record<string, number> = { s1: 0, s2: 0 };
  const dishes: MultiInstance['dishes'] = [];
  for (let i = rng.int(2, 3); i > 0; i--) {
    const steps: MultiInstance['dishes'][number]['steps'] = [];
    for (let k = rng.int(1, 3); k > 0; k--) {
      const passive = k > 1 && rng.int(0, 5) === 0;
      steps.push({
        station: passive ? null : rng.pick(['s1', 's2']),
        duration: SLOT * rng.int(1, 5),
      });
    }
    const last = steps[steps.length - 1]!;
    if (last.station !== null) {
      if (finals[last.station]! >= base.capacity[last.station as 's1']!) last.station = null;
      else finals[last.station]!++;
    }
    dishes.push({ steps });
  }
  return { now: base.now, capacity: base.capacity, committed: base.committed, dishes };
}

/**
 * Exhaustive search: every dish's last step ends at T, every earlier step may start at any grid
 * slot that ends no later than the following step starts. Dish order is not a choice here, so
 * this also checks that trying orders in the scheduler loses nothing.
 */
function bruteForceMulti(inst: MultiInstance): number | null {
  const load: Record<string, number[]> = {
    s1: new Array<number>(SLOTS).fill(0),
    s2: new Array<number>(SLOTS).fill(0),
  };
  for (const c of inst.committed)
    for (let k = c.start / SLOT; k < c.end / SLOT; k++) load[c.station]![k]!++;
  const fits = (station: string | null, start: number, end: number): boolean => {
    if (station === null) return true;
    for (let k = start / SLOT; k < end / SLOT; k++)
      if (load[station]![k]! + 1 > inst.capacity[station as 's1']!) return false;
    return true;
  };
  const mark = (station: string | null, start: number, end: number, by: number) => {
    if (station === null) return;
    for (let k = start / SLOT; k < end / SLOT; k++) load[station]![k]! += by;
  };
  // Flatten to (dish, step index) tasks, last steps first, so each earlier step knows its limit.
  const place = (dish: number, step: number, limit: number, T: number): boolean => {
    if (dish === inst.dishes.length) return true;
    const steps = inst.dishes[dish]!.steps;
    if (step < 0) return place(dish + 1, (inst.dishes[dish + 1]?.steps.length ?? 1) - 1, T, T);
    const s = steps[step]!;
    const latest = limit - s.duration;
    const earliest = step === steps.length - 1 ? latest : inst.now;
    for (let start = latest; start >= earliest; start -= SLOT) {
      if (start < inst.now || !fits(s.station, start, start + s.duration)) continue;
      mark(s.station, start, start + s.duration, 1);
      const ok = place(dish, step - 1, start, T);
      mark(s.station, start, start + s.duration, -1);
      if (ok) return true;
    }
    return false;
  };
  for (let T = inst.now; T <= inst.now + HORIZON; T += SLOT) {
    if (place(0, inst.dishes[0]!.steps.length - 1, T, T)) return T;
  }
  return null;
}

describe('multi-step courses against exhaustive search', () => {
  it('is never earlier than the optimum, and misses it on exactly 9 of 600 seeded instances', () => {
    let feasible = 0;
    let multiStep = 0;
    const misses: number[] = [];
    for (let seed = 1; seed <= 600; seed++) {
      const inst = makeMultiInstance(seed);
      const timelines: TimelineSet = new Map(
        Object.entries(inst.capacity).map(([station, cap]) => [
          station,
          new StationTimeline(
            cap,
            inst.committed
              .filter((c) => c.station === station)
              .map((c, i) => ({ stepId: `c${i}`, start: c.start, end: c.end })),
          ),
        ]),
      );
      const plans: DishPlan[] = inst.dishes.map((d, i) => ({
        dishId: `d${i}`,
        steps: d.steps.map((s, k) => ({ stepId: `d${i}-${k}`, ...s })),
      }));
      if (plans.some((p) => p.steps.length > 1)) multiStep++;
      const got = scheduleCourse(timelines, plans, { now: inst.now, horizon: HORIZON });
      const want = bruteForceMulti(inst);
      // Sound: a ready time the scheduler returns is never earlier than the true optimum.
      if (got) expect(want, `seed ${seed}`).not.toBeNull();
      if (got && want !== null) expect(got.readyAt, `seed ${seed}`).toBeGreaterThanOrEqual(want);
      if (got?.readyAt !== want) misses.push(seed);
      if (got) feasible++;
    }
    expect(multiStep).toBeGreaterThan(500);
    expect(feasible).toBeGreaterThan(500);
    // Placing each dish as late as it fits can crowd out a dish placed after it, so on a few
    // instances (9 of 600 here) the scheduler returns a later, still valid, time than the optimum.
    expect(misses).toHaveLength(9);
  });
});

describe('oversubscribed courses (more dishes end on a station than it has slots)', () => {
  it('end dishes on free stations exactly at T and never exceed capacity, on 500 seeded instances', () => {
    const rng = makeRng(4242);
    let oversubscribed = 0;
    for (let seed = 0; seed < 500; seed++) {
      const capacity = { s1: rng.int(1, 2), s2: rng.int(1, 3) };
      const now = SLOT * rng.int(0, 10);
      const dishes = Array.from({ length: rng.int(2, 5) }, () => ({
        station: rng.pick(['s1', 's2']) as 's1' | 's2',
        duration: SLOT * rng.int(1, 8),
      }));
      const count = { s1: 0, s2: 0 };
      for (const d of dishes) count[d.station]++;
      const loose = (['s1', 's2'] as const).filter((st) => count[st] > capacity[st]);
      if (loose.length > 0) oversubscribed++;
      const timelines: TimelineSet = new Map(
        (['s1', 's2'] as const).map((st) => [st, new StationTimeline(capacity[st], [])]),
      );
      const plans: DishPlan[] = dishes.map((d, i) => ({
        dishId: `d${i}`,
        steps: [{ stepId: `d${i}-s`, station: d.station, duration: d.duration }],
      }));
      const out = scheduleCourse(timelines, plans, { now, horizon: HORIZON });
      expect(out, `seed ${seed}`).not.toBeNull();
      const ends = new Map<number, number>();
      const all = [...out!.placements.values()].flat();
      dishes.forEach((d, i) => {
        const end = out!.placements.get(`d${i}`)!.at(-1)!.end;
        ends.set(i, end);
        if (!loose.includes(d.station)) expect(end, `seed ${seed} dish ${i}`).toBe(out!.readyAt);
        else expect(end).toBeLessThanOrEqual(out!.readyAt);
      });
      for (const st of ['s1', 's2'] as const) {
        const onSt = all
          .filter((p) => p.station === st)
          .map((p) => ({ id: p.stepId, start: p.start, end: p.end }));
        expect(peakConcurrency(onSt), `seed ${seed} ${st}`).toBeLessThanOrEqual(capacity[st]);
      }
    }
    expect(oversubscribed).toBeGreaterThan(100);
  });
});

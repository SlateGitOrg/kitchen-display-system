import { describe, expect, it } from 'vitest';
import { DEFAULT_KITCHEN } from '../src/core/menu.js';
import { mulberry32 } from '../src/core/rng.js';
import {
  computeMetrics,
  EIGHTY_SIX_AT,
  generateService,
  percentile,
  planEvents,
  runService,
} from '../src/core/simulate.js';
import type { ServiceDoc } from '../src/core/types.js';
import { verifyService } from '../src/core/verify.js';

const plan = generateService(DEFAULT_KITCHEN, 37);
const scheduled = runService(plan, DEFAULT_KITCHEN, 'scheduled');
const baseline = runService(plan, DEFAULT_KITCHEN, 'fire-on-arrival');

describe('mulberry32', () => {
  it('is deterministic and uniform in [0, 1)', () => {
    const a = mulberry32(37);
    const b = mulberry32(37);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(xs.reduce((s, x) => s + x, 0) / xs.length).toBeCloseTo(0.5, 1);
  });
});

describe('seed-37 service plan', () => {
  it('has the documented shape', () => {
    expect(plan.tickets).toHaveLength(60);
    const dishes = plan.tickets.flatMap((t) => t.courses.flatMap((c) => c.items));
    expect(dishes).toHaveLength(254);
    expect(new Set(dishes).size).toBeLessThanOrEqual(24);
    for (const t of plan.tickets) {
      expect(t.covers).toBeGreaterThanOrEqual(2);
      expect(t.covers).toBeLessThanOrEqual(6);
      expect([2, 3]).toContain(t.courses.length);
    }
    expect(plan.remakes).toHaveLength(11);
    expect(plan.eightySix).toEqual({ at: EIGHTY_SIX_AT, itemId: 'seabass' });
  });

  it('puts about half the tables in the 19:30-20:30 peak', () => {
    const peak = plan.tickets.filter((t) => t.orderAt >= 5400 && t.orderAt <= 9000).length;
    expect(peak).toBe(30);
  });

  it('is reproducible and totally ordered', () => {
    expect(generateService(DEFAULT_KITCHEN, 37)).toEqual(plan);
    expect(generateService(DEFAULT_KITCHEN, 38)).not.toEqual(plan);
    const events = planEvents(plan);
    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.at).toBeGreaterThanOrEqual(events[i - 1]!.at);
    }
  });
});

describe('scheduled service', () => {
  it('never exceeds station capacity and never starts a step before its course fired', () => {
    expect(verifyService(scheduled.doc, DEFAULT_KITCHEN)).toEqual([]);
    for (const [station, capacity] of Object.entries(DEFAULT_KITCHEN.stations)) {
      // Direct count at every interval start, apart from the verifier's own sweep.
      const list = scheduled.doc.timelines[station] ?? [];
      for (const { start } of list) {
        expect(list.filter((iv) => iv.start <= start && iv.end > start).length).toBeLessThanOrEqual(
          capacity,
        );
      }
    }
  });

  it('refuses tickets with the 86d item after 20:00 and applies remakes', () => {
    expect(scheduled.rejectedTables).toEqual(['T51', 'T20', 'T24', 'T43', 'T19', 'T30']);
    for (const table of scheduled.rejectedTables) {
      const t = plan.tickets.find((x) => x.table === table)!;
      expect(t.orderAt).toBeGreaterThanOrEqual(EIGHTY_SIX_AT);
      expect(t.courses.flatMap((c) => c.items)).toContain('seabass');
    }
    expect(scheduled.remakesApplied).toBe(9);
    expect(scheduled.remakesSkipped).toBe(2);
    expect(
      scheduled.doc.tickets
        .flatMap((t) => t.courses.flatMap((c) => c.dishes))
        .some((d) => d.attempt > 0),
    ).toBe(true);
  });

  it('never changes earlier committed intervals when a later course fires', () => {
    const seen = new Map<string, string>();
    const remade = new Set<string>();
    runService(plan, DEFAULT_KITCHEN, 'scheduled', {
      afterEvent: (doc: ServiceDoc, kind) => {
        for (const t of doc.tickets)
          for (const c of t.courses)
            for (const d of c.dishes) {
              if (d.attempt > 0) remade.add(d.id);
              for (const s of [...d.history, ...d.steps]) {
                if (s.start === null) continue;
                const now = `${s.start}-${s.end}-${s.aborted}`;
                const before = seen.get(s.id);
                // Only a remake (or its re-planned course) may rewrite a step; a fire never does.
                if (kind === 'fire' && before !== undefined) expect(now, s.id).toBe(before);
                seen.set(s.id, now);
              }
            }
      },
    });
    expect(seen.size).toBeGreaterThan(250);
    expect(remade.size).toBeGreaterThan(0);
  });
});

describe('scheduled against fire-on-arrival on identical tickets', () => {
  const s = computeMetrics(scheduled.doc, DEFAULT_KITCHEN);
  const b = computeMetrics(baseline.doc, DEFAULT_KITCHEN);

  it('cooks the same dishes in the same courses', () => {
    expect(s.dishes).toBe(225);
    expect(b.dishes).toBe(225);
    expect(s.courses).toBe(137);
    expect(b.courses).toBe(137);
    expect(baseline.rejectedTables).toEqual(scheduled.rejectedTables);
  });

  it('is a valid schedule under both policies', () => {
    expect(verifyService(baseline.doc, DEFAULT_KITCHEN, { policy: 'fire-on-arrival' })).toEqual([]);
  });

  it('pins the seeded results', () => {
    expect(s.meanHold).toBeCloseTo(18.67, 2);
    expect(s.p95Hold).toBe(0);
    expect(s.meanSpread).toBeCloseTo(24.53, 2);
    expect(s.coursesSpreadOver120).toBe(6);
    expect(b.meanHold).toBeCloseTo(168.2, 2);
    expect(b.p95Hold).toBe(660);
    expect(b.meanSpread).toBeCloseTo(221.5, 1);
    expect(b.coursesSpreadOver120).toBe(39);
  });

  it('lowers mean hold, p95 hold and the count of spread courses', () => {
    expect(s.meanHold).toBeLessThan(b.meanHold);
    expect(s.p95Hold).toBeLessThan(b.p95Hold);
    expect(s.meanSpread).toBeLessThan(b.meanSpread);
    expect(s.coursesSpreadOver120).toBeLessThan(b.coursesSpreadOver120);
  });

  it('pays for it with a longer wait for the table, and says so', () => {
    expect(s.meanTimeToReady).toBeGreaterThan(b.meanTimeToReady);
    expect(s.meanTimeToReady - b.meanTimeToReady).toBeLessThan(100);
  });
});

describe('percentile', () => {
  it('uses the nearest rank', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(
      percentile(
        Array.from({ length: 20 }, (_, i) => i + 1),
        0.95,
      ),
    ).toBe(19);
  });
});

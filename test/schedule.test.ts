import { describe, expect, it } from 'vitest';
import { createTicket, fireCourse } from '../src/core/events.js';
import { DEFAULT_KITCHEN, makeKitchen } from '../src/core/menu.js';
import { chainLength, scheduleCourse, type DishPlan } from '../src/core/schedule.js';
import { loadTimelines } from '../src/core/events.js';
import { newServiceDoc } from '../src/core/types.js';
import { verifyService } from '../src/core/verify.js';
import { fireAB, MINI_KITCHEN, rig, stepOf } from './fixtures.js';

describe('fixture: steak and fries, then burger and fries', () => {
  it('gives ticket A T = 600 with the fries started last', () => {
    const r = rig(MINI_KITCHEN);
    const { a } = fireAB(r);
    const course = r.doc.tickets[0]!.courses[0]!;
    expect(course.readyAt).toBe(600);
    expect(stepOf(r.doc, `${a}-c1-d1`)).toMatchObject({ start: 0, end: 600 });
    expect(stepOf(r.doc, `${a}-c1-d2`)).toMatchObject({ start: 360, end: 600 });
  });

  it('gives ticket B T = 900 around the steak on the grill', () => {
    const r = rig(MINI_KITCHEN);
    const { b } = fireAB(r);
    expect(r.doc.tickets[1]!.courses[0]!.readyAt).toBe(900);
    expect(stepOf(r.doc, `${b}-c1-d1`)).toMatchObject({ start: 600, end: 900 });
    expect(stepOf(r.doc, `${b}-c1-d2`)).toMatchObject({ start: 660, end: 900 });
  });

  it('leaves every dish with hold 0 and passes the independent audit', () => {
    const r = rig(MINI_KITCHEN);
    fireAB(r);
    for (const t of r.doc.tickets) {
      const course = t.courses[0]!;
      for (const d of course.dishes) expect(d.steps.at(-1)!.end).toBe(course.readyAt);
    }
    expect(verifyService(r.doc, MINI_KITCHEN)).toEqual([]);
  });
});

describe('multi-step chains', () => {
  it('places a ribeye backward through a passive rest on an idle kitchen', () => {
    const r = rig(DEFAULT_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'R', courses: [['ribeye']] }, 0);
    const fired = fireCourse(r.doc, r.ctx, t.id, 1, 0);
    expect(fired.readyAt).toBe(1080);
    const id = `${t.id}-c1-d1`;
    expect(stepOf(r.doc, id, 0, 0)).toMatchObject({ station: 'grill', start: 0, end: 720 });
    expect(stepOf(r.doc, id, 0, 1)).toMatchObject({ station: null, start: 720, end: 1020 });
    expect(stepOf(r.doc, id, 0, 2)).toMatchObject({ station: 'pass', start: 1020, end: 1080 });
    expect(verifyService(r.doc, DEFAULT_KITCHEN)).toEqual([]);
  });

  it('starts the slow dish first and delays the quick ones so all end together', () => {
    const r = rig(DEFAULT_KITCHEN);
    const t = createTicket(
      r.doc,
      r.ctx,
      { table: 'X', courses: [['sirloin', 'caesar', 'calamari']] },
      100,
    );
    const fired = fireCourse(r.doc, r.ctx, t.id, 1, 105);
    expect(fired.readyAt).toBe(705); // 105 s now plus the 600 s steak
    const starts = ['d1', 'd2', 'd3'].map((d) => stepOf(r.doc, `${t.id}-c1-${d}`).start);
    expect(starts).toEqual([105, 525, 450]);
  });

  it('never starts a step before now', () => {
    const r = rig(DEFAULT_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'Y', courses: [['ribeye']] }, 0);
    fireCourse(r.doc, r.ctx, t.id, 1, 90);
    expect(stepOf(r.doc, `${t.id}-c1-d1`).start).toBe(90);
  });
});

describe('scheduleCourse', () => {
  const plan = (dishId: string, station: string, duration: number): DishPlan => ({
    dishId,
    steps: [{ stepId: `${dishId}-s0`, station, duration }],
  });

  it('starts the search at now plus the longest chain', () => {
    const doc = newServiceDoc('s', MINI_KITCHEN);
    const out = scheduleCourse(
      loadTimelines(doc, MINI_KITCHEN),
      [plan('a', 'grill', 600), plan('b', 'fryer', 240)],
      { now: 30 },
    );
    expect(out?.readyAt).toBe(630);
    expect(out?.aligned).toBe(true);
  });

  it('does not pull a remake earlier than minReadyAt', () => {
    const doc = newServiceDoc('s', MINI_KITCHEN);
    const out = scheduleCourse(loadTimelines(doc, MINI_KITCHEN), [plan('a', 'fryer', 240)], {
      now: 0,
      minReadyAt: 700,
    });
    expect(out?.readyAt).toBe(705);
  });

  it('lets dishes end early when more finish on a station than it has slots', () => {
    const doc = newServiceDoc('s', MINI_KITCHEN);
    const plans = [plan('a', 'grill', 300), plan('b', 'grill', 300)];
    const out = scheduleCourse(loadTimelines(doc, MINI_KITCHEN), plans, { now: 0 });
    expect(out?.aligned).toBe(false);
    expect(out?.readyAt).toBe(600);
    const ends = [...out!.placements.values()].map((p) => p.at(-1)!.end).sort((x, y) => x - y);
    expect(ends).toEqual([300, 600]);
  });

  it('keeps dishes on free stations ending at T when another station is oversubscribed', () => {
    const doc = newServiceDoc('s', MINI_KITCHEN);
    const plans = [plan('a', 'grill', 300), plan('b', 'grill', 300), plan('c', 'fryer', 240)];
    const out = scheduleCourse(loadTimelines(doc, MINI_KITCHEN), plans, { now: 0 });
    expect(out?.aligned).toBe(false);
    expect(out?.readyAt).toBe(600);
    const end = (id: string) => out!.placements.get(id)!.at(-1)!.end;
    expect(end('c')).toBe(600);
    expect([end('a'), end('b')].sort((x, y) => x - y)).toEqual([300, 600]);
  });

  it('moves T rather than let a free-station dish end early under an oversubscribed course', () => {
    const doc = newServiceDoc('s', MINI_KITCHEN);
    const timelines = loadTimelines(doc, MINI_KITCHEN);
    timelines.get('fryer')!.add({ stepId: 'busy', start: 540, end: 600 });
    const plans = [plan('a', 'grill', 300), plan('b', 'grill', 300), plan('c', 'fryer', 240)];
    const out = scheduleCourse(timelines, plans, { now: 0 });
    // The fryer dish would fit earlier ([300, 540)) but then it would wait; T moves to 840.
    expect(out?.readyAt).toBe(840);
    expect(out?.placements.get('c')!.at(-1)!.end).toBe(840);
  });

  it('audits a mixed oversubscribed course: the free-station dish must still end at T', () => {
    const r = rig(MINI_KITCHEN);
    const t = createTicket(
      r.doc,
      r.ctx,
      { table: 'M', courses: [['burger', 'burger', 'fries']] },
      0,
    );
    fireCourse(r.doc, r.ctx, t.id, 1, 0);
    expect(verifyService(r.doc, MINI_KITCHEN)).toEqual([]);
    const fries = stepOf(r.doc, `${t.id}-c1-d3`);
    expect(fries.end).toBe(r.doc.tickets[0]!.courses[0]!.readyAt);
    // Tampering: move the fries earlier (timeline kept in step) and the audit must object.
    const iv = r.doc.timelines['fryer']!.find((x) => x.stepId === fries.id)!;
    fries.start! -= 15;
    fries.end! -= 15;
    iv.start -= 15;
    iv.end -= 15;
    expect(verifyService(r.doc, MINI_KITCHEN).join('\n')).toMatch(/not at the shared ready time/);
  });

  it('returns null when the horizon is exhausted', () => {
    const doc = newServiceDoc('s', MINI_KITCHEN);
    const tl = loadTimelines(doc, MINI_KITCHEN);
    tl.get('fryer')!.add({ stepId: 'block', start: 0, end: 100_000 });
    expect(scheduleCourse(tl, [plan('a', 'fryer', 240)], { now: 0, horizon: 1000 })).toBeNull();
  });

  it('tries every dish order: a course of mixed chains still fits', () => {
    const kitchen = makeKitchen({ a: 1, b: 1 }, [
      {
        id: 'p',
        name: 'P',
        course: 2,
        steps: [
          { station: 'a', duration: 60, label: '' },
          { station: 'b', duration: 60, label: '' },
        ],
      },
      {
        id: 'q',
        name: 'Q',
        course: 2,
        steps: [
          { station: 'b', duration: 120, label: '' },
          { station: 'a', duration: 60, label: '' },
        ],
      },
    ]);
    const r = rig(kitchen);
    const t = createTicket(r.doc, r.ctx, { table: 'M', courses: [['p', 'q']] }, 0);
    const fired = fireCourse(r.doc, r.ctx, t.id, 1, 0);
    expect(verifyService(r.doc, kitchen)).toEqual([]);
    expect(fired.readyAt).toBeGreaterThanOrEqual(180);
    expect(
      chainLength({
        dishId: 'q',
        steps: [
          { stepId: 'x', station: 'b', duration: 120 },
          { stepId: 'y', station: 'a', duration: 60 },
        ],
      }),
    ).toBe(180);
  });
});

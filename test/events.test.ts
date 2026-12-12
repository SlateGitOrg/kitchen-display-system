import { describe, expect, it } from 'vitest';
import { bumpStep, createTicket, eightySix, fireCourse, remakeDish } from '../src/core/events.js';
import { DEFAULT_KITCHEN } from '../src/core/menu.js';
import { DomainError } from '../src/core/types.js';
import { verifyService } from '../src/core/verify.js';
import { fireAB, MINI_KITCHEN, rig, stepOf } from './fixtures.js';

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) return err.code;
    throw err;
  }
  return 'no error';
};

describe('fire', () => {
  it('never changes a committed interval of earlier tickets', () => {
    const r = rig(MINI_KITCHEN);
    const a = createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak', 'fries']] }, 0);
    fireCourse(r.doc, r.ctx, a.id, 1, 0);
    const before = structuredClone({ tickets: r.doc.tickets, timelines: r.doc.timelines });
    const b = createTicket(r.doc, r.ctx, { table: 'B', courses: [['burger', 'fries']] }, 60);
    fireCourse(r.doc, r.ctx, b.id, 1, 60);
    expect(r.doc.tickets[0]).toEqual(before.tickets[0]);
    for (const [station, list] of Object.entries(before.timelines)) {
      expect(r.doc.timelines[station]).toEqual(expect.arrayContaining(list));
    }
  });

  it('refuses to fire a course twice and unknown ids', () => {
    const r = rig(MINI_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak']] }, 0);
    fireCourse(r.doc, r.ctx, t.id, 1, 0);
    expect(codeOf(() => fireCourse(r.doc, r.ctx, t.id, 1, 5))).toBe('already_fired');
    expect(codeOf(() => fireCourse(r.doc, r.ctx, 'nope', 1, 5))).toBe('unknown_ticket');
    expect(codeOf(() => fireCourse(r.doc, r.ctx, t.id, 9, 5))).toBe('unknown_course');
  });

  it('keeps a later course unfired until asked', () => {
    const r = rig(MINI_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'A', courses: [['fries'], ['steak']] }, 0);
    fireCourse(r.doc, r.ctx, t.id, 1, 0);
    expect(t.courses[1]!.status).toBe('held');
    expect(r.doc.timelines.grill).toEqual([]);
  });
});

describe('create', () => {
  it('rejects empty tickets and unknown items', () => {
    const r = rig(MINI_KITCHEN);
    expect(codeOf(() => createTicket(r.doc, r.ctx, { table: 'A', courses: [] }, 0))).toBe(
      'empty_ticket',
    );
    expect(codeOf(() => createTicket(r.doc, r.ctx, { table: 'A', courses: [['nope']] }, 0))).toBe(
      'unknown_item',
    );
    expect(r.doc.tickets).toHaveLength(0);
  });
});

describe('remake', () => {
  it("moves A's course to T = 1140 when the fries cannot rejoin, leaving B untouched", () => {
    const r = rig(MINI_KITCHEN);
    const { a } = fireAB(r);
    const bBefore = structuredClone(r.doc.tickets[1]);
    const result = remakeDish(r.doc, r.ctx, `${a}-c1-d2`, 500);
    expect(result).toMatchObject({ previousReadyAt: 600, readyAt: 1140, moved: true });
    expect(stepOf(r.doc, `${a}-c1-d2`, 1)).toMatchObject({ start: 900, end: 1140 });
    // The spoiled fries stop where they were cut off, which frees [500, 660) for nothing shorter.
    expect(stepOf(r.doc, `${a}-c1-d2`, 0)).toMatchObject({ start: 360, end: 500, aborted: true });
    expect(r.doc.tickets[0]!.courses[0]!.readyAt).toBe(1140);
    expect(r.doc.tickets[0]!.courses[0]!.moves).toBe(1);
    expect(r.doc.tickets[1]).toEqual(bBefore);
    expect(verifyService(r.doc, MINI_KITCHEN)).toEqual([]);
  });

  it('rejoins the original ready time when the remake still fits', () => {
    const r = rig(MINI_KITCHEN);
    const { a } = fireAB(r);
    // At t = 100 the fries (started at 360) have not begun: nothing is cut and T holds.
    const result = remakeDish(r.doc, r.ctx, `${a}-c1-d2`, 100);
    expect(result).toMatchObject({ readyAt: 600, moved: false });
    expect(stepOf(r.doc, `${a}-c1-d2`, 1)).toMatchObject({ start: 360, end: 600 });
    expect(verifyService(r.doc, MINI_KITCHEN)).toEqual([]);
  });

  it('re-plans dishes that have not started yet along with the remade one', () => {
    const r = rig(DEFAULT_KITCHEN);
    const t = createTicket(
      r.doc,
      r.ctx,
      { table: 'Z', courses: [['sirloin', 'caesar', 'wings']] },
      0,
    );
    fireCourse(r.doc, r.ctx, t.id, 1, 0);
    // Caesar starts at 420, wings at 120. At 300 the wings are cooking, the caesar is not.
    const result = remakeDish(r.doc, r.ctx, `${t.id}-c1-d1`, 300);
    expect(result.readyAt).toBe(900);
    expect(stepOf(r.doc, `${t.id}-c1-d2`)).toMatchObject({ start: 720, end: 900 }); // caesar moved
    expect(stepOf(r.doc, `${t.id}-c1-d3`)).toMatchObject({ start: 120, end: 600 }); // wings stay
    expect(verifyService(r.doc, DEFAULT_KITCHEN)).toEqual([]);
  });

  it('refuses to remake a dish that was never fired', () => {
    const r = rig(MINI_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak']] }, 0);
    expect(codeOf(() => remakeDish(r.doc, r.ctx, `${t.id}-c1-d1`, 10))).toBe('dish_not_fired');
  });
});

describe('86', () => {
  it('rejects new tickets that contain the item', () => {
    const r = rig(MINI_KITCHEN);
    eightySix(r.doc, r.ctx, 'steak');
    expect(
      codeOf(() => createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak', 'fries']] }, 0)),
    ).toBe('item_86');
    expect(r.doc.tickets).toHaveLength(0);
  });

  it('rejects unfired dishes but leaves fired ones cooking', () => {
    const r = rig(MINI_KITCHEN);
    const a = createTicket(
      r.doc,
      r.ctx,
      { table: 'A', courses: [['steak'], ['steak', 'fries']] },
      0,
    );
    fireCourse(r.doc, r.ctx, a.id, 1, 0);
    const out = eightySix(r.doc, r.ctx, 'steak');
    expect(out.rejectedDishIds).toEqual([`${a.id}-c2-d1`]);
    expect(a.courses[0]!.dishes[0]!.status).toBe('fired');
    // The second course now fires with only the fries.
    expect(fireCourse(r.doc, r.ctx, a.id, 2, 100).dishIds).toEqual([`${a.id}-c2-d2`]);
  });

  it('cannot fire a course whose dishes are all rejected', () => {
    const r = rig(MINI_KITCHEN);
    const a = createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak']] }, 0);
    eightySix(r.doc, r.ctx, 'steak');
    expect(codeOf(() => fireCourse(r.doc, r.ctx, a.id, 1, 0))).toBe('empty_course');
  });
});

describe('bump', () => {
  it('marks a due step done and frees the rest of its slot', () => {
    const r = rig(MINI_KITCHEN);
    const { a } = fireAB(r);
    const id = stepOf(r.doc, `${a}-c1-d2`).id;
    expect(codeOf(() => bumpStep(r.doc, r.ctx, id, 100))).toBe('not_due');
    bumpStep(r.doc, r.ctx, id, 500);
    expect(stepOf(r.doc, `${a}-c1-d2`)).toMatchObject({ doneAt: 500, end: 500 });
    expect(r.doc.timelines.fryer?.find((iv) => iv.stepId === id)?.end).toBe(500);
    expect(codeOf(() => bumpStep(r.doc, r.ctx, id, 510))).toBe('already_bumped');
    expect(verifyService(r.doc, MINI_KITCHEN)).toEqual([]);
  });

  it('rejects a step that was never fired', () => {
    const r = rig(MINI_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak']] }, 0);
    expect(codeOf(() => bumpStep(r.doc, r.ctx, `${t.id}-c1-d1-a0-s0`, 10))).toBe('step_not_placed');
    expect(codeOf(() => bumpStep(r.doc, r.ctx, 'nope', 10))).toBe('unknown_step');
  });
});

import { describe, expect, it } from 'vitest';
import { outcomes } from '../src/core/simulate.js';
import { verifyService } from '../src/core/verify.js';
import { fireAB, MINI_KITCHEN, rig, stepOf } from './fixtures.js';

describe('fire-on-arrival on the steak and fries fixture', () => {
  it("runs A's fries at once and holds them 360 s", () => {
    const r = rig(MINI_KITCHEN, 'fire-on-arrival');
    const { a } = fireAB(r);
    expect(stepOf(r.doc, `${a}-c1-d2`)).toMatchObject({ start: 0, end: 240 });
    const holds = outcomes(r.doc).dishes.filter((d) => d.ticketId === a);
    expect(holds.find((d) => d.dishId === `${a}-c1-d2`)?.hold).toBe(360);
    expect(holds.find((d) => d.dishId === `${a}-c1-d1`)?.hold).toBe(0);
  });

  it("queues B's fries behind A's and holds them 420 s", () => {
    const r = rig(MINI_KITCHEN, 'fire-on-arrival');
    const { b } = fireAB(r);
    expect(stepOf(r.doc, `${b}-c1-d2`)).toMatchObject({ start: 240, end: 480 });
    expect(stepOf(r.doc, `${b}-c1-d1`)).toMatchObject({ start: 600, end: 900 });
    const hold = outcomes(r.doc).dishes.find((d) => d.dishId === `${b}-c1-d2`)?.hold;
    expect(hold).toBe(420);
  });

  it('is still a capacity-feasible schedule', () => {
    const r = rig(MINI_KITCHEN, 'fire-on-arrival');
    fireAB(r);
    expect(verifyService(r.doc, MINI_KITCHEN, { policy: 'fire-on-arrival' })).toEqual([]);
  });
});

import { createTicket, fireCourse, type Context } from '../src/core/events.js';
import { makeKitchen } from '../src/core/menu.js';
import { newServiceDoc, type Kitchen, type ServiceDoc } from '../src/core/types.js';

/** Grill and fryer with one slot each: the smallest kitchen that shows the problem. */
export const MINI_KITCHEN: Kitchen = makeKitchen({ grill: 1, fryer: 1 }, [
  {
    id: 'steak',
    name: 'Steak',
    course: 2,
    steps: [{ station: 'grill', duration: 600, label: 'grill' }],
  },
  {
    id: 'burger',
    name: 'Burger',
    course: 2,
    steps: [{ station: 'grill', duration: 300, label: 'grill' }],
  },
  {
    id: 'fries',
    name: 'Fries',
    course: 1,
    steps: [{ station: 'fryer', duration: 240, label: 'fry' }],
  },
]);

export interface Rig {
  doc: ServiceDoc;
  ctx: Context;
}

export function rig(kitchen: Kitchen, policy: Context['policy'] = 'scheduled'): Rig {
  return { doc: newServiceDoc('test', kitchen), ctx: { kitchen, policy } };
}

/** Ticket A (steak + fries) fired at t = 0, ticket B (burger + fries) fired at t = 60. */
export function fireAB(r: Rig): { a: string; b: string } {
  const a = createTicket(r.doc, r.ctx, { table: 'A', courses: [['steak', 'fries']] }, 0);
  fireCourse(r.doc, r.ctx, a.id, 1, 0);
  const b = createTicket(r.doc, r.ctx, { table: 'B', courses: [['burger', 'fries']] }, 60);
  fireCourse(r.doc, r.ctx, b.id, 1, 60);
  return { a: a.id, b: b.id };
}

export function stepOf(doc: ServiceDoc, dishId: string, attempt = 0, index = 0) {
  for (const t of doc.tickets)
    for (const c of t.courses)
      for (const d of c.dishes) {
        if (d.id !== dishId) continue;
        const all = [...d.history, ...d.steps];
        const step = all.find((s) => s.id === `${dishId}-a${attempt}-s${index}`);
        if (step) return step;
      }
  throw new Error(`no step ${dishId} a${attempt} s${index}`);
}

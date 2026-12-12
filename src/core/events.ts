import { placeFireOnArrival } from './baseline.js';
import {
  commitPlacements,
  scheduleCourse,
  type DishPlan,
  type Placement,
  type TimelineSet,
} from './schedule.js';
import { StationTimeline } from './timeline.js';
import {
  DomainError,
  type Course,
  type Dish,
  type Kitchen,
  type Policy,
  type Seconds,
  type ServiceDoc,
  type StepRun,
  type Ticket,
} from './types.js';

export interface Context {
  kitchen: Kitchen;
  policy?: Policy;
}

// ---------------------------------------------------------------------------------------------
// Timelines <-> document
// ---------------------------------------------------------------------------------------------

export function loadTimelines(doc: ServiceDoc, kitchen: Kitchen): TimelineSet {
  const set: TimelineSet = new Map();
  for (const [station, capacity] of Object.entries(kitchen.stations)) {
    set.set(station, new StationTimeline(capacity, doc.timelines[station] ?? []));
  }
  return set;
}

export function saveTimelines(doc: ServiceDoc, set: TimelineSet): void {
  for (const [station, tl] of set) doc.timelines[station] = tl.intervals.map((iv) => ({ ...iv }));
}

// ---------------------------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------------------------

export function findTicket(doc: ServiceDoc, ticketId: string): Ticket {
  const ticket = doc.tickets.find((t) => t.id === ticketId);
  if (!ticket) throw new DomainError('unknown_ticket', 404, `no ticket ${ticketId}`);
  return ticket;
}

export function findCourse(doc: ServiceDoc, ticketId: string, n: number): Course {
  const course = findTicket(doc, ticketId).courses.find((c) => c.n === n);
  if (!course) throw new DomainError('unknown_course', 404, `no course ${n} on ${ticketId}`);
  return course;
}

export function findDish(doc: ServiceDoc, dishId: string): { course: Course; dish: Dish } {
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      const dish = course.dishes.find((d) => d.id === dishId);
      if (dish) return { course, dish };
    }
  }
  throw new DomainError('unknown_dish', 404, `no dish ${dishId}`);
}

export function findStep(
  doc: ServiceDoc,
  stepId: string,
): { course: Course; dish: Dish; step: StepRun } {
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      for (const dish of course.dishes) {
        const step = dish.steps.find((s) => s.id === stepId);
        if (step) return { course, dish, step };
      }
    }
  }
  throw new DomainError('unknown_step', 404, `no step ${stepId}`);
}

/** Finish time of a dish's current attempt (end of its last placed step), or null if unplaced. */
export function dishFinish(dish: Dish): Seconds | null {
  const last = dish.steps[dish.steps.length - 1];
  return last && last.end !== null ? last.end : null;
}

// ---------------------------------------------------------------------------------------------
// Building steps and plans
// ---------------------------------------------------------------------------------------------

function buildSteps(kitchen: Kitchen, itemId: string, dishId: string, attempt: number): StepRun[] {
  const item = kitchen.menu[itemId];
  if (!item) throw new DomainError('unknown_item', 422, `unknown menu item ${itemId}`);
  return item.steps.map((spec, index) => ({
    id: `${dishId}-a${attempt}-s${index}`,
    index,
    station: spec.station,
    label: spec.label,
    duration: spec.duration,
    start: null,
    end: null,
    doneAt: null,
    aborted: false,
  }));
}

const planOf = (dish: Dish): DishPlan => ({
  dishId: dish.id,
  steps: dish.steps.map((s) => ({ stepId: s.id, station: s.station, duration: s.duration })),
});

function applyPlacements(dish: Dish, placements: Placement[]): void {
  for (const p of placements) {
    const step = dish.steps.find((s) => s.id === p.stepId) as StepRun;
    step.start = p.start;
    step.end = p.end;
  }
  dish.status = 'fired';
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

export interface NewTicket {
  table: string;
  /** Menu item ids per course, in course order. */
  courses: string[][];
}

export function createTicket(
  doc: ServiceDoc,
  ctx: Context,
  input: NewTicket,
  now: Seconds,
): Ticket {
  if (input.courses.length === 0 || input.courses.some((c) => c.length === 0)) {
    throw new DomainError('empty_ticket', 422, 'a ticket needs at least one dish per course');
  }
  const unknown = input.courses.flat().filter((id) => !ctx.kitchen.menu[id]);
  if (unknown.length > 0) {
    throw new DomainError(
      'unknown_item',
      422,
      `unknown menu item ${[...new Set(unknown)].join(', ')}`,
    );
  }
  const gone = [...new Set(input.courses.flat().filter((id) => doc.eightySixed.includes(id)))];
  if (gone.length > 0) {
    throw new DomainError('item_86', 409, `86'd: ${gone.sort().join(', ')}`);
  }
  doc.counter += 1;
  const id = `t${doc.counter}`;
  const ticket: Ticket = {
    id,
    table: input.table,
    createdAt: now,
    courses: input.courses.map((items, ci) => {
      const n = ci + 1;
      return {
        n,
        status: 'held',
        firedAt: null,
        readyAt: null,
        initialReadyAt: null,
        moves: 0,
        dishes: items.map((itemId, di) => {
          const dishId = `${id}-c${n}-d${di + 1}`;
          return {
            id: dishId,
            itemId,
            name: (ctx.kitchen.menu[itemId] as { name: string }).name,
            status: 'held' as const,
            attempt: 0,
            steps: buildSteps(ctx.kitchen, itemId, dishId, 0),
            history: [],
          };
        }),
      };
    }),
  };
  doc.tickets.push(ticket);
  return ticket;
}

export interface FireResult {
  ticketId: string;
  courseN: number;
  readyAt: Seconds;
  dishIds: string[];
}

/** Fire a course. Committed intervals of every earlier course and ticket are never touched. */
export function fireCourse(
  doc: ServiceDoc,
  ctx: Context,
  ticketId: string,
  n: number,
  now: Seconds,
): FireResult {
  const course = findCourse(doc, ticketId, n);
  if (course.status === 'fired')
    throw new DomainError('already_fired', 409, 'course already fired');
  const dishes = course.dishes.filter((d) => d.status === 'held');
  if (dishes.length === 0) throw new DomainError('empty_course', 409, 'no dishes left to fire');
  const plans = dishes.map(planOf);
  const timelines = loadTimelines(doc, ctx.kitchen);

  let readyAt: Seconds;
  let placements: Map<string, Placement[]>;
  if ((ctx.policy ?? 'scheduled') === 'scheduled') {
    const schedule = scheduleCourse(timelines, plans, { now });
    if (!schedule) throw new DomainError('unschedulable', 422, 'no ready time fits this course');
    readyAt = schedule.readyAt;
    placements = schedule.placements;
    commitPlacements(timelines, placements.values());
  } else {
    placements = placeFireOnArrival(timelines, plans, now);
    readyAt = Math.max(...[...placements.values()].flat().map((p) => p.end));
  }
  for (const dish of dishes) applyPlacements(dish, placements.get(dish.id) as Placement[]);
  course.status = 'fired';
  course.firedAt = now;
  course.readyAt = readyAt;
  course.initialReadyAt = readyAt;
  saveTimelines(doc, timelines);
  return { ticketId, courseN: n, readyAt, dishIds: dishes.map((d) => d.id) };
}

/** A cook marks a step done. Bumping early frees the rest of its slot. */
export function bumpStep(doc: ServiceDoc, ctx: Context, stepId: string, now: Seconds): StepRun {
  const { course, dish, step } = findStep(doc, stepId);
  if (dish.status !== 'fired' || step.start === null || step.end === null) {
    throw new DomainError('step_not_placed', 409, 'step has not been fired');
  }
  if (step.doneAt !== null) throw new DomainError('already_bumped', 409, 'step already bumped');
  if (step.start > now) throw new DomainError('not_due', 409, 'step is not due yet');
  step.doneAt = now;
  if (now < step.end) {
    const timelines = loadTimelines(doc, ctx.kitchen);
    if (step.station !== null) timelines.get(step.station)?.truncate(step.id, now);
    step.end = now;
    saveTimelines(doc, timelines);
  }
  if ((ctx.policy ?? 'scheduled') === 'fire-on-arrival') refreshBaselineReady(course);
  return step;
}

export interface EightySixResult {
  itemId: string;
  rejectedDishIds: string[];
}

/** 86 an item: new tickets with it are refused and dishes not yet fired are rejected. */
export function eightySix(doc: ServiceDoc, ctx: Context, itemId: string): EightySixResult {
  if (!ctx.kitchen.menu[itemId])
    throw new DomainError('unknown_item', 404, `unknown menu item ${itemId}`);
  if (!doc.eightySixed.includes(itemId)) doc.eightySixed.push(itemId);
  const rejectedDishIds: string[] = [];
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      for (const dish of course.dishes) {
        if (dish.itemId === itemId && dish.status === 'held') {
          dish.status = 'rejected';
          rejectedDishIds.push(dish.id);
        }
      }
    }
  }
  return { itemId, rejectedDishIds };
}

export interface RemakeResult {
  dishId: string;
  courseN: number;
  previousReadyAt: Seconds;
  readyAt: Seconds;
  /** False when the remade dish rejoined the original ready time. */
  moved: boolean;
}

/**
 * Remake one dish. What it had already cooked is cut off at `now`. The dish and any dish of the
 * course that has not started yet are re-planned backward from the earliest feasible ready time
 * that is not earlier than the old one: the same time if the remake still fits, else later. Dishes
 * already cooking keep their intervals and wait. Other courses and tickets are never touched.
 */
export function remakeDish(
  doc: ServiceDoc,
  ctx: Context,
  dishId: string,
  now: Seconds,
): RemakeResult {
  const { course, dish } = findDish(doc, dishId);
  if (dish.status !== 'fired' || course.readyAt === null) {
    throw new DomainError('dish_not_fired', 409, 'only a fired dish can be remade');
  }
  const previousReadyAt = course.readyAt;
  const policy = ctx.policy ?? 'scheduled';

  // Dishes that can still move: the remade one and those with nothing started yet.
  const movable = course.dishes.filter(
    (d) =>
      d.id === dish.id ||
      (d.status === 'fired' &&
        policy === 'scheduled' &&
        d.steps.every((s) => (s.start ?? 0) >= now)),
  );

  // Work out the new plans on a scratch copy, so a failure leaves the document unchanged.
  const scratch = loadTimelines(doc, ctx.kitchen);
  for (const d of movable) {
    for (const s of d.steps) {
      if (s.start === null || s.end === null || s.station === null) continue;
      const tl = scratch.get(s.station) as StationTimeline;
      if (d.id === dish.id && s.end <= now) continue; // finished: it keeps its slot in the record
      tl.remove(s.id);
      if (d.id === dish.id && s.start < now) tl.add({ stepId: s.id, start: s.start, end: now });
    }
  }

  const newSteps = buildSteps(ctx.kitchen, dish.itemId, dish.id, dish.attempt + 1);
  const plans: DishPlan[] = movable.map((d) =>
    d.id === dish.id
      ? {
          dishId: d.id,
          steps: newSteps.map((s) => ({ stepId: s.id, station: s.station, duration: s.duration })),
        }
      : planOf(d),
  );

  let readyAt: Seconds;
  let placements: Map<string, Placement[]>;
  if (policy === 'scheduled') {
    const schedule = scheduleCourse(scratch, plans, { now, minReadyAt: previousReadyAt });
    if (!schedule) throw new DomainError('unschedulable', 422, 'no ready time fits the remake');
    readyAt = schedule.readyAt;
    placements = schedule.placements;
    commitPlacements(scratch, placements.values());
  } else {
    placements = placeFireOnArrival(scratch, plans, now);
    readyAt = 0;
  }

  // Commit: archive what the old attempt actually cooked, then install the new attempt.
  for (const s of dish.steps) {
    if (s.start !== null && s.start < now) {
      if (s.end !== null && s.end > now) {
        s.end = now;
        s.aborted = true;
      }
      dish.history.push(s);
    }
  }
  dish.attempt += 1;
  dish.steps = newSteps;
  for (const d of movable) {
    if (d.id !== dish.id) {
      for (const s of d.steps) {
        s.start = null;
        s.end = null;
      }
    }
    applyPlacements(d, placements.get(d.id) as Placement[]);
  }
  saveTimelines(doc, scratch);

  if (policy === 'scheduled') {
    course.readyAt = readyAt;
    if (readyAt > previousReadyAt) course.moves += 1;
  } else {
    refreshBaselineReady(course);
  }
  const newReady = course.readyAt as Seconds;
  return {
    dishId: dish.id,
    courseN: course.n,
    previousReadyAt,
    readyAt: newReady,
    moved: newReady > previousReadyAt,
  };
}

/** Fire-on-arrival has no shared time; the course is ready when its slowest dish is. */
function refreshBaselineReady(course: Course): void {
  const finishes = course.dishes
    .filter((d) => d.status === 'fired')
    .map(dishFinish)
    .filter((t): t is Seconds => t !== null);
  if (finishes.length > 0) course.readyAt = Math.max(...finishes);
}

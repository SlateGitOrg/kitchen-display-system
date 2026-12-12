import { dishFinish } from './events.js';
import { cmpStr, type Kitchen, type Seconds, type ServiceDoc } from './types.js';

export interface QueueStep {
  stepId: string;
  ticketId: string;
  table: string;
  courseN: number;
  dishId: string;
  dish: string;
  label: string;
  start: Seconds;
  end: Seconds;
  /** Seconds until the step should start; 0 or less means start now. */
  startsIn: Seconds;
}

export interface StationQueue {
  station: string;
  capacity: number;
  now: Seconds;
  startNow: QueueStep[];
  next: QueueStep[];
}

export interface PassDish {
  id: string;
  name: string;
  stepsDone: number;
  stepsTotal: number;
  finishAt: Seconds | null;
}

export interface PassCourse {
  ticketId: string;
  table: string;
  n: number;
  readyAt: Seconds;
  initialReadyAt: Seconds;
  /** Seconds the ready time has slipped since the course was fired. */
  delayedBy: Seconds;
  readyIn: Seconds;
  complete: boolean;
  dishes: PassDish[];
}

/** A course that was taken but not fired yet: the expediter fires it from the pass. */
export interface HeldCourse {
  ticketId: string;
  table: string;
  n: number;
  dishes: { id: string; name: string }[];
}

export interface PassView {
  now: Seconds;
  courses: PassCourse[];
  /** Courses still held, in ticket order; 86'd (rejected) dishes are left out. */
  held: HeldCourse[];
}

export const NEXT_LIMIT = 12;

/** Steps a station should start now (due, not bumped) and the next ones with countdowns. */
export function stationQueue(
  doc: ServiceDoc,
  kitchen: Kitchen,
  station: string,
  now: Seconds,
): StationQueue {
  const capacity = kitchen.stations[station];
  if (capacity === undefined) throw new Error(`unknown station ${station}`);
  const steps: QueueStep[] = [];
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      for (const dish of course.dishes) {
        if (dish.status !== 'fired') continue;
        for (const s of dish.steps) {
          if (s.station !== station || s.start === null || s.end === null || s.doneAt !== null)
            continue;
          steps.push({
            stepId: s.id,
            ticketId: ticket.id,
            table: ticket.table,
            courseN: course.n,
            dishId: dish.id,
            dish: dish.name,
            label: s.label,
            start: s.start,
            end: s.end,
            startsIn: s.start - now,
          });
        }
      }
    }
  }
  steps.sort((a, b) => a.start - b.start || cmpStr(a.stepId, b.stepId));
  return {
    station,
    capacity,
    now,
    startNow: steps.filter((s) => s.start <= now),
    next: steps.filter((s) => s.start > now).slice(0, NEXT_LIMIT),
  };
}

/** Fired courses ordered by ready time with per-dish progress. */
export function passView(doc: ServiceDoc, now: Seconds): PassView {
  const courses: PassCourse[] = [];
  const held: HeldCourse[] = [];
  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      if (course.status === 'held') {
        const waiting = course.dishes.filter((d) => d.status === 'held');
        if (waiting.length > 0) {
          held.push({
            ticketId: ticket.id,
            table: ticket.table,
            n: course.n,
            dishes: waiting.map((d) => ({ id: d.id, name: d.name })),
          });
        }
        continue;
      }
      if (course.status !== 'fired' || course.readyAt === null || course.initialReadyAt === null)
        continue;
      const dishes = course.dishes
        .filter((d) => d.status === 'fired')
        .map((d) => ({
          id: d.id,
          name: d.name,
          stepsDone: d.steps.filter((s) => s.doneAt !== null).length,
          stepsTotal: d.steps.length,
          finishAt: dishFinish(d),
        }));
      courses.push({
        ticketId: ticket.id,
        table: ticket.table,
        n: course.n,
        readyAt: course.readyAt,
        initialReadyAt: course.initialReadyAt,
        delayedBy: course.readyAt - course.initialReadyAt,
        readyIn: course.readyAt - now,
        complete: dishes.every((d) => d.stepsDone === d.stepsTotal),
        dishes,
      });
    }
  }
  courses.sort((a, b) => a.readyAt - b.readyAt || cmpStr(a.ticketId, b.ticketId) || a.n - b.n);
  return { now, courses, held };
}

import { dishFinish } from './events.js';
import { peakConcurrency } from './timeline.js';
import type { Kitchen, Policy, ServiceDoc, StepRun } from './types.js';

export interface VerifyOptions {
  policy?: Policy;
}

interface Placed {
  ticketId: string;
  courseN: number;
  firedAt: number | null;
  dishId: string;
  step: StepRun;
}

/**
 * Independent audit of a service document. It re-derives every station's load from the steps
 * themselves (not from the stored timelines) and returns the problems it finds; an empty list
 * means the schedule is sound:
 *  - no station ever runs more steps than its capacity (sweep line over all steps, remakes included)
 *  - steps of a dish keep their order and their durations
 *  - nothing starts before its course was fired
 *  - in a scheduled course that never moved, every dish finishes exactly at the shared ready time
 *    (unless more dishes end on a station than it has slots)
 *  - the stored station timelines hold exactly the placed steps
 */
export function verifyService(
  doc: ServiceDoc,
  kitchen: Kitchen,
  options: VerifyOptions = {},
): string[] {
  const problems: string[] = [];
  const policy = options.policy ?? 'scheduled';
  const placed: Placed[] = [];

  for (const ticket of doc.tickets) {
    for (const course of ticket.courses) {
      // Dishes that end on a station with fewer slots than dishes cannot all finish together;
      // only the dishes on such a station are excused, the others must still end at T.
      const endings = new Map<string, number>();
      for (const d of course.dishes) {
        const station = d.status === 'fired' ? d.steps[d.steps.length - 1]?.station : null;
        if (station) endings.set(station, (endings.get(station) ?? 0) + 1);
      }
      for (const dish of course.dishes) {
        if (dish.status !== 'fired') continue;
        const endStation = dish.steps[dish.steps.length - 1]?.station ?? null;
        const alignable =
          endStation === null ||
          (endings.get(endStation) ?? 0) <= (kitchen.stations[endStation] ?? 0);
        const all = [...dish.history, ...dish.steps];
        for (const step of all) {
          if (step.start === null || step.end === null) {
            problems.push(`${step.id}: fired dish has an unplaced step`);
            continue;
          }
          placed.push({
            ticketId: ticket.id,
            courseN: course.n,
            firedAt: course.firedAt,
            dishId: dish.id,
            step,
          });
          if (course.firedAt !== null && step.start < course.firedAt) {
            problems.push(
              `${step.id}: starts at ${step.start}, before the course fired at ${course.firedAt}`,
            );
          }
          const length = step.end - step.start;
          const cut = step.aborted || step.doneAt !== null;
          if (cut ? length < 0 || length > step.duration : length !== step.duration) {
            problems.push(`${step.id}: runs ${length} s but the step takes ${step.duration} s`);
          }
        }
        for (let i = 1; i < dish.steps.length; i++) {
          const prev = dish.steps[i - 1] as StepRun;
          const next = dish.steps[i] as StepRun;
          if (prev.end !== null && next.start !== null && next.start < prev.end) {
            problems.push(`${next.id}: starts before ${prev.id} ends`);
          }
        }
        const finish = dishFinish(dish);
        if (course.readyAt !== null && finish !== null) {
          if (finish > course.readyAt) problems.push(`${dish.id}: finishes after the ready time`);
          const lastBumped = dish.steps[dish.steps.length - 1]?.doneAt !== null;
          if (
            policy === 'scheduled' &&
            course.moves === 0 &&
            !lastBumped &&
            alignable &&
            finish !== course.readyAt
          ) {
            problems.push(
              `${dish.id}: finishes at ${finish}, not at the shared ready time ${course.readyAt}`,
            );
          }
        }
      }
    }
  }

  for (const [station, capacity] of Object.entries(kitchen.stations)) {
    const onStation = placed
      .filter((p) => p.step.station === station)
      .map((p) => ({ id: p.step.id, start: p.step.start as number, end: p.step.end as number }));
    const peak = peakConcurrency(onStation);
    if (peak > capacity)
      problems.push(`${station}: ${peak} concurrent steps exceed capacity ${capacity}`);

    const fromSteps = onStation
      .filter((s) => s.end > s.start)
      .map((s) => `${s.id}@${s.start}-${s.end}`)
      .sort();
    const stored = (doc.timelines[station] ?? [])
      .map((iv) => `${iv.stepId}@${iv.start}-${iv.end}`)
      .sort();
    if (fromSteps.join(',') !== stored.join(',')) {
      problems.push(`${station}: stored timeline differs from placed steps`);
    }
  }
  return problems;
}

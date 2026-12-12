/** Seconds since service start. Every duration and start in the kitchen is a multiple of GRID. */
export type Seconds = number;
export type StationId = string;

/** Scheduling grid for the shared ready time and every kitchen timing. */
export const GRID = 15;

export type Policy = 'scheduled' | 'fire-on-arrival';

export interface StepSpec {
  /** null marks a passive step (resting, proving) that holds no station. */
  station: StationId | null;
  duration: Seconds;
  label: string;
}

export interface MenuItem {
  id: string;
  name: string;
  /** Typical position on the menu: 1 starter, 2 main, 3 dessert. Used by the seeded generator. */
  course: 1 | 2 | 3;
  steps: StepSpec[];
}

export interface Kitchen {
  /** Parallel capacity per station. */
  stations: Record<StationId, number>;
  menu: Record<string, MenuItem>;
}

/** A committed half-open interval [start, end) on one station. */
export interface Interval {
  stepId: string;
  start: Seconds;
  end: Seconds;
}

export interface StepRun {
  id: string;
  index: number;
  station: StationId | null;
  label: string;
  duration: Seconds;
  start: Seconds | null;
  end: Seconds | null;
  /** Set when a cook bumps the step. */
  doneAt: Seconds | null;
  /** True when a remake cut the step short. */
  aborted: boolean;
}

export type DishStatus = 'held' | 'fired' | 'rejected';

export interface Dish {
  id: string;
  itemId: string;
  name: string;
  status: DishStatus;
  /** 0 for the first cook, +1 per remake. */
  attempt: number;
  steps: StepRun[];
  /** Steps of earlier attempts that had started when the dish was remade. */
  history: StepRun[];
}

export interface Course {
  n: number;
  status: 'held' | 'fired';
  firedAt: Seconds | null;
  /** Shared ready time: every dish of the course meets here. */
  readyAt: Seconds | null;
  initialReadyAt: Seconds | null;
  /** How many times a remake pushed readyAt later. */
  moves: number;
  dishes: Dish[];
}

export interface Ticket {
  id: string;
  table: string;
  createdAt: Seconds;
  courses: Course[];
}

/** One document per service night: tickets and the committed station timelines together. */
export interface ServiceDoc {
  id: string;
  version: number;
  counter: number;
  eightySixed: string[];
  tickets: Ticket[];
  timelines: Record<StationId, Interval[]>;
}

export type Clock = () => Seconds;

export function newServiceDoc(id: string, kitchen: Kitchen): ServiceDoc {
  const timelines: Record<StationId, Interval[]> = {};
  for (const station of Object.keys(kitchen.stations).sort()) timelines[station] = [];
  return { id, version: 0, counter: 0, eightySixed: [], tickets: [], timelines };
}

export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}

export const ceilToGrid = (t: Seconds): Seconds => Math.ceil(t / GRID) * GRID;

/** Locale-free string comparison for total, stable orderings. */
export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

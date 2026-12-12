import { cmpStr, type Interval, type Seconds } from './types.js';

/**
 * Peak number of intervals open at once inside the window [from, to), found with a sweep line.
 * Intervals are half-open, so one that ends where another starts does not overlap it.
 */
export function peakConcurrency(
  intervals: readonly { start: Seconds; end: Seconds }[],
  from: Seconds = -Infinity,
  to: Seconds = Infinity,
): number {
  const events: [Seconds, number][] = [];
  for (const iv of intervals) {
    const start = Math.max(iv.start, from);
    const end = Math.min(iv.end, to);
    if (end <= start) continue;
    events.push([start, 1], [end, -1]);
  }
  // At equal times closings sort before openings.
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let open = 0;
  let peak = 0;
  for (const [, delta] of events) {
    open += delta;
    if (open > peak) peak = open;
  }
  return peak;
}

/** Committed intervals on one station, which can run `capacity` steps in parallel. */
export class StationTimeline {
  private list: Interval[] = [];

  constructor(
    readonly capacity: number,
    intervals: readonly Interval[] = [],
  ) {
    for (const iv of intervals) this.add(iv);
  }

  get intervals(): readonly Interval[] {
    return this.list;
  }

  add(iv: Interval): void {
    if (iv.end <= iv.start) throw new Error(`empty interval for ${iv.stepId}`);
    let lo = 0;
    let hi = this.list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const m = this.list[mid] as Interval;
      if (m.start < iv.start || (m.start === iv.start && cmpStr(m.stepId, iv.stepId) < 0)) {
        lo = mid + 1;
      } else hi = mid;
    }
    this.list.splice(lo, 0, { ...iv });
  }

  remove(stepId: string): boolean {
    const at = this.list.findIndex((iv) => iv.stepId === stepId);
    if (at < 0) return false;
    this.list.splice(at, 1);
    return true;
  }

  /** Shorten a committed interval (a bumped or aborted step). Removes it if nothing is left. */
  truncate(stepId: string, end: Seconds): void {
    const at = this.list.findIndex((iv) => iv.stepId === stepId);
    if (at < 0) return;
    const iv = this.list[at] as Interval;
    if (end <= iv.start) this.list.splice(at, 1);
    else if (end < iv.end) this.list[at] = { ...iv, end };
  }

  /** Free parallel slots at the instant t. */
  freeSlotsAt(t: Seconds): number {
    let busy = 0;
    for (const iv of this.list) {
      if (iv.start > t) break;
      if (iv.end > t) busy++;
    }
    return this.capacity - busy;
  }

  /** Does one more step fit in [start, end) without any instant exceeding capacity? */
  fits(start: Seconds, end: Seconds): boolean {
    if (end <= start) return true;
    const overlapping: Interval[] = [];
    for (const iv of this.list) {
      if (iv.start >= end) break;
      if (iv.end > start) overlapping.push(iv);
    }
    return peakConcurrency(overlapping, start, end) < this.capacity;
  }

  /**
   * Latest start s with s + duration <= end and s >= notBefore such that the step fits, or null.
   * Moving the window later only becomes infeasible when its right edge meets an interval start,
   * so those starts (and `end` itself) are the only candidates.
   */
  fitsLatest(end: Seconds, duration: Seconds, notBefore: Seconds = -Infinity): Seconds | null {
    const latest = end - duration;
    const candidates = new Set<Seconds>([latest]);
    for (const iv of this.list) {
      const s = iv.start - duration;
      if (s < latest) candidates.add(s);
    }
    const ordered = [...candidates].sort((a, b) => b - a);
    for (const s of ordered) {
      if (s < notBefore) break;
      if (this.fits(s, s + duration)) return s;
    }
    return null;
  }

  /** Earliest start s >= notBefore at which the step fits. The timeline is finite, so one exists. */
  earliestFit(notBefore: Seconds, duration: Seconds): Seconds {
    const candidates = new Set<Seconds>([notBefore]);
    for (const iv of this.list) if (iv.end > notBefore) candidates.add(iv.end);
    const ordered = [...candidates].sort((a, b) => a - b);
    for (const s of ordered) if (this.fits(s, s + duration)) return s;
    throw new Error('unreachable: a step always fits after the last interval');
  }

  peak(): number {
    return peakConcurrency(this.list);
  }
}

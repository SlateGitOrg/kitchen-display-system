import { describe, expect, it } from 'vitest';
import { peakConcurrency, StationTimeline } from '../src/core/timeline.js';

const iv = (stepId: string, start: number, end: number) => ({ stepId, start, end });

describe('peakConcurrency', () => {
  it('counts overlapping intervals and treats touching ones as separate', () => {
    expect(peakConcurrency([iv('a', 0, 60), iv('b', 60, 120)])).toBe(1);
    expect(peakConcurrency([iv('a', 0, 61), iv('b', 60, 120), iv('c', 30, 90)])).toBe(3);
  });

  it('clips to a window', () => {
    const list = [iv('a', 0, 100), iv('b', 50, 150)];
    expect(peakConcurrency(list, 0, 50)).toBe(1);
    expect(peakConcurrency(list, 40, 60)).toBe(2);
    expect(peakConcurrency(list, 120, 200)).toBe(1);
  });
});

describe('StationTimeline', () => {
  it('reports free slots at an instant using half-open intervals', () => {
    const tl = new StationTimeline(2, [iv('a', 0, 60), iv('b', 30, 90)]);
    expect(tl.freeSlotsAt(0)).toBe(1);
    expect(tl.freeSlotsAt(30)).toBe(0);
    expect(tl.freeSlotsAt(60)).toBe(1);
    expect(tl.freeSlotsAt(90)).toBe(2);
  });

  it('fits a step only where capacity is free for the whole window', () => {
    const tl = new StationTimeline(1, [iv('a', 100, 200)]);
    expect(tl.fits(0, 100)).toBe(true);
    expect(tl.fits(50, 101)).toBe(false);
    expect(tl.fits(200, 300)).toBe(true);
  });

  it('finds the latest start that fits before an end', () => {
    const tl = new StationTimeline(1, [iv('a', 300, 600), iv('b', 700, 800)]);
    // [660, 900) hits b and every later window ends past 900, so it falls back before a.
    expect(tl.fitsLatest(900, 240)).toBe(60);
    expect(tl.fitsLatest(700, 100)).toBe(600);
    expect(tl.fitsLatest(700, 250)).toBe(50);
    expect(tl.fitsLatest(700, 250, 100)).toBeNull();
    expect(tl.fitsLatest(1000, 200)).toBe(800);
  });

  it('respects notBefore', () => {
    const tl = new StationTimeline(1, [iv('a', 300, 600)]);
    expect(tl.fitsLatest(300, 200)).toBe(100);
    expect(tl.fitsLatest(300, 200, 150)).toBeNull();
    expect(tl.fitsLatest(300, 200, 100)).toBe(100);
  });

  it('finds the earliest start from a time', () => {
    const tl = new StationTimeline(1, [iv('a', 0, 240), iv('b', 300, 400)]);
    expect(tl.earliestFit(60, 240)).toBe(400);
    expect(tl.earliestFit(60, 60)).toBe(240);
    expect(tl.earliestFit(500, 60)).toBe(500);
  });

  it('keeps intervals sorted and supports remove and truncate', () => {
    const tl = new StationTimeline(2);
    tl.add(iv('c', 50, 80));
    tl.add(iv('a', 0, 30));
    tl.add(iv('b', 0, 20));
    expect(tl.intervals.map((i) => i.stepId)).toEqual(['a', 'b', 'c']);
    tl.truncate('a', 10);
    expect(tl.intervals.find((i) => i.stepId === 'a')?.end).toBe(10);
    tl.truncate('b', 0);
    expect(tl.remove('c')).toBe(true);
    expect(tl.remove('missing')).toBe(false);
    expect(tl.intervals.map((i) => i.stepId)).toEqual(['a']);
    expect(tl.peak()).toBe(1);
  });

  it('rejects an empty interval', () => {
    expect(() => new StationTimeline(1).add(iv('x', 10, 10))).toThrow();
  });
});

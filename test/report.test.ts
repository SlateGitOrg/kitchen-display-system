import { describe, expect, it } from 'vitest';
import { createTicket, fireCourse } from '../src/core/events.js';
import { DEFAULT_KITCHEN } from '../src/core/menu.js';
import { comparisonTable, courseTimeline, findCourse, formatClock } from '../src/core/report.js';
import { rig } from './fixtures.js';

describe('report', () => {
  it('formats service seconds as wall clock from 18:00', () => {
    expect(formatClock(0)).toBe('18:00:00');
    expect(formatClock(5400)).toBe('19:30:00');
    expect(formatClock(3 * 3600 + 75)).toBe('21:01:15');
  });

  it('prints one aligned row per policy', () => {
    const m = {
      dishes: 1,
      courses: 1,
      meanHold: 12.34,
      p95Hold: 100,
      meanSpread: 5.55,
      coursesSpreadOver120: 3,
      meanTimeToReady: 1,
      peakGrillUtilisation: 0.5,
    };
    const lines = comparisonTable([
      { policy: 'scheduled', metrics: m },
      { policy: 'fire-on-arrival', metrics: m },
    ]).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[2]).toMatch(/^scheduled\s+12\.3\s+100\s+5\.[56]\s+3\s+50\.0%$/);
    expect(new Set(lines.map((l) => l.length)).size).toBe(1);
  });

  it('writes the station intervals and the shared ready time of a course', () => {
    const r = rig(DEFAULT_KITCHEN);
    const t = createTicket(r.doc, r.ctx, { table: 'T9', courses: [['ribeye', 'sirloin']] }, 0);
    fireCourse(r.doc, r.ctx, t.id, 1, 0);
    const found = findCourse(r.doc, 2)!;
    const text = courseTimeline(found.ticket, found.course);
    expect(text).toContain('Table T9, course 1: 2 dishes, fired 18:00:00');
    expect(text).toContain('grill  18:00:00 - 18:12:00  (12:00)');
    expect(text).toContain('rest   18:12:00 - 18:17:00  (5:00)  passive');
    expect(text).toContain('Shared ready time 18:18:00');
    expect(findCourse(r.doc, 4)).toBeNull();
  });
});

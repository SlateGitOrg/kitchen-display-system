import { DEFAULT_KITCHEN } from '../src/core/menu.js';
import { comparisonTable, courseTimeline, findCourse } from '../src/core/report.js';
import { computeMetrics, generateService, runService } from '../src/core/simulate.js';

const SEED = 37;
const plan = generateService(DEFAULT_KITCHEN, SEED);
const scheduled = runService(plan, DEFAULT_KITCHEN, 'scheduled');
const baseline = runService(plan, DEFAULT_KITCHEN, 'fire-on-arrival');
const sm = computeMetrics(scheduled.doc, DEFAULT_KITCHEN);
const bm = computeMetrics(baseline.doc, DEFAULT_KITCHEN);

const planned = plan.tickets.flatMap((t) => t.courses.flatMap((c) => c.items)).length;
console.log(
  `Seeded Saturday service (seed ${SEED}): ${plan.tickets.length} tables, ${planned} dishes planned, ` +
    `${scheduled.rejectedTables.length} tables refused after the 20:00 86, ` +
    `${scheduled.remakesApplied} remakes, ${sm.dishes} dishes cooked in ${sm.courses} courses.`,
);
console.log('');
console.log(
  comparisonTable([
    { policy: 'scheduled', metrics: sm },
    { policy: 'fire-on-arrival', metrics: bm },
  ]),
);
console.log('');
console.log(
  `Mean time from fire to ready: scheduled ${sm.meanTimeToReady.toFixed(0)} s, ` +
    `fire-on-arrival ${bm.meanTimeToReady.toFixed(0)} s.`,
);
console.log('');
const showcase = findCourse(scheduled.doc, 4);
if (showcase) console.log(courseTimeline(showcase.ticket, showcase.course));

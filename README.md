# kitchen-display-system

[![CI](https://github.com/SlateGitOrg/kitchen-display-system/actions/workflows/ci.yml/badge.svg)](https://github.com/SlateGitOrg/kitchen-display-system/actions/workflows/ci.yml)

![kitchen-display-system](assets/hero.png)

A kitchen display system (MongoDB, Express 5, React 19, TypeScript) that does not show every dish the moment a ticket is sent. When a course is fired it picks the earliest ready time `T` the whole course can share, places each dish's steps backward from `T` on per-station capacity timelines, and tells each station when to start. Fries start late enough to come out with the steak. The scheduler is a framework-independent core in `src/core/`; the server stores one document per service night and the React screens read its queues.

## The problem

In a 120-cover restaurant the kitchen display shows each ticket to every station as soon as it is sent. Fries and salads start immediately, the steak on the same ticket takes ten minutes, and the fast plates wait under the heat lamp until the slow one is ready. At the Saturday peak the grill is overbooked and the expediter cannot see when a table's course will really be ready. The demo below runs the same seeded service under both policies.

## How it works

```mermaid
flowchart TD
    fire["Course fired<br/>at time now"] --> lb["Lower bound for T<br/>now + longest dish chain"]
    lb --> cand["Next candidate T<br/>on the 15 s grid"]
    cand --> back["Place each dish backward from T<br/>on station capacity timelines<br/>(every dish order up to 6 dishes)"]
    back --> fits{"All dishes fit<br/>and none starts before now?"}
    fits -- no --> cand
    fits -- yes --> cas["Commit by compare-and-set<br/>on the service document version"]
    cas --> doc[("Service document<br/>timelines and tickets")]
    doc --> station["Station screens<br/>start now and next, with countdowns"]
    doc --> pass["Pass screen<br/>courses by ready time"]
    station -- bump --> doc
    pass -- remake or 86 --> events["Events<br/>bump, remake, 86"]
    events --> doc
    events -- course T moves --> pass
```

- `src/core/menu.ts` defines menu items as step chains (a station and a duration, or no station for a passive step such as resting) and the stations with their parallel capacity (grill 6, fryer 4, saute 4, cold 2, pastry 1, pass 2).
- `src/core/timeline.ts` keeps each station's committed intervals and answers `freeSlotsAt`, `fitsLatest(end, duration)` and a sweep-line capacity check.
- `src/core/schedule.ts` searches `T` upward from `now + longest chain` in 15 s steps. For a candidate it places every step as late as capacity allows, never before `now`. It tries every dish order for courses of up to six dishes and longest-first above that. The first feasible `T` is committed and earlier tickets never move.
- `src/core/events.ts` handles course fire, step bump, 86 of an item (unfired dishes are rejected), and remake of one dish (it rejoins `T` if the gap allows, otherwise the course `T` moves and the pass view shows the delay).
- `src/core/baseline.ts` is fire-on-arrival for comparison. `src/core/verify.ts` is an independent sweep-line audit used by the tests. `src/core/simulate.ts` is the seeded service and its metrics.
- `src/server/` is Express 5 with a `ServiceRepo` that has memory and MongoDB implementations. `src/client/` holds `StationScreen`, `PassScreen`, `TicketEntry` and `EightySix`. The pass screen lists held courses with a Fire course button and a Remake button on every dish, and offers an 86 control; the station screen only enables Bump for steps that are due.

All times are integer seconds from service start on an injected clock. The core has no wall clock, no timezone and no I/O.

## Quick start

Node 20 or newer.

```bash
npm ci
npm run demo      # seeded service under both policies
npm test          # unit, server and component tests
npm run build     # vite build, then tsc for the server
```

Run the app with the in-memory store:

```bash
npm run build
npm start         # http://localhost:3000
```

Set `MONGO_URL` (and optionally `MONGO_DB`) to store the service document in MongoDB instead. For development, `npm run dev:server` in one terminal and `npm run dev` in another (Vite proxies `/api` to port 3000). The Mongo contract tests run only when `MONGO_URL` is set:

```bash
MONGO_URL=mongodb://localhost:27017 npm test
```

API:

| Method and path                         | Purpose                                                            |
| --------------------------------------- | ------------------------------------------------------------------ |
| `POST /api/tickets`                     | create a held ticket `{table, courses: [[itemId, ...], ...]}`      |
| `POST /api/tickets/:id/courses/:n/fire` | schedule a course and return its shared ready time                 |
| `POST /api/steps/:id/bump`              | mark a due step done                                               |
| `POST /api/items/:id/86`                | 86 an item; new tickets containing it get `409 item_86`            |
| `POST /api/dishes/:id/remake`           | remake one dish                                                    |
| `GET /api/stations/:id/queue`           | steps to start now and next, with countdowns                       |
| `GET /api/pass`                         | courses with ready times and progress, plus held (unfired) courses |

## Example output

Output of `npm run demo`. The data is synthetic: a seeded generator (mulberry32, seed 37) produces a four-hour service with 60 tables, 2 to 6 covers, 2 to 3 courses, a peak between 19:30 and 20:30, 5% remakes and one item 86'd at 20:00.

```text
Seeded Saturday service (seed 37): 60 tables, 254 dishes planned, 6 tables refused after the 20:00 86, 9 remakes, 225 dishes cooked in 137 courses.

policy           mean hold s  p95 hold s  mean spread s  spread > 120 s  peak grill util
---------------  -----------  ----------  -------------  --------------  ---------------
scheduled               18.7           0           24.5               6            83.1%
fire-on-arrival        168.2         660          221.5              39            99.7%

Mean time from fire to ready: scheduled 989 s, fire-on-arrival 932 s.

Table T11, course 1: 4 dishes, fired 19:35:30
  Tomato soup    saute  19:39:30 - 19:43:30  (4:00)
  Beef tartare   cold   19:38:30 - 19:43:30  (5:00)
  Caesar salad   cold   19:40:30 - 19:43:30  (3:00)
  Buffalo wings  fryer  19:35:30 - 19:43:30  (8:00)
  Shared ready time 19:43:30: every dish finishes there
```

Hold time is the ready time minus the moment a dish finished; spread is the gap between the first and last dish of a course to finish. The scheduled policy gives the table its plates together but waits slightly longer to start some dishes, so mean time from fire to ready is higher (989 s against 932 s).

## Design decisions

- **Backward placement on a 15 s grid.** Placing steps as late as capacity allows keeps stations free for other tickets and removes hold time when capacity allows; where it does not, a dish still waits (the demo's scheduled policy averages 18.7 s of hold). The grid keeps the search finite and the output readable; the cost is up to 14 s of rounding on a ready time.
- **Exhaustive dish order up to six dishes.** A greedy order can fail on a candidate `T` that another order fits. Trying every order (at most 720) is cheap at kitchen sizes; above six dishes it falls back to longest-first.
- **Known limitation: the ready time is not always the earliest.** Each dish is placed as late as it fits, one dish after another, so an early dish can crowd out one placed after it even though a joint placement exists. Against an exhaustive search on 600 seeded multi-step instances the scheduler never returns an invalid or too-early `T`, and returned a later one on 9 of them (1.5%); single-step courses match exactly.
- **Committed tickets never move.** A later ticket works around what is already committed, so a cook is never told to change something they have started or been told. The price is that a late ticket can wait behind an earlier one; the course-level comparison shows how large that is.
- **One document per night, compare-and-set on `version`.** A night is about 250 dishes, which fits one document, and every change is a single atomic replace. Concurrent writers retry (up to 8 times, then 503). The cost is that one hot document serialises writes, which is fine for one kitchen.
- **A remake does not disturb other tickets.** If the gap before the next committed step is too short, the remake is placed after it and the course `T` moves instead. The pass is told, rather than pushing another table's plates.
- **Core free of frameworks.** ESLint `no-restricted-imports` stops `src/core/` importing React, Express, MongoDB or Node built-ins, so the scheduler can be tested with plain numbers.

## Testing

`npm test` runs 101 tests (plus 1 skipped Mongo contract suite marker when `MONGO_URL` is not set):

- fixtures with hand-computed values: steak and fries gives `T = 600` then `T = 900`; fire-on-arrival holds 360 s and 420 s; a ribeye with a passive rest gives `T = 1080`
- an independent sweep-line audit of every schedule: no station above capacity, steps in order with their durations, no step before its course fired
- 1,000 seeded single-step instances compared with a brute-force search on a 30 s grid, and 600 multi-step instances (2-3 dishes, passive steps) compared with an exhaustive search over every start slot, which asserts the scheduler is never earlier than optimal and pins the 9 later-than-optimal cases above
- oversubscribed courses (two desserts on a one-slot station): only the dishes on that station may finish early; dishes on stations with free capacity still end exactly at `T` (500 seeded instances, plus a case where `T` moves rather than let a free-station dish wait)
- earlier tickets deep-equal before and after a later fire
- remake at t = 500 moves A to `T = 1140` and leaves B untouched; 86 rejects with `409 item_86`
- seed-37 service pinned for both policies
- supertest against the Express app, the repository contract on memory, on the Mongo adapter over a fake collection that interleaves calls (and on a real Mongo with `MONGO_URL`), and React Testing Library with fake timers for the station countdowns, the `b` shortcut (ignored for steps not due), and the Fire, Remake and 86 controls

## Project layout

```text
src/core/      scheduler, timelines, events, baseline, simulation, audit
src/server/    Express app, ServiceRepo (memory, MongoDB), entry point
src/client/    StationScreen, PassScreen, TicketEntry, EightySix
scripts/       demo.ts
test/          vitest suites and fixtures
```

## License

MIT

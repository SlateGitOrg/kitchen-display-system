import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { MINI_KITCHEN } from './fixtures.js';
import { createApp } from '../src/server/app.js';
import { MemoryServiceRepo, type ServiceRepo } from '../src/server/repo/index.js';
import type { PassView, StationQueue } from '../src/core/views.js';
import type { ServiceDoc } from '../src/core/types.js';

let now = 0;
let repo: ServiceRepo;
const app = () => createApp({ repo, clock: () => now, kitchen: MINI_KITCHEN });

beforeEach(() => {
  now = 0;
  repo = new MemoryServiceRepo();
});

async function fireAB() {
  const api = app();
  now = 0;
  const a = await request(api)
    .post('/api/tickets')
    .send({ table: 'A', courses: [['steak', 'fries']] });
  await request(api).post(`/api/tickets/${a.body.id}/courses/1/fire`);
  now = 60;
  const b = await request(api)
    .post('/api/tickets')
    .send({ table: 'B', courses: [['burger', 'fries']] });
  await request(api).post(`/api/tickets/${b.body.id}/courses/1/fire`);
  return { api, a: a.body.id as string, b: b.body.id as string };
}

describe('tickets and firing', () => {
  it('creates a held ticket with ids and no times', async () => {
    const res = await request(app())
      .post('/api/tickets')
      .send({ table: 'A', courses: [['steak']] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: 't1', table: 'A' });
    expect(res.body.courses[0]).toMatchObject({ status: 'held', readyAt: null });
  });

  it('fires a course and returns its shared ready time', async () => {
    const api = app();
    const t = await request(api)
      .post('/api/tickets')
      .send({ table: 'A', courses: [['steak', 'fries']] });
    const res = await request(api).post(`/api/tickets/${t.body.id}/courses/1/fire`);
    expect(res.status).toBe(200);
    expect(res.body.readyAt).toBe(600);
  });

  it('rejects malformed bodies with 400 and unknown items with 422', async () => {
    const api = app();
    expect((await request(api).post('/api/tickets').send({ table: '', courses: [] })).status).toBe(
      400,
    );
    const bad = await request(api)
      .post('/api/tickets')
      .send({ table: 'A', courses: [['nope']] });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe('unknown_item');
    const json = await request(api)
      .post('/api/tickets')
      .set('content-type', 'application/json')
      .send('{oops');
    expect(json.status).toBe(400);
    expect(json.body.error).toBe('invalid_json');
  });

  it('answers 404 for a ticket that does not exist', async () => {
    const res = await request(app()).post('/api/tickets/t9/courses/1/fire');
    expect(res.status).toBe(404);
  });
});

describe('queues and pass', () => {
  it("lists B's fries as the next fryer step with a countdown", async () => {
    const { api } = await fireAB();
    now = 100;
    const res = await request(api).get('/api/stations/fryer/queue');
    const queue = res.body as StationQueue;
    expect(queue.startNow).toEqual([]);
    const fries = queue.next.find((s) => s.table === 'B');
    expect(fries).toMatchObject({ start: 660, startsIn: 560 });
  });

  it('moves a step to start-now once its time has come', async () => {
    const { api } = await fireAB();
    now = 660;
    const queue = (await request(api).get('/api/stations/fryer/queue')).body as StationQueue;
    expect(queue.startNow.map((s) => s.table)).toEqual(['A', 'B']);
  });

  it('refuses an unknown station', async () => {
    const res = await request(app()).get('/api/stations/oven/queue');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('unknown_station');
  });

  it('shows courses ordered by ready time', async () => {
    const { api } = await fireAB();
    const pass = (await request(api).get('/api/pass')).body as PassView;
    expect(pass.courses.map((c) => [c.table, c.readyAt])).toEqual([
      ['A', 600],
      ['B', 900],
    ]);
  });
});

describe('bump, remake and 86', () => {
  it('bumps a due step and rejects one that is not due', async () => {
    const { api, a } = await fireAB();
    const step = `${a}-c1-d2-a0-s0`;
    now = 100;
    expect((await request(api).post(`/api/steps/${step}/bump`)).body.error).toBe('not_due');
    now = 500;
    expect((await request(api).post(`/api/steps/${step}/bump`)).status).toBe(200);
    expect((await request(api).post(`/api/steps/${step}/bump`)).body.error).toBe('already_bumped');
  });

  it("remakes A's fries at t = 500 and the pass reports the new ready time", async () => {
    const { api, a } = await fireAB();
    now = 500;
    const res = await request(api).post(`/api/dishes/${a}-c1-d2/remake`);
    expect(res.status).toBe(200);
    const pass = (await request(api).get('/api/pass')).body as PassView;
    const course = pass.courses.find((c) => c.table === 'A');
    expect(course).toMatchObject({ readyAt: 1140, initialReadyAt: 600, delayedBy: 540 });
    expect(pass.courses.find((c) => c.table === 'B')?.readyAt).toBe(900);
  });

  it('86 rejects later tickets that contain the item with 409 item_86', async () => {
    const api = app();
    expect((await request(api).post('/api/items/steak/86')).status).toBe(200);
    const res = await request(api)
      .post('/api/tickets')
      .send({ table: 'C', courses: [['steak']] });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('item_86');
    expect(
      (
        await request(api)
          .post('/api/tickets')
          .send({ table: 'C', courses: [['fries']] })
      ).status,
    ).toBe(201);
  });
});

describe('compare-and-set', () => {
  it('retries when another writer saves between load and save', async () => {
    const inner = new MemoryServiceRepo();
    let interfered = false;
    const racing: ServiceRepo = {
      load: (id) => inner.load(id),
      async save(doc: ServiceDoc, expected: number) {
        if (!interfered) {
          interfered = true;
          const other = (await inner.load(doc.id)) ?? { ...doc, counter: 0, tickets: [] };
          await inner.save({ ...other, eightySixed: ['burger'] }, expected);
        }
        return inner.save(doc, expected);
      },
    };
    const api = createApp({ repo: racing, clock: () => 0, kitchen: MINI_KITCHEN });
    const res = await request(api)
      .post('/api/tickets')
      .send({ table: 'A', courses: [['fries']] });
    expect(res.status).toBe(201);
    const stored = await inner.load('service');
    expect(stored?.eightySixed).toEqual(['burger']);
    expect(stored?.tickets).toHaveLength(1);
    expect(stored?.version).toBe(2);
  });

  it('gives up with 503 when the document never settles', async () => {
    const stuck: ServiceRepo = { load: async () => null, save: async () => null };
    const api = createApp({ repo: stuck, clock: () => 0, kitchen: MINI_KITCHEN });
    const res = await request(api)
      .post('/api/tickets')
      .send({ table: 'A', courses: [['fries']] });
    expect(res.status).toBe(503);
  });
});

describe('held courses on the pass view', () => {
  it('lists a held course until it is fired, so the UI can fire it', async () => {
    const api = app();
    const t = await request(api)
      .post('/api/tickets')
      .send({ table: 'H', courses: [['steak', 'fries']] });
    const before = (await request(api).get('/api/pass')).body as PassView;
    expect(before.courses).toEqual([]);
    expect(before.held).toEqual([
      {
        ticketId: t.body.id,
        table: 'H',
        n: 1,
        dishes: [
          { id: `${t.body.id}-c1-d1`, name: 'Steak' },
          { id: `${t.body.id}-c1-d2`, name: 'Fries' },
        ],
      },
    ]);
    await request(api).post(`/api/tickets/${t.body.id}/courses/1/fire`);
    const after = (await request(api).get('/api/pass')).body as PassView;
    expect(after.held).toEqual([]);
    expect(after.courses).toHaveLength(1);
  });
});

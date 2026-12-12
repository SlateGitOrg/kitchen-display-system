import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { bumpStep, createTicket, eightySix, fireCourse, remakeDish } from '../core/events.js';
import { DEFAULT_KITCHEN } from '../core/menu.js';
import { passView, stationQueue } from '../core/views.js';
import {
  DomainError,
  newServiceDoc,
  type Clock,
  type Kitchen,
  type Policy,
  type ServiceDoc,
} from '../core/types.js';
import type { ServiceRepo } from './repo/types.js';

export interface AppOptions {
  repo: ServiceRepo;
  clock: Clock;
  kitchen?: Kitchen;
  policy?: Policy;
  /** Id of the service document; one night per id. */
  serviceId?: string;
}

const MAX_RETRIES = 8;

const newTicketBody = z.object({
  table: z.string().trim().min(1).max(40),
  courses: z
    .array(z.array(z.string().min(1)).min(1))
    .min(1)
    .max(6),
});

const courseParams = z.object({ id: z.string().min(1), n: z.coerce.number().int().min(1) });

export function createApp(options: AppOptions): Express {
  const { repo, clock } = options;
  const kitchen = options.kitchen ?? DEFAULT_KITCHEN;
  const serviceId = options.serviceId ?? 'service';
  const ctx = { kitchen, policy: options.policy ?? ('scheduled' as Policy) };

  /** Load, change a private copy, save by compare-and-set; retry if someone else saved first. */
  async function mutate<T>(change: (draft: ServiceDoc, now: number) => T): Promise<T> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const current = (await repo.load(serviceId)) ?? newServiceDoc(serviceId, kitchen);
      const draft = structuredClone(current);
      const result = change(draft, clock());
      if ((await repo.save(draft, current.version)) !== null) return result;
    }
    throw new DomainError('conflict', 503, 'service document is busy, try again');
  }

  async function read(): Promise<ServiceDoc> {
    return (await repo.load(serviceId)) ?? newServiceDoc(serviceId, kitchen);
  }

  const app = express();
  app.use(express.json({ limit: '100kb' }));

  app.post('/api/tickets', async (req: Request, res: Response) => {
    const body = newTicketBody.parse(req.body);
    const ticket = await mutate((doc, now) => createTicket(doc, ctx, body, now));
    res.status(201).json(ticket);
  });

  app.post('/api/tickets/:id/courses/:n/fire', async (req: Request, res: Response) => {
    const { id, n } = courseParams.parse(req.params);
    res.json(await mutate((doc, now) => fireCourse(doc, ctx, id, n, now)));
  });

  app.post('/api/steps/:id/bump', async (req: Request, res: Response) => {
    const id = z.string().min(1).parse(req.params.id);
    res.json(await mutate((doc, now) => bumpStep(doc, ctx, id, now)));
  });

  app.post('/api/items/:id/86', async (req: Request, res: Response) => {
    const id = z.string().min(1).parse(req.params.id);
    res.json(await mutate((doc) => eightySix(doc, ctx, id)));
  });

  app.post('/api/dishes/:id/remake', async (req: Request, res: Response) => {
    const id = z.string().min(1).parse(req.params.id);
    res.json(await mutate((doc, now) => remakeDish(doc, ctx, id, now)));
  });

  app.get('/api/stations/:id/queue', async (req: Request, res: Response) => {
    const id = z.string().min(1).parse(req.params.id);
    if (kitchen.stations[id] === undefined)
      throw new DomainError('unknown_station', 404, `no station ${id}`);
    res.json(stationQueue(await read(), kitchen, id, clock()));
  });

  app.get('/api/pass', async (_req: Request, res: Response) => {
    res.json(passView(await read(), clock()));
  });

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: err.code, message: err.message });
    } else if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'invalid_request', message: z.prettifyError(err) });
    } else if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'invalid_json', message: 'request body is not valid JSON' });
    } else {
      res.status(500).json({ error: 'internal', message: 'unexpected error' });
    }
  };
  app.use(onError);
  return app;
}

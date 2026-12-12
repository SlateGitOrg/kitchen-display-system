import { useCallback, useEffect, useState } from 'react';
import { useServerClock } from './serverClock.js';
import type { PassView, StationQueue } from '../core/views.js';
import { bumpStep, eightySixItem, fireCourse, getPass, getQueue, remakeDish } from './api.js';
import { EightySix } from './EightySix.js';
import { PassScreen } from './PassScreen.js';
import { StationScreen } from './StationScreen.js';

const POLL_MS = 2000;

function usePoll<T>(load: () => Promise<T>, reloadKey: number): [T | null, string | null] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const run = () =>
      load().then(
        (d) => {
          if (live) {
            setData(d);
            setError(null);
          }
        },
        (e: unknown) => {
          if (live) setError(e instanceof Error ? e.message : 'request failed');
        },
      );
    void run();
    const timer = setInterval(() => void run(), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load, reloadKey]);
  return [data, error];
}

export function StationView({ station }: { station: string }) {
  const [reload, setReload] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const load = useCallback(() => getQueue(station), [station]);
  const [queue, error] = usePoll<StationQueue>(load, reload);
  const clock = useServerClock(queue?.now);
  if (!queue) return <p>{error ?? 'Loading...'}</p>;
  const onBump = (stepId: string) => {
    bumpStep(stepId).then(
      () => {
        setActionError(null);
        setReload((n) => n + 1);
      },
      (e: unknown) => {
        setActionError(e instanceof Error ? e.message : 'Could not bump.');
        setReload((n) => n + 1);
      },
    );
  };
  return (
    <>
      {actionError ? <p role="alert">{actionError}</p> : null}
      <StationScreen
        station={station}
        steps={[...queue.startNow, ...queue.next]}
        clock={clock}
        onBump={onBump}
      />
    </>
  );
}

export function PassViewScreen() {
  const [reload, setReload] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pass, error] = usePoll<PassView>(getPass, reload);
  const clock = useServerClock(pass?.now);
  if (!pass) return <p>{error ?? 'Loading...'}</p>;
  /** Run a pass action; show the server's refusal instead of failing silently, then refresh. */
  const act = (run: () => Promise<unknown>) => {
    run().then(
      () => {
        setActionError(null);
        setReload((n) => n + 1);
      },
      (e: unknown) => {
        setActionError(e instanceof Error ? e.message : 'Request failed.');
        setReload((n) => n + 1);
      },
    );
  };
  return (
    <>
      {actionError ? <p role="alert">{actionError}</p> : null}
      <EightySix
        onEightySix={async (id) => {
          await eightySixItem(id);
          setReload((n) => n + 1);
        }}
      />
      <PassScreen
        courses={pass.courses}
        held={pass.held}
        clock={clock}
        onFire={(ticketId, n) => act(() => fireCourse(ticketId, n))}
        onRemake={(dishId) => act(() => remakeDish(dishId))}
      />
    </>
  );
}

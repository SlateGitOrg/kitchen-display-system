import { useCallback, useEffect, useState } from 'react';

/**
 * Server time is the clock: offset the browser clock by the last `now` the server reported.
 * Before the first anchor effect has run, the reported `now` itself is used, so a screen never
 * sees time 0 (which would show every step as "Start in ...") for the render after a poll.
 */
export function useServerClock(serverNow: number | undefined): () => number {
  const [anchor, setAnchor] = useState<{ server: number; local: number } | null>(null);
  useEffect(() => {
    if (serverNow !== undefined) setAnchor({ server: serverNow, local: Date.now() });
  }, [serverNow]);
  return useCallback(
    () => (anchor ? anchor.server + (Date.now() - anchor.local) / 1000 : (serverNow ?? 0)),
    [anchor, serverNow],
  );
}

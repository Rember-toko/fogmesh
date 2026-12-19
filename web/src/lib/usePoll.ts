import { useEffect, useRef, useState, useCallback } from "react";

/** Polls an async function; keeps last good data on error so the UI never blanks.
 *  Adaptive: while answers come back unchanged (the same object, e.g. a 304 from the API), the interval stretches
 *  by 25% per quiet poll up to 2× `ms`; any change snaps it back. Paused while the tab is hidden. */
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const quiet = useRef(0);
  const last = useRef<unknown>(undefined);
  const run = useCallback(async () => {
    try {
      const d = await fnRef.current();
      quiet.current = d === last.current ? quiet.current + 1 : 0;
      last.current = d;
      setData(d);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    let alive = true, id: ReturnType<typeof setTimeout>;
    setLoading(true);
    quiet.current = 0;
    const loop = async () => {
      if (!alive) return;
      if (!document.hidden) await run();
      if (alive) id = setTimeout(loop, ms * Math.min(2, 1 + 0.25 * quiet.current));
    };
    loop();
    return () => { alive = false; clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
  return { data, error, loading, refresh: run };
}

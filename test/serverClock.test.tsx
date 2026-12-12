// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useServerClock } from '../src/client/serverClock.js';

describe('useServerClock', () => {
  it('reads the server time on the first render, before any anchor effect', () => {
    const seen: number[] = [];
    renderHook(() => {
      const clock = useServerClock(1234);
      seen.push(clock());
      return clock;
    });
    expect(seen[0]).toBe(1234);
  });

  it('is 0 until the server has reported a time', () => {
    const { result } = renderHook(() => useServerClock(undefined));
    expect(result.current()).toBe(0);
  });

  it('follows the browser clock from the last reported server time', () => {
    const { result } = renderHook(() => useServerClock(500));
    const a = result.current();
    expect(a).toBeGreaterThanOrEqual(500);
    expect(a).toBeLessThan(501);
  });
});

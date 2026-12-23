/**
 * Tells code that continues after a request whether its context still exists.
 * `renew` starts a new context and outdates all earlier ones, `capture` joins
 * the current one. Both return a check to call once the answer arrived.
 */
export interface LatestGuard {
  renew: () => () => boolean;
  capture: () => () => boolean;
}

export function createLatestGuard(): LatestGuard {
  let current = 0;
  function capture() {
    const captured = current;
    return () => captured === current;
  }
  return {
    capture,
    renew() {
      current += 1;
      return capture();
    },
  };
}

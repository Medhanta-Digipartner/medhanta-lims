import { describe, expect, it } from 'vitest';
import { serverNow, serverNowMs, setServerTime } from '../web/src/clock.js';

// The screens count days from the server's clock: a simulated plant's may differ from the browser's.
describe('server clock on screens', () => {
  it('follows the server time from health; a missing or bad time keeps the last offset', () => {
    setServerTime('2024-03-01T06:00:00Z');
    expect(Math.abs(serverNowMs() - Date.parse('2024-03-01T06:00:00Z'))).toBeLessThan(1000);
    setServerTime(undefined);
    setServerTime('not a time');
    expect(serverNow().toISOString().slice(0, 10)).toBe('2024-03-01');
    setServerTime(new Date().toISOString());
    expect(Math.abs(serverNowMs() - Date.now())).toBeLessThan(1000);
  });
});

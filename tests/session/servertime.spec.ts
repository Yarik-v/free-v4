import { test, expect } from '../fixtures';
import { expectCacheControlHeader, expectCorsHeader, expectRateLimitHeaders, expectValidSchema } from '../../src/api/assertions';

test.describe('GET /servertime', () => {
  test('returns the server time as Unix seconds and matches the servertime schema', async ({ api }) => {
    const res = await api.getServertime();
    expect(res.status()).toBe(200);
    expectRateLimitHeaders(res);
    expectCacheControlHeader(res);
    expectCorsHeader(res);

    const body = await res.json();
    expectValidSchema('servertime', body);
    expect(Number.isInteger(body.servertime)).toBe(true);
  });

  test('is the current time, read on every request', async ({ api }) => {
    const before = Math.floor(Date.now() / 1000);
    const first = (await (await api.getServertime()).json()).servertime;
    const second = (await (await api.getServertime()).json()).servertime;
    const after = Math.floor(Date.now() / 1000);

    // The test machine's clock is not the server's: this catches a stale or cached value
    // (hours off), not a few seconds of skew.
    const skew = 120;
    expect(first).toBeGreaterThanOrEqual(before - skew);
    expect(second).toBeLessThanOrEqual(after + skew);
    expect(second).toBeGreaterThanOrEqual(first);
  });

  test('is not repeated in an X-Api-Servertime header, unlike v4', async ({ api }) => {
    const res = await api.getServertime();
    expect(res.headers()['x-api-servertime']).toBeUndefined();
  });
});

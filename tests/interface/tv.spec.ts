import { test, expect } from '../fixtures';
import { expectCacheControlHeader, expectCorsHeader, expectRateLimitHeaders, expectValidSchema } from '../../src/api/assertions';
import type { TvChannelGroupBlock } from '../../src/api/types';

/** The virtual free group: every free channel, whatever group it belongs to. */
const FREE_GROUP_ID = '1';

test.describe('GET /pages/tv', () => {
  test('lists a channel_group block per group, the free group first, and matches the page schema', async ({ tvPage }) => {
    expect(tvPage.res.status()).toBe(200);
    expectRateLimitHeaders(tvPage.res);
    expectCacheControlHeader(tvPage.res);
    expectCorsHeader(tvPage.res);

    const { body } = tvPage;
    expectValidSchema('page', body);
    expect(body.slug).toBe('tv');
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items[0]?.id).toBe(FREE_GROUP_ID);
    expect(new Set(body.items.map((group) => group.id)).size, 'group ids are unique').toBe(body.items.length);
  });

  test('every block links to its own channel-group endpoint', async ({ tvPage }) => {
    for (const group of tvPage.body.items) {
      expect(group.type).toBe('channel_group');
      expect(group.id).toMatch(/^[1-9]\d*$/);
      expect(group.block_url).toBe(`/free/v4/pages/tv/channel-groups/${group.id}`);
    }
  });

  test('a group without channels is left out', async ({ tvPage }) => {
    for (const group of tvPage.body.items) {
      expect(group.count, `group ${group.id} (${group.title})`).toBeGreaterThan(0);
    }
  });
});

test.describe('GET /pages/tv/channel-groups/{id}', () => {
  test('every group matches the channelGroupBlock schema and the page entry that links to it', async ({ tvPage, tvGroups }) => {
    expect(tvGroups).toHaveLength(tvPage.body.items.length);
    tvGroups.forEach(({ res, body }, index) => {
      const summary = tvPage.body.items[index]!;
      expect(res.status()).toBe(200);
      expectValidSchema('channelGroupBlock', body);
      expect(body.type).toBe('channel_group');
      expect(body.id).toBe(summary.id);
      expect(body.title).toBe(summary.title);
      expect(body.count, `count of group ${summary.id}`).toBe(summary.count);
      expect(body.items, `items of group ${summary.id}`).toHaveLength(body.count);
      expect(body.protected, `protected of group ${summary.id}`).toBe(summary.protected);
    });
  });

  test('returns the documented rate-limit, cache-control and CORS headers', async ({ tvGroups }) => {
    const { res } = tvGroups[0]!;
    expectRateLimitHeaders(res);
    expectCacheControlHeader(res);
    expectCorsHeader(res);
  });

  test('protected is true exactly when a channel of the group is protected', async ({ tvGroups }) => {
    for (const { body } of tvGroups) {
      expect(body.protected, `group ${body.id}`).toBe(body.items.some((channel) => channel.access.protected));
    }
  });

  test('a channel has a play_url exactly when it is playable, and never a favorite_url', async ({ tvGroups }) => {
    for (const { body } of tvGroups) {
      for (const channel of body.items) {
        expect(channel.kind).toBe('channel');
        expect(channel.favorite).toBe(false);
        expect(channel).not.toHaveProperty('favorite_url');
        if (channel.playable) {
          expect(channel.play_url, `channel ${channel.id}`).toBe(`/free/v4/channels/${channel.id}/play`);
        } else {
          expect(channel, `channel ${channel.id}`).not.toHaveProperty('play_url');
        }
      }
    }
  });

  test('every channel carries epg_url and current_program together, or neither', async ({ tvGroups }) => {
    for (const { body } of tvGroups) {
      for (const channel of body.items) {
        if (channel.epg_url === undefined) {
          expect(channel, `channel ${channel.id}`).not.toHaveProperty('current_program');
        } else {
          expect(channel.epg_url).toBe(`/free/v4/channels/${channel.id}/epg`);
          expect(channel, `channel ${channel.id}`).toHaveProperty('current_program');
        }
      }
    }
  });

  test('the free group lists exactly the playable channels of the other groups', async ({ tvGroups }) => {
    const [free, ...others] = tvGroups.map(({ body }) => body);
    expect(free?.id).toBe(FREE_GROUP_ID);
    expect(free!.items.every((channel) => channel.playable), 'every channel of the free group is playable').toBe(true);

    const playableElsewhere = others.flatMap((group) => group.items).filter((channel) => channel.playable);
    expect(free!.items.map((channel) => channel.id).sort()).toEqual(playableElsewhere.map((channel) => channel.id).sort());
  });

  test('a channel is in one group only, besides the free group', async ({ tvGroups }) => {
    const ids = tvGroups.slice(1).flatMap(({ body }) => body.items.map((channel) => channel.id));
    expect(new Set(ids).size, 'channel ids across the groups').toBe(ids.length);
  });

  test('current_program is what is on air at the time of the request', async ({ api }) => {
    const group = await api.getTvChannelGroupBlock(FREE_GROUP_ID);
    expect(group.status()).toBe(200);
    const body: TvChannelGroupBlock = await group.json();
    const serverTime: { servertime: number } = await (await api.getServertime()).json();

    const withGuide = body.items.filter((channel) => channel.current_program);
    test.skip(withGuide.length === 0, 'No free channel has a programme on air right now.');
    // A programme can end between the two requests, hence the margin.
    const margin = 10;
    for (const channel of withGuide) {
      const program = channel.current_program!;
      expectValidSchema('currentProgram', program);
      expect(program.starts_at, `channel ${channel.id}`).toBeLessThan(program.ends_at);
      expect(program.starts_at, `channel ${channel.id}: starts_at`).toBeLessThanOrEqual(serverTime.servertime + margin);
      expect(program.ends_at, `channel ${channel.id}: ends_at`).toBeGreaterThan(serverTime.servertime - margin);
    }
  });

  test('an unknown group id answers 404', async ({ api }) => {
    const res = await api.getTvChannelGroupBlock(999999);
    expect(res.status()).toBe(404);
    expectRateLimitHeaders(res);
    expectValidSchema('error', await res.json());
  });

  test('an id that is not a positive integer answers 404', async ({ api }) => {
    for (const id of ['0', '-1', 'abc']) {
      const res = await api.getTvChannelGroupBlock(id);
      expect(res.status(), `group id ${id}`).toBe(404);
    }
  });
});

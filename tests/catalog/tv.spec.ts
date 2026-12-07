import { test, expect } from '../fixtures';
import { expectCacheControlHeader, expectCorsHeader, expectRateLimitHeaders, expectValidSchema } from '../../src/api/assertions';
import type { ChannelGuide, GuideProgramme } from '../../src/api/types';

const DAY = 24 * 60 * 60;
/** The guide's window is `[now − 14 days, now + 8 days)`; this much slack for the time between two requests. */
const SLACK = 120;

/**
 * The guide as the spec describes it. Every programme the API returns also carries
 * `teleteka: false`, which the spec leaves out (see the pinned test below); it is
 * dropped here so the schema check still tells the other problems apart.
 */
function asSpecified(guide: ChannelGuide): ChannelGuide {
  return { ...guide, items: guide.items.map(({ teleteka: _teleteka, ...programme }: GuideProgramme & { teleteka?: boolean }) => programme) };
}

test.describe('GET /channels', () => {
  test('lists every TV channel and matches the channelsList schema', async ({ tvChannels }) => {
    expect(tvChannels.res.status()).toBe(200);
    expectRateLimitHeaders(tvChannels.res);
    expectCacheControlHeader(tvChannels.res);
    expectCorsHeader(tvChannels.res);

    const { body } = tvChannels;
    expectValidSchema('channelsList', body);
    expect(body.count).toBe(body.items.length);
    expect(body.items.length).toBeGreaterThan(0);
    expect(new Set(body.items.map((channel) => channel.id)).size, 'each channel is listed once').toBe(body.items.length);
  });

  test('group_id names a group of GET /pages/tv and is never the free group', async ({ tvChannels, tvPage }) => {
    const groupIds = tvPage.body.items.map((group) => group.id);
    for (const channel of tvChannels.body.items) {
      expect(channel.group_id, `channel ${channel.id}`).not.toBe('1');
      expect(groupIds, `channel ${channel.id}`).toContain(channel.group_id);
    }
  });

  test('the order is the TV page: by group, then by position in the group', async ({ tvChannels, tvGroups }) => {
    const pageOrder = tvGroups.slice(1).flatMap(({ body }) => body.items.map((channel) => channel.id));
    expect(tvChannels.body.items.map((channel) => channel.id)).toEqual(pageOrder);
  });

  test('every item is the card the group lists, with its group and without current_program', async ({ tvChannels, tvGroups }) => {
    const cards = new Map(tvGroups.slice(1).flatMap(({ body }) => body.items.map((card) => [card.id, { card, group: body.id }])));
    for (const channel of tvChannels.body.items) {
      const listed = cards.get(channel.id);
      expect(listed, `channel ${channel.id} is in a group`).toBeDefined();
      const { current_program: _omitted, ...card } = listed!.card;
      expect(channel, `channel ${channel.id}`).toEqual({ ...card, group_id: listed!.group });
    }
  });

  test('a channel has a play_url exactly when it is playable, and never a favorite_url', async ({ tvChannels }) => {
    for (const channel of tvChannels.body.items) {
      expect(channel.kind).toBe('channel');
      expect(channel.favorite).toBe(false);
      expect(channel).not.toHaveProperty('favorite_url');
      expect(channel).not.toHaveProperty('current_program');
      if (channel.playable) {
        expect(channel.play_url, `channel ${channel.id}`).toBe(`/free/v4/channels/${channel.id}/play`);
      } else {
        expect(channel, `channel ${channel.id}`).not.toHaveProperty('play_url');
      }
    }
  });

  test('radio stations are not listed', async ({ tvChannels, radioGroupBlock }) => {
    const tvIds = new Set(tvChannels.body.items.map((channel) => channel.id));
    for (const station of radioGroupBlock.body.items) {
      expect(tvIds.has(station.id), `station ${station.id}`).toBe(false);
    }
  });
});

test.describe('GET /channels/{channel}/play for a TV channel', () => {
  test('a free channel resolves to a signed HLS stream of its own', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No TV channel is free right now.');

    const res = await api.playChannel(freeTvChannel!.id);
    expectRateLimitHeaders(res);
    // The channel was free when the worker listed it; tolerate it being switched off since.
    expect([200, 404]).toContain(res.status());
    if (res.status() === 200) {
      const body = await res.json();
      expectValidSchema('channelStream', body);
      expect(body.url).toMatch(/^https:\/\//);
      expect(new URL(body.url).pathname).toBe(`/hls/${freeTvChannel!.id}/index.m3u8`);
    }
  });

  test('a channel by subscription answers 404', async ({ api, paidTvChannel }) => {
    test.skip(!paidTvChannel, 'Every TV channel is free right now.');

    const res = await api.playChannel(paidTvChannel!.id);
    expect(res.status()).toBe(404);
    expectValidSchema('error', await res.json());
  });
});

test.describe('GET /channels/{channel}/epg', () => {
  test('a free channel has a guide of the default window that matches the channelGuide schema', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const res = await api.getTvChannelGuide(freeTvChannel!.id);
    expect(res.status()).toBe(200);
    expectRateLimitHeaders(res);
    expectCacheControlHeader(res);
    expectCorsHeader(res);

    const guide: ChannelGuide = await res.json();
    expectValidSchema('channelGuide', asSpecified(guide));
    expect(guide.count).toBe(guide.items.length);
    test.skip(guide.count === 0, 'The guide of this channel has not been received from the EPG service.');

    const now = Math.floor(Date.now() / 1000);
    for (const programme of guide.items) {
      expect(programme.starts_at, programme.title).toBeGreaterThanOrEqual(now - 14 * DAY - SLACK);
      expect(programme.starts_at, programme.title).toBeLessThanOrEqual(now + 3 * DAY + SLACK);
    }
    expect(guide.items.map((programme) => programme.starts_at), 'programmes are in time order').toEqual(
      guide.items.map((programme) => programme.starts_at).sort((a, b) => a - b),
    );
  });

  test('the guide names the channel as GET /channels lists it', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const guide: ChannelGuide = await (await api.getTvChannelGuide(freeTvChannel!.id)).json();
    const card = freeTvChannel!;
    expect(guide.channel).toEqual({
      id: card.id,
      kind: 'channel',
      title: card.title,
      logo: card.images.logo,
      playable: card.playable,
      favorite: false,
      capabilities: card.capabilities,
      access: card.access,
      epg_url: card.epg_url,
      play_url: card.play_url,
    });
  });

  test('no programme plays: playable is false and there is no play_url', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const guide: ChannelGuide = await (await api.getTvChannelGuide(freeTvChannel!.id)).json();
    test.skip(guide.count === 0, 'The guide of this channel has not been received from the EPG service.');
    for (const programme of guide.items) {
      expect(programme.playable, programme.title).toBe(false);
      expect(programme).not.toHaveProperty('play_url');
    }
  });

  // The spec calls a guide programme "the v4 epgProgramme without teleteka and play_url"
  // and closes the schema (additionalProperties: false), but the API sends `teleteka`
  // (always false) on every programme, so a strict client or the schema rejects the guide.
  test('every programme carries teleteka: false that the spec leaves out (known API bug)', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const guide: ChannelGuide = await (await api.getTvChannelGuide(freeTvChannel!.id)).json();
    test.skip(guide.count === 0, 'The guide of this channel has not been received from the EPG service.');
    for (const programme of guide.items) {
      expect(programme).toHaveProperty('teleteka', false);
    }
  });

  test('a channel by subscription has a guide like a free one', async ({ api, paidTvChannel }) => {
    test.skip(!paidTvChannel, 'Every TV channel with a guide is free right now.');

    const res = await api.getTvChannelGuide(paidTvChannel!.id);
    expect(res.status()).toBe(200);
    const guide: ChannelGuide = await res.json();
    expectValidSchema('channelGuide', asSpecified(guide));
    expect(guide.channel.playable).toBe(false);
    expect(guide.channel).not.toHaveProperty('play_url');
  });

  test('from and to narrow the guide to the programmes that start in the window', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const now = Math.floor(Date.now() / 1000);
    const from = now - 3 * 60 * 60;
    const to = now;
    const guide: ChannelGuide = await (await api.getTvChannelGuide(freeTvChannel!.id, { from, to })).json();
    test.skip(guide.count === 0, 'The guide of this channel has no programme in the last three hours.');
    for (const programme of guide.items) {
      expect(programme.starts_at, programme.title).toBeGreaterThanOrEqual(from);
      expect(programme.starts_at, programme.title).toBeLessThanOrEqual(to);
    }
  });

  test('a window wider than the limits is clamped to now − 14 days … now + 8 days', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const now = Math.floor(Date.now() / 1000);
    const res = await api.getTvChannelGuide(freeTvChannel!.id, { from: now - 60 * DAY, to: now + 60 * DAY });
    expect(res.status()).toBe(200);
    const guide: ChannelGuide = await res.json();
    for (const programme of guide.items) {
      expect(programme.starts_at, programme.title).toBeGreaterThanOrEqual(now - 14 * DAY - SLACK);
      expect(programme.starts_at, programme.title).toBeLessThan(now + 8 * DAY + SLACK);
    }
  });

  // The docs say a window is "clamped to [now − 14 days, now + 8 days)", so one that lies
  // wholly outside it should end up empty. It comes back as the whole guide instead
  // (checked live: both bounds beyond a limit are dropped rather than clamped).
  test('a window wholly outside the limits returns the whole guide instead of nothing (known API bug)', async ({
    api,
    freeTvChannel,
  }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const now = Math.floor(Date.now() / 1000);
    const before = await (await api.getTvChannelGuide(freeTvChannel!.id, { from: now - 30 * DAY, to: now - 20 * DAY })).json();
    const after = await (await api.getTvChannelGuide(freeTvChannel!.id, { from: now + 20 * DAY, to: now + 30 * DAY })).json();
    test.skip(before.count === 0, 'The guide of this channel has not been received from the EPG service.');
    // Documented: nothing starts before now − 14 days or after now + 8 days. Observed: the guide.
    expect(before.count, 'a window 30…20 days back').toBeGreaterThan(0);
    expect(after.count, 'a window 20…30 days ahead').toBeGreaterThan(0);
  });

  test('title_id keeps the airings of one title', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    const all: ChannelGuide = await (await api.getTvChannelGuide(freeTvChannel!.id)).json();
    const titleId = all.items.find((programme) => programme.title_id !== null)?.title_id;
    test.skip(titleId === undefined, 'No programme of this channel has a title_id.');

    const res = await api.getTvChannelGuide(freeTvChannel!.id, { title_id: titleId! });
    expect(res.status()).toBe(200);
    const guide: ChannelGuide = await res.json();
    expect(guide.count).toBeGreaterThan(0);
    expect(guide.count).toBeLessThanOrEqual(all.count);
    for (const programme of guide.items) {
      expect(programme.title_id).toBe(titleId);
    }
  });

  test('a from, to or title_id that is not an integer answers 422', async ({ api, freeTvChannel }) => {
    test.skip(!freeTvChannel, 'No free TV channel with a guide right now.');

    for (const name of ['from', 'to', 'title_id'] as const) {
      const res = await api.getTvChannelGuide(freeTvChannel!.id, { [name]: 'abc' });
      expect(res.status(), name).toBe(422);
      expectRateLimitHeaders(res);
      const body = await res.json();
      expectValidSchema('validationError', body);
      expect(Object.keys(body.errors), name).toEqual([name]);
    }
  });

  test('an unknown channel answers 404', async ({ api }) => {
    const res = await api.getTvChannelGuide('does-not-exist-00000000');
    expect(res.status()).toBe(404);
    expectRateLimitHeaders(res);
    expectValidSchema('error', await res.json());
  });

  test('a radio station has no guide: 404', async ({ api, radioGroupBlock }) => {
    const station = radioGroupBlock.body.items[0];
    test.skip(!station, 'The radio group has no station.');

    const res = await api.getTvChannelGuide(station!.id);
    expect(res.status()).toBe(404);
  });

  test('a TV channel without an EPG channel has no guide: 404', async ({ api, tvChannels }) => {
    const withoutGuide = tvChannels.body.items.find((channel) => channel.epg_url === undefined);
    test.skip(!withoutGuide, 'Every TV channel is bound to an EPG channel.');

    const res = await api.getTvChannelGuide(withoutGuide!.id);
    expect(res.status()).toBe(404);
  });
});

import { test as base, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { FreeApiClient } from '../src/api/client';
import { assertValidApiHost, fixturePageSlug } from '../src/config';
import type {
  Block,
  ContentCard,
  ContentDetails,
  Page as FreeApiPage,
  RadioCard,
  RadioGroupBlock,
  Service,
  Settings,
  TvChannel,
  TvChannelGroupBlock,
  TvChannelsList,
} from '../src/api/types';

interface DiscoveredContent {
  service: string;
  id: string;
  card: ContentCard;
}

/** A fetched-once response paired with its parsed body, shared across every test in a worker. */
interface Cached<T> {
  res: APIResponse;
  body: T;
}

/** First block among `dashboardBlocks` of the given block-detail type, if any. */
export function findBlockOfType(dashboardBlocks: Cached<Block>[], type: Block['type']): Cached<Block> | undefined {
  return dashboardBlocks.find(({ body }) => body.type === type);
}

/** First contentCard across every `dashboardBlocks` item matching `predicate`, if any. */
export function findCard(
  dashboardBlocks: Cached<Block>[],
  predicate: (card: ContentCard) => boolean,
): ContentCard | undefined {
  for (const { body: block } of dashboardBlocks) {
    const card = block.items.find((item): item is ContentCard => 'details_url' in item && predicate(item));
    if (card) return card;
  }
  return undefined;
}

interface Fixtures {
  api: FreeApiClient;
}

interface WorkerFixtures {
  /** Auto: fails every API test with one clear message if `API_HOST` isn't an allowed host. */
  validApiHost: void;
  workerRequest: APIRequestContext;
  workerApi: FreeApiClient;
  /** GET /pages/{FIXTURE_PAGE_SLUG}, fetched once per worker. */
  dashboardPage: FreeApiPage;
  /** GET /services, fetched once per worker. */
  servicesList: Service[];
  /** GET /settings, fetched once per worker and shared by every settings test. */
  settingsBody: Cached<Settings>;
  /** GET /pages/radio/channel-group, fetched once per worker and shared by every radio test. */
  radioGroupBlock: Cached<RadioGroupBlock>;
  /**
   * Every block listed on the dashboard, fetched once per worker and shared by every
   * test that needs one. Playwright may run a spec file's tests across several
   * workers, each with its own snapshot — two tests discovering "the same" live
   * card from this fixture are only guaranteed to agree within a single worker, not
   * across the whole file.
   */
  dashboardBlocks: Cached<Block>[];
  /**
   * A real `{service, id}` pair discovered by scanning `dashboardBlocks` for a card
   * with a `details_url`. `null` when the dashboard currently has no such card
   * (tests depending on it should skip rather than fail in that case) — an actual
   * outage is already caught earlier, by `dashboardBlocks` throwing.
   */
  sampleContent: DiscoveredContent | null;
  /**
   * GET /content/{service}/{id} for `sampleContent`, fetched once and shared by
   * every test that needs it. Unlike its sibling fixtures, this one does NOT throw
   * on a non-2xx response: the discovered title can legitimately go non-free or
   * disappear between discovery and this fetch (the same race `playFreeContent`
   * tests already tolerate), so a 403/404 here is expected, not an outage. `body`
   * is only meaningfully `ContentDetails`-shaped when `res.status() === 200` —
   * every consumer must check that before reading fields off it. It's `null` when
   * the response isn't JSON at all (e.g. an edge/CDN HTML error page), so that
   * case can't take down every dependent test in the worker.
   */
  sampleContentDetails: Cached<ContentDetails> | null;
  /** A station with a play_url from `radioGroupBlock`, or null if none is free right now. */
  freeRadioChannel: RadioCard | null;
  /** GET /pages/tv, fetched once per worker. */
  tvPage: Cached<FreeApiPage>;
  /** Every group `tvPage` lists (GET /pages/tv/channel-groups/{id}), in the page's order. */
  tvGroups: Cached<TvChannelGroupBlock>[];
  /** GET /channels, fetched once per worker. */
  tvChannels: Cached<TvChannelsList>;
  /** A free TV channel with a guide from `tvChannels`, or null if none right now. */
  freeTvChannel: TvChannel | null;
  /** A subscription TV channel with a guide from `tvChannels`, or null if every channel is free. */
  paidTvChannel: TvChannel | null;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  api: async ({ request }, use) => {
    await use(new FreeApiClient(request));
  },

  validApiHost: [
    async ({}, use) => {
      assertValidApiHost();
      await use();
    },
    { scope: 'worker', auto: true },
  ],

  workerRequest: [
    async ({ playwright }, use, workerInfo) => {
      // Every request-level option the project's `use` can set, so worker-scoped
      // fixtures send exactly what the test-scoped `request` fixture does (e.g.
      // `ignoreHTTPSErrors` for a self-signed `API_HOST=localhost`).
      const { baseURL, extraHTTPHeaders, httpCredentials, ignoreHTTPSErrors, proxy, userAgent, clientCertificates } =
        workerInfo.project.use;
      const context = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders,
        httpCredentials,
        ignoreHTTPSErrors,
        proxy,
        userAgent,
        clientCertificates,
      });
      await use(context);
      await context.dispose();
    },
    { scope: 'worker' },
  ],

  workerApi: [
    async ({ workerRequest }, use) => {
      await use(new FreeApiClient(workerRequest));
    },
    { scope: 'worker' },
  ],

  dashboardPage: [
    async ({ workerApi }, use) => {
      const res = await workerApi.getPage(fixturePageSlug);
      if (!res.ok()) {
        throw new Error(`Fixture setup failed: GET /pages/${fixturePageSlug} returned ${res.status()}`);
      }
      await use(await res.json());
    },
    { scope: 'worker' },
  ],

  servicesList: [
    async ({ workerApi }, use) => {
      const res = await workerApi.getServices();
      if (!res.ok()) {
        throw new Error(`Fixture setup failed: GET /services returned ${res.status()}`);
      }
      await use(await res.json());
    },
    { scope: 'worker' },
  ],

  settingsBody: [
    async ({ workerApi }, use) => {
      const res = await workerApi.getSettings();
      if (!res.ok()) {
        throw new Error(`Fixture setup failed: GET /settings returned ${res.status()}`);
      }
      await use({ res, body: await res.json() });
    },
    { scope: 'worker' },
  ],

  radioGroupBlock: [
    async ({ workerApi }, use) => {
      const res = await workerApi.getRadioChannelGroupBlock();
      if (!res.ok()) {
        throw new Error(`Fixture setup failed: GET /pages/radio/channel-group returned ${res.status()}`);
      }
      await use({ res, body: await res.json() });
    },
    { scope: 'worker' },
  ],

  dashboardBlocks: [
    async ({ workerApi, dashboardPage }, use) => {
      // Every listed block is expected to be fetchable — like the sibling fixtures
      // above, fail loudly (and immediately) on the first one that isn't, rather
      // than silently dropping it from the result. Fetched concurrently: requests
      // are independent and the API's budget is per-minute, not per-concurrency.
      const results = await Promise.all(
        dashboardPage.items.map(async (summary): Promise<Cached<Block>> => {
          const res = await workerApi.getPageBlock(dashboardPage.slug, summary.id);
          if (!res.ok()) {
            throw new Error(`Fixture setup failed: GET block ${summary.id} (${summary.type}) returned ${res.status()}`);
          }
          return { res, body: await res.json() };
        }),
      );

      await use(results);
    },
    { scope: 'worker' },
  ],

  sampleContent: [
    async ({ dashboardBlocks }, use) => {
      // No need to filter by block type first: a title-bearing item is simply one
      // with a details_url, regardless of which block type carries it.
      const card = findCard(dashboardBlocks, (item) => Boolean(item.details_url));
      await use(card ? { service: card.service, id: card.id, card } : null);
    },
    { scope: 'worker' },
  ],

  sampleContentDetails: [
    async ({ workerApi, sampleContent }, use) => {
      if (!sampleContent) {
        await use(null);
        return;
      }
      const res = await workerApi.getContentDetails(sampleContent.service, sampleContent.id);
      await use({ res, body: await res.json().catch(() => null) });
    },
    { scope: 'worker' },
  ],

  freeRadioChannel: [
    async ({ radioGroupBlock }, use) => {
      await use(radioGroupBlock.body.items.find((item) => item.playable && item.play_url) ?? null);
    },
    { scope: 'worker' },
  ],

  tvPage: [
    async ({ workerApi }, use) => {
      const res = await workerApi.getTvPage();
      if (!res.ok()) {
        throw new Error(`Fixture setup failed: GET /pages/tv returned ${res.status()}`);
      }
      await use({ res, body: await res.json() });
    },
    { scope: 'worker' },
  ],

  tvGroups: [
    async ({ workerApi, tvPage }, use) => {
      const groups = await Promise.all(
        tvPage.body.items.map(async (summary): Promise<Cached<TvChannelGroupBlock>> => {
          const res = await workerApi.getTvChannelGroupBlock(summary.id);
          if (!res.ok()) {
            throw new Error(`Fixture setup failed: GET /pages/tv/channel-groups/${summary.id} returned ${res.status()}`);
          }
          return { res, body: await res.json() };
        }),
      );
      await use(groups);
    },
    { scope: 'worker' },
  ],

  tvChannels: [
    async ({ workerApi }, use) => {
      const res = await workerApi.getTvChannels();
      if (!res.ok()) {
        throw new Error(`Fixture setup failed: GET /channels returned ${res.status()}`);
      }
      await use({ res, body: await res.json() });
    },
    { scope: 'worker' },
  ],

  freeTvChannel: [
    async ({ tvChannels }, use) => {
      await use(tvChannels.body.items.find((channel) => channel.playable && channel.epg_url) ?? null);
    },
    { scope: 'worker' },
  ],

  paidTvChannel: [
    async ({ tvChannels }, use) => {
      await use(tvChannels.body.items.find((channel) => !channel.playable && channel.epg_url) ?? null);
    },
    { scope: 'worker' },
  ],
});

export { expect };

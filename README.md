# Kartina.TV Free API — Playwright test suite

Two Playwright projects:

- **`free-api`** — HTTP-only tests (Playwright's `request` fixture, no browser) for the
  public, anonymous [Free API](https://pages.kartina.tv/middleware/docs/free/) —
  `https://free-dashboard.kartina.tv/free/v4`. No authentication is required; `POST /login`
  is included only because the docs describe it as part of the client start-up sequence.
- **`browser-ui`** — end-to-end browser tests against the web client the API backs,
  `https://playtest.kartina.tv` (the test/staging host — same naming pattern as
  `free-dashboard-dev.kartina.tv`). See [ui-tests/](ui-tests/) below.

## Setup

```bash
npm install
cp .env.example .env
npx playwright install chromium   # only needed for the browser-ui project
```

## Running

```bash
npm test                                    # everything (both projects)
npx playwright test --project=free-api      # API tests only, no browser needed
npx playwright test --project=browser-ui    # browser UI tests only
npm run test:ui                             # Playwright's UI mode
npm run report                              # open the last HTML report
npm run typecheck                           # tsc --noEmit
```

`workers: 5` at the top of `playwright.config.ts` is a hard ceiling, not a tuning
knob: this account's IP allows at most 5 devices at once, total, across both
projects combined (each worker counts as one device). Raising it — or running something else against the
same account/IP alongside `npm test` — risks tripping that limit, which can look
like plain flakiness (a `browser-ui` assertion timing out; the same test passes
cleanly run alone) rather than a clear rejection. If a `browser-ui` failure shows up
from a full `npm test` run, re-run just that project
(`npx playwright test --project=browser-ui`) before treating it as a real bug.

### Reading the report

Locally, results go to the terminal and to `test-results/latest.html` (`npm run report`).
Both list only what needs attention: passing tests are just a count. The headline is
one of:

- **ALL PASSED** (green): every test that ran passed. The usual handful of skips is
  expected. These tests need live data the dashboard doesn't always have.
- **NOTHING PASSED — every test was skipped** (amber): nothing was actually checked,
  e.g. every test of a project skipping on the same missing data.
- **N FAILED** (red): each failure is listed with its full error, code snippet and
  trace path. If the run also stopped early, the headline says so, e.g.
  `2 FAILED — run interrupted, 40 never ran`.
- **RUN FAILED — errors outside tests** (red): something broke before tests could run,
  most often a spec file that failed to load. Playwright then runs *nothing*, so the
  error shown is the whole story.
- **RUN INTERRUPTED / RUN TIMED OUT** (red): the run was stopped (Ctrl-C, global
  timeout). "Never ran" counts tests that didn't start, kept apart from real skips.

Four more sections can appear even on a green run. **Flaky** lists, by name, tests that
failed an attempt and passed on a retry, with the first failure (retries are on only
with `CI=true` or `--retries`). **Known issues** lists tests
that passed but recorded a documented product problem, e.g. the player silently
returning to the previous page. **Skipped** lists every skipped test under the reason
it gave (no matching live data, ...), so a skip that shouldn't have
happened is easy to spot. **Errors outside tests** is self-explanatory.

Point the API project at a different environment by setting `API_HOST` in `.env`
(`free-dashboard.kartina.tv`, `free-dashboard-dev.kartina.tv`, or `localhost` — the values
allowed by the `host` server variable in `spec/openapi.yaml`). Point the browser project at
a different site by setting `UI_BASE_URL` to its full URL (e.g. `https://playtest.kartina.tv`,
not just the host name).

## How it's organized

- `spec/openapi.yaml` — the published OpenAPI document, saved locally. Refresh it with
  `npm run spec:refresh` when the docs change.
- `src/schema/validator.ts` — validates a JSON response against
  `components.schemas.<name>` from `spec/openapi.yaml` (via Ajv), so tests assert against
  the real contract instead of hand-duplicated shape checks.
- `src/api/client.ts` — a thin typed wrapper over Playwright's `APIRequestContext`, one
  method per endpoint. Every method returns the raw `APIResponse` so tests can assert on
  status codes and headers for both success and documented error cases.
- `src/api/types.ts` — response TypeScript types mirroring the schemas.
- `tests/fixtures.ts` — extends Playwright's `test` with an `api` client and worker-scoped
  fixtures (`dashboardPage`, `dashboardBlocks`, `servicesList`, `settingsBody`,
  `radioGroupBlock`, `sampleContent`, `sampleContentDetails`, `freeRadioChannel`, `tvPage`, `tvGroups`, `tvChannels`, `freeTvChannel`, `paidTvChannel`) that
  fetch real, currently-live data once per worker and share it across every test that
  needs it. Use `dashboardBlocks` with the `findCard`/`findBlockOfType` helpers to
  discover a card or block, rather than fetching blocks again —
  since the catalogue is dashboard-driven and its ids aren't stable across environments,
  and re-fetching static/shared data per test would waste requests against the shared
  rate limit. Tests that depend on discovered data `test.skip()` themselves when nothing
  matching is currently live; a fixture throws instead of returning `null` when its
  request fails outright, so a real API outage fails the build rather than reporting as
  skipped tests.
- `tests/session`, `tests/catalog`, `tests/interface` mirror the doc's own tag groups
  (Session, Catalog, Interface).
- `ui-tests/` — the `browser-ui` project. Tests the real web client at
  `https://playtest.kartina.tv` — dashboard, title details, player, radio, nav — not the
  API directly. **Runs anonymously, with no login**: since client 4.0 the client opens
  on the Free API (see "Browser UI tests: anonymous client" below). Card links are
  discovered, never hardcoded — the same approach `tests/fixtures.ts` uses for live API
  data — except the dashboard's own hero slider, whose slides route via plain buttons
  with no href (client-side routing); every other grid/row of cards is a real `<a>`
  link. Dashboard rows load their cards only once scrolled near the viewport and loop
  (the first card in the DOM is off screen), so `firstTitleCard` in
  `ui-tests/fixtures.ts` scrolls a row into view and picks a card that is on screen.
  - `dashboard.spec.ts` — `/home` loads, the hero slider and its title blocks render
    with real content, slider pagination works.
  - `content-details.spec.ts` — opening a card shows a details page
    (title/genres/year/description/ratings); the description and trailers tabs
    both work for a movie and a series (which default to different tabs).
  - `player.spec.ts` — opening the first title from the dashboard and pressing its
    "Смотреть" either plays or shows a clear outcome: a "Контент не доступен" message, or (found
    via trace inspection) a fatal stream error that silently returns to the previous
    page with no message at all. That last one still passes but is recorded as a `known-issue`
    annotation, which both local reporters list even on an all-green run.
  - `catalog.spec.ts` — every video library in the «Видеотека» menu is locked for a
    guest: a click opens the "доступна в подписке" dialog, not `/vod/{service}`.
  - `radio.spec.ts` — the "Радио" nav dropdown lists real stations; opening one plays
    and can be paused. There's no separate station-list page — each station goes
    straight to its own `/radio/{id}` page.
  - `favorites-and-nav.spec.ts` — the "Телевидение" dropdown lists real channel
    categories; a guest has no search and no «Избранное», only «Войти».

### Browser UI tests: anonymous client

Client 4.0 opens anonymously: a cookie-less visit to `UI_BASE_URL` lands on `/home`
and the client talks to the production Free API (`iptv12.kartina.tv/free/v4`), the one
the `free-api` project tests. So `browser-ui` needs no login and no saved session, and
nothing to generate. The `dashboardHome` fixture checks that the header shows «Войти»,
so a client that came up logged in fails instead of being tested by accident.

A guest sees less than a subscriber: no search, no «Избранное», no «Продолжить
просмотр» row, and every video library in the menu is locked behind a subscription.
Those parts of the client are covered by the subscriber suite in
`~/wrk/kartina-api-v4-tests`, which logs in through the client's form on staging.

## CI

`.github/workflows/typecheck.yml` runs `npm run typecheck` on every push/PR to `main` and
on `workflow_dispatch`. It does **not** run the suite itself: GitHub-hosted runners sit on
datacenter IP ranges the live API rejects outright — a real run confirmed every endpoint
answering `403` from a GitHub Actions runner, not just geo-filtered VOD content (session
and catalog endpoints that carry no geo logic failed identically), so the API's edge
protection is blocking the runner's network, not the requests themselves. Until CI can
reach the API from an allowed network, the live suite (`npm test`) stays a local/manual
run. Options considered, to revisit later:

- a self-hosted runner inside Kartina.TV's own network (or anywhere on an allowed IP);
- allowlisting GitHub Actions' published IP ranges at whatever sits in front of the API;
- pointing CI at `free-dashboard-dev.kartina.tv` instead, if that host isn't behind the
  same protection.

`playwright.config.ts` still switches to the `github`/`junit`/`html` reporters under
`CI=true` (e.g. `CI=true npm test` locally), so re-enabling a live-test CI job later is
just adding the job back — no config changes needed.

The `browser-ui` project is untested against CI for the same likely reason (not yet
confirmed) — `playtest.kartina.tv` probably sits behind the same kind of edge protection
as the API host. `.github/workflows/typecheck.yml` doesn't install a Chromium binary, so
it couldn't run `browser-ui` even if it tried — it does typecheck `ui-tests/` though.

## Notes on scope

- The API's rate limit (900 req/min/IP) is not exercised deliberately — the suite doesn't
  hammer the shared production limit just to see a `429`; the `X-RateLimit-*` headers are
  still asserted on every request that's made.
- Stream URLs are signed per request and expire quickly, so tests only assert on their
  shape/schema, never store or replay one.

# Test cases — Kartina.TV Free API

Manual test-case catalog for the [Free API](https://pages.kartina.tv/middleware/docs/free/)
(`https://free-dashboard.kartina.tv/free/v4`), mirroring the doc's own tag groups (Session,
Catalog, Interface). The **Automated** column points at the Playwright spec that already
covers a case; `—` means it's a real gap (either not worth automating, or blocked by
something outside this repo — geo/IP, dashboard content edits, or hitting the rate limit
on purpose).

Legend: **P0** = blocks release if broken, **P1** = should work, **P2** = nice to have covered.

**102 cases total, 94 automated, 8 gaps** (`—` in Automated) — the rest need geo/IP control
(2), dashboard-editor access (4), or a deliberate rate-limit exclusion (2); see "Remaining
gaps" below for the breakdown and what each one would take.

## 1. Session

### 1.1 Login — `POST /login`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| LOGIN-01 | Guest login with valid device+serial | P0 | none | POST `/login` with `{device, serial}` | 200; body matches `login` schema; `packet.type == "guest"`, `packet.share_links == null`; `services`/`settings` are `/free/v4/services` / `/free/v4/settings` | `tests/session/login.spec.ts` |
| LOGIN-02 | `push_token` accepted and ignored | P2 | none | POST `/login` with `device`, `serial`, `push_token` | 200; response identical in shape to LOGIN-01 regardless of the token value | `tests/session/login.spec.ts` |
| LOGIN-03 | Same device+serial within 1s → same token | P1 | none | POST `/login` twice, same body, back-to-back | Both 200; if `expire_at` matches (same issue-second), `security` and `login` are identical | `tests/session/login.spec.ts` |
| LOGIN-04 | Missing `device` and `serial` | P0 | none | POST `/login` with `{}` | 422; `validationError` schema; `errors` has exactly `device` and `serial` | `tests/session/login.spec.ts` |
| LOGIN-05 | Missing `device` only | P1 | none | POST `/login` with `{serial}` | 422; `errors` has exactly `device` | `tests/session/login.spec.ts` |
| LOGIN-06 | Missing `serial` only | P1 | none | POST `/login` with `{device}` | 422; `errors` has exactly `serial` | `tests/session/login.spec.ts` |
| LOGIN-07 | `device` at the 255-char boundary | P1 | none | POST `/login` with a 255-char `device` | 200 | `tests/session/login.spec.ts` |
| LOGIN-08 | `device` over the 255-char boundary | P1 | none | POST `/login` with a 256-char `device` | 422; `errors` has `device` | `tests/session/login.spec.ts` |
| LOGIN-09 | `serial` at/over the 255-char boundary | P2 | none | POST `/login` with a 255-char and a 256-char `serial` | Same pattern as LOGIN-07/08 for `serial` | `tests/session/login.spec.ts` |
| LOGIN-10 | Unknown extra field in the body | P2 | none | POST `/login` with `{device, serial, foo: "bar"}` | Spec marks the request schema `additionalProperties: false`, but the live server ignores it — 200 | `tests/session/login.spec.ts` |
| LOGIN-11 | Different devices get different tokens | P2 | none | POST `/login` twice with two distinct `device`/`serial` pairs | `security` values differ | `tests/session/login.spec.ts` |
| LOGIN-12 | Wrong HTTP method | P2 | none | GET `/login` | 405 | `tests/session/login.spec.ts` |
| LOGIN-13 | Rate limit (429) | P2 | able to burst >900 req/min from one IP | Exceed the per-minute budget | 429; `Retry-After` and `X-RateLimit-Reset` present | — (deliberately excluded — see README "Notes on scope") |

### 1.2 Settings — `GET /settings`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| SET-01 | Returns the fixed settings | P0 | none | GET `/settings` | 200; matches `settings` schema | `tests/session/settings.spec.ts` |
| SET-02 | Every stream setting has exactly one allowed option | P1 | none | Inspect `standard`, `server`, `timeshift` | Each `allowed` has length 1, and its `value` equals the setting's own `value` | `tests/session/settings.spec.ts` |
| SET-03 | Catch-up is disabled | P1 | none | Inspect `catchup` | `enabled == 0` | `tests/session/settings.spec.ts` |
| SET-04 | Catch-up window matches documented values | P2 | none | Inspect `catchup.delay` / `catchup.length` | `delay == 60`, `length == 1209480` (per spec example) | `tests/session/settings.spec.ts` |
| SET-05 | No auth required | P1 | none | GET `/settings` with no cookies/headers beyond `Accept` | 200 | Implicit in every test (no auth is ever sent) |

### 1.3 Server time — `GET /servertime`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| TIME-01 | Server time as Unix seconds | P1 | none | GET `/servertime` | 200; `servertime` schema; integer; rate-limit, no-cache and CORS headers | `tests/session/servertime.spec.ts` |
| TIME-02 | It is the current time, read on every request | P2 | none | GET `/servertime` twice; compare with the local clock | Within 2 minutes of the local clock; the second call is not earlier than the first | `tests/session/servertime.spec.ts` |
| TIME-03 | No `X-Api-Servertime` header | P2 | none | GET `/servertime` | The header v4 sends on every response is absent | `tests/session/servertime.spec.ts` |

## 2. Catalog

### 2.1 Services — `GET /services`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| SVC-01 | Returns the catalogue, every entry valid | P0 | none | GET `/services` | 200; array; every item matches `service` schema; `id` is one of the documented enum values | `tests/catalog/services.spec.ts` |
| SVC-02 | No subscriptions/credentials on the free tier | P1 | none | Inspect every service | `access == {state: "unsubscribed", subscription_id: null}`; `pages_url`/`credentials_url` are `null` | `tests/catalog/services.spec.ts` |
| SVC-03 | Service ids are unique | P1 | none | Inspect the list | No duplicate `id` | `tests/catalog/services.spec.ts` |
| SVC-04 | A disabled provider shows `status: unavailable` | P2 | a provider disabled in the dashboard | GET `/services` | That service's `status == "unavailable"` | — (needs dashboard access to toggle a provider) |

### 2.2 Content — `GET /content/{service}/{id}` and `GET /content/{service}/free/{id}/play`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| CNT-01 | Full details of a live free title | P0 | at least one free title on the dashboard | GET `/content/{service}/{id}` | 200; matches `contentDetails`; `id`/`service`/`kind` match the source card | `tests/catalog/content.spec.ts` |
| CNT-02 | Anonymous-client fields are fixed | P1 | same as CNT-01 | Inspect the body | `favorite == false`; `trailers == []`; `images.logo == null`; `progress` is a zeroed placeholder | `tests/catalog/content.spec.ts` |
| CNT-03 | Series episodes grouped into seasons | P1 | discovered title is a series | Inspect `seasons` | `episode_count` matches `episodes.length`; episode `number` is sequential from 1 per season | `tests/catalog/content.spec.ts` |
| CNT-04 | Unknown id in a known service | P0 | none | GET `/content/mediateka/does-not-exist` | 404; `error` schema | `tests/catalog/content.spec.ts` |
| CNT-05 | Service outside the documented enum | P1 | none | GET `/content/not-a-real-service/{id}` | 404, same as CNT-04 | `tests/catalog/content.spec.ts` |
| CNT-06 | Title not released in caller's country | P1 | a client IP outside the title's release countries | GET `/content/{service}/{id}` | 403; `error` schema | — (needs a non-default-country client, can't control from here) |
| CNT-07 | Disabled title | P2 | a title disabled in the dashboard | GET `/content/{service}/{id}` | 404 (same as an unknown id — API doesn't distinguish) | — (needs dashboard access) |
| CNT-08 | Play a free title/episode | P0 | discovered title/episode is free | GET `/content/{service}/free/{id}/play` | 200; `playbackStream` schema | `tests/catalog/content.spec.ts` |
| CNT-09 | Play a non-free title | P1 | discovered title is not free | Same call | 403; `error` schema | `tests/catalog/content.spec.ts` |
| CNT-10 | Play an unknown id | P0 | none | GET `/content/mediateka/free/does-not-exist/play` | 404 | `tests/catalog/content.spec.ts` |
| CNT-11 | `premierone` movie has no free stream | P2 | a premierone movie marked free at the title level | Play it | Per docs, premierone serves episodes only from a fixed CDN path; a movie has no free stream at all — confirm the actual response | `tests/catalog/content.spec.ts` (opportunistic — skips if no premierone movie is live) |
| CNT-12 | Stream URL is signed per request | P2 | a free title | Call play twice | The two `url` values differ (fresh ticket each time) | `tests/catalog/content.spec.ts` |
| CNT-13 | Response is cached ~5 min, refreshed on dashboard edit | P2 | dashboard access | Edit the title, re-fetch within/after the cache window | Response reflects the edit only after the cache window, or immediately (docs say refreshed on edit) | — (needs dashboard access + timing control) |
| CNT-14 | **BUG:** a title with episodes is labeled `kind: movie` | P1 | a premierone title with a season-less synthetic episode | GET its details | Docs: `kind` is `series` whenever a title carries episodes — but this one reports `movie`. Pinned to the current (wrong) value so a fix flips this test | `tests/catalog/content.spec.ts` — pinned regression, see `premierone/246066` |

### 2.3 Radio — `GET /pages/radio`, `GET /pages/radio/channel-group`, `GET /channels/{channel}/play`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| RADIO-01 | Radio page layout | P0 | none | GET `/pages/radio` | 200; `page` schema; exactly one `channel_group` item pointing at `/pages/radio/channel-group` | `tests/interface/pages.spec.ts` |
| RADIO-02 | Channel-group block | P0 | none | GET `/pages/radio/channel-group` | 200; `radioGroupBlock` schema; `count == items.length` | `tests/catalog/radio.spec.ts` |
| RADIO-03 | `play_url` present iff `playable` | P1 | none | Inspect every station | `playable: true` ⇒ has `play_url`; otherwise no `play_url` field | `tests/catalog/radio.spec.ts` |
| RADIO-04 | No favorites without an account | P2 | none | Inspect every station | `favorite == false` | `tests/catalog/radio.spec.ts` |
| RADIO-05 | Page and block agree on id/count | P2 | none | Compare `/pages/radio` item vs `/pages/radio/channel-group` | Same `id`, same `count` | `tests/interface/blocks.spec.ts` |
| RADIO-06 | Play a free station | P0 | at least one free station | GET `/channels/{id}/play` | 200; `channelStream` schema; `url` starts with `https://` | `tests/catalog/radio.spec.ts` |
| RADIO-07 | Play an unknown channel | P0 | none | GET `/channels/does-not-exist/play` | 404 | `tests/catalog/radio.spec.ts` |
| RADIO-08 | Play a listed but non-free station | P1 | at least one non-free station | Same call on its id | 404 (API doesn't distinguish "not free" from "unknown" here) | `tests/catalog/radio.spec.ts` |
| RADIO-09 | Stream URL is signed per request | P2 | a free station | Call play twice | The two `url` values differ | `tests/catalog/radio.spec.ts` |

### 2.4 TV channels and guide — `GET /channels`, `GET /channels/{channel}/play` (TV), `GET /channels/{channel}/epg`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| TVCH-01 | Flat channel list | P0 | none | GET `/channels` | 200; `channelsList` schema; `count == items.length`; ids unique; rate-limit, cache and CORS headers | `tests/catalog/tv.spec.ts` |
| TVCH-02 | `group_id` names a page group | P1 | none | Compare `/channels` with `/pages/tv` | Every `group_id` is a block id of `/pages/tv` and is never `1` (the virtual free group) | `tests/catalog/tv.spec.ts` |
| TVCH-03 | Order is the TV page order | P1 | none | Compare `/channels` with the groups of `/pages/tv` | Same channel ids in the same order: by group, then by position | `tests/catalog/tv.spec.ts` |
| TVCH-04 | An item is the group card plus `group_id` | P1 | none | Compare each item with its card in `/pages/tv/channel-groups/{id}` | Equal, except for `group_id` and the missing `current_program` | `tests/catalog/tv.spec.ts` |
| TVCH-05 | `play_url` iff playable; no `favorite_url` | P1 | none | Inspect every item | `play_url == /free/v4/channels/{id}/play` when `playable`, absent otherwise; `favorite == false`; `kind == "channel"` | `tests/catalog/tv.spec.ts` |
| TVCH-06 | No radio stations in the list | P2 | none | Compare with `/pages/radio/channel-group` | No station id is listed | `tests/catalog/tv.spec.ts` |
| TVPLAY-01 | Play a free TV channel | P0 | a free TV channel | GET `/channels/{id}/play` | 200; `channelStream` schema; `https://` URL whose path is `/hls/{id}/index.m3u8` | `tests/catalog/tv.spec.ts` |
| TVPLAY-02 | Play a channel by subscription | P1 | a non-free TV channel | GET `/channels/{id}/play` | 404; `error` schema | `tests/catalog/tv.spec.ts` |
| EPG-01 | Guide of the default window | P0 | a free channel with a guide | GET `/channels/{id}/epg` | 200; `channelGuide` schema (see EPG-04); `count == items.length`; programmes in time order, starting between now − 14 days and now + 3 days | `tests/catalog/tv.spec.ts` |
| EPG-02 | The guide names the channel as the list does | P1 | a free channel with a guide | Compare `channel` with the item of `/channels` | Same id, title, logo, `playable`, `capabilities`, `access`, `epg_url`, `play_url`; `favorite == false` | `tests/catalog/tv.spec.ts` |
| EPG-03 | No programme plays | P1 | a free channel with a guide | Inspect every programme | `playable == false`; no `play_url` | `tests/catalog/tv.spec.ts` |
| EPG-04 | Programmes carry `teleteka: false` (known API bug) | P1 | a free channel with a guide | Inspect every programme | **Spec says** the programme has no `teleteka` and the schema is closed; **the API sends** `teleteka: false`, so the guide fails the `guideProgramme` schema. Pinned; other guide tests drop the key before validating | `tests/catalog/tv.spec.ts` |
| EPG-05 | A channel by subscription has a guide | P1 | a non-free channel with a guide | GET `/channels/{id}/epg` | 200; `channelGuide` schema; `channel.playable == false`, no `play_url` | `tests/catalog/tv.spec.ts` |
| EPG-06 | `from` / `to` narrow the window | P1 | a free channel with programmes in the last 3 hours | GET `/channels/{id}/epg?from=now−3h&to=now` | Every programme starts inside the window | `tests/catalog/tv.spec.ts` |
| EPG-07 | A wider window is clamped | P1 | a free channel with a guide | `from = now − 60 days`, `to = now + 60 days` | 200; every programme starts between now − 14 days and now + 8 days | `tests/catalog/tv.spec.ts` |
| EPG-08 | A window wholly outside the limits (known API bug) | P2 | a free channel with a guide | `from`/`to` 30…20 days back, then 20…30 days ahead | **Documented:** clamped, so nothing starts there. **Observed:** the whole guide comes back (bounds beyond a limit are dropped, not clamped). Pinned; to be confirmed with the developers | `tests/catalog/tv.spec.ts` |
| EPG-09 | `title_id` keeps one title | P2 | a programme with a `title_id` | `?title_id={id}` | 200; every programme has that `title_id`; not more than the full guide | `tests/catalog/tv.spec.ts` |
| EPG-10 | Non-integer `from`, `to`, `title_id` | P1 | a free channel with a guide | Each one set to `abc` | 422; `validationError` schema; `errors` has exactly that key | `tests/catalog/tv.spec.ts` |
| EPG-11 | Unknown channel | P0 | none | GET `/channels/does-not-exist/epg` | 404; `error` schema | `tests/catalog/tv.spec.ts` |
| EPG-12 | A radio station has no guide | P1 | none | GET `/channels/{station}/epg` | 404 | `tests/catalog/tv.spec.ts` |
| EPG-13 | A TV channel without an EPG channel | P2 | a channel without `epg_url` (none right now) | GET `/channels/{id}/epg` | 404 | `tests/catalog/tv.spec.ts` |

## 3. Interface

### 3.1 Pages — `GET /pages/{slug}`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| PAGE-01 | Dashboard page layout | P0 | none | GET `/pages/dashboard` | 200; `page` schema; every item's `block_url` is `/free/v4/pages/dashboard/blocks/{id}` | `tests/interface/pages.spec.ts` |
| PAGE-02 | `details` page exists in every install | P1 | none | GET `/pages/details` | 200; `slug == "details"` | `tests/interface/pages.spec.ts` |
| PAGE-03 | Unknown slug | P0 | none | GET `/pages/does-not-exist` | 404; `error` schema | `tests/interface/pages.spec.ts` |
| PAGE-04 | `radio` slug is reserved | P2 | dashboard access | Try to create a dashboard page that slugifies to `radio` | Dashboard refuses to create it | — (needs dashboard access) |
| PAGE-05 | Layout carries no per-client item count | P2 | none | Inspect a dashboard `blockSummary` item | No `count` field (unlike the radio page's item, which has one) | `tests/interface/pages.spec.ts` |

### 3.2 Blocks — `GET /pages/{slug}/blocks/{id}`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| BLK-01 | Every dashboard block matches its declared shape | P0 | none | GET each block listed by `/pages/dashboard` | 200; `block` schema; title-type blocks' items have `details_url`/`playable`; `images` items have `image`/`link`; `promo` has empty `items` | `tests/interface/blocks.spec.ts` |
| BLK-02 | A block resolves the same way under any slug | P1 | at least one dashboard block | GET the same block id under `dashboard` and under `details` | Same status; if 200, identical body | `tests/interface/blocks.spec.ts` |
| BLK-03 | Well-formed but unknown block id | P0 | none | GET a block with a random valid-UUID id | 404; `error` schema | `tests/interface/blocks.spec.ts` |
| BLK-04 | Malformed (non-UUID) block id | P1 | none | GET a block with a non-UUID id | **500** — known live-API bug, not the documented 404 (regression pin, not a spec expectation) | `tests/interface/blocks.spec.ts` |
| BLK-05 | Unknown page slug, valid block id | P1 | at least one dashboard block | GET that block under a random nonexistent slug | 404 | `tests/interface/blocks.spec.ts` |
| BLK-06 | `numeric` block posters carry `badge_num=topN` | P2 | a live `numeric`/`counter` block | Inspect a poster URL's query string | Contains `badge_num=` | `tests/interface/blocks.spec.ts` (opportunistic — skips if no numeric block is live) |
| BLK-07 | `slider` posters are never decorated | P2 | a live `slider` block | Inspect a poster URL | No `badge`/`logo` query params, only resize | `tests/interface/blocks.spec.ts` |
| BLK-08 | `promo` block's `block_data` only has set fields | P2 | a live `promo` block | Inspect `block_data` | Only the fields the dashboard actually set are present | `tests/interface/blocks.spec.ts` (opportunistic — skips if no promo block is live) |
| BLK-09 | Titles not released in caller's country are dropped and not counted | P2 | a title restricted from the caller's country | Fetch a block containing it | Title absent from `items`; `count` excludes it | — (geo-dependent) |

### 3.3 TV page and channel groups — `GET /pages/tv`, `GET /pages/tv/channel-groups/{id}`

| ID | Title | Prio | Preconditions | Steps | Expected result | Automated |
|----|-------|------|----------------|-------|------------------|-----------|
| TVPG-01 | TV page layout | P0 | none | GET `/pages/tv` | 200; `page` schema; slug `tv`; the first item is the free group `1`; ids unique; rate-limit, cache and CORS headers | `tests/interface/tv.spec.ts` |
| TVPG-02 | Every block links to its group | P1 | none | Inspect the items | `type == channel_group`; `block_url == /free/v4/pages/tv/channel-groups/{id}` | `tests/interface/tv.spec.ts` |
| TVPG-03 | A group without channels is left out | P2 | none | Inspect `count` of every item | Greater than 0 | `tests/interface/tv.spec.ts` |
| TVGRP-01 | Each group matches the page entry | P0 | none | GET `/pages/tv/channel-groups/{id}` for each item | 200; `channelGroupBlock` schema; `id`, `title`, `count`, `protected` equal the page item; `items.length == count` | `tests/interface/tv.spec.ts` |
| TVGRP-02 | Headers | P1 | none | GET a group | Rate-limit, `Cache-Control: no-cache, private`, CORS | `tests/interface/tv.spec.ts` |
| TVGRP-03 | `protected` follows the channels | P2 | none | Inspect every group | `protected` is true exactly when a channel has `access.protected` | `tests/interface/tv.spec.ts` |
| TVGRP-04 | `play_url` iff playable; no `favorite_url` | P1 | none | Inspect every channel | `play_url == /free/v4/channels/{id}/play` when `playable`, absent otherwise; `favorite == false`; `kind == "channel"` | `tests/interface/tv.spec.ts` |
| TVGRP-05 | `epg_url` and `current_program` come together | P1 | none | Inspect every channel | Both present (`epg_url == /free/v4/channels/{id}/epg`) or neither | `tests/interface/tv.spec.ts` |
| TVGRP-06 | The free group is the playable channels | P0 | none | Compare group `1` with the others | Same ids; every channel of group `1` is playable | `tests/interface/tv.spec.ts` |
| TVGRP-07 | A channel is in one group | P2 | none | Collect ids of the groups other than `1` | No id twice | `tests/interface/tv.spec.ts` |
| TVGRP-08 | `current_program` is on air now | P1 | a free channel with a programme on air | GET group `1`, then `/servertime` | `currentProgram` schema; `starts_at ≤ servertime ≤ ends_at` (10 s margin) | `tests/interface/tv.spec.ts` |
| TVGRP-09 | Unknown group | P0 | none | GET `/pages/tv/channel-groups/999999` | 404; `error` schema | `tests/interface/tv.spec.ts` |
| TVGRP-10 | Id that is not a positive integer | P2 | none | GET with `0`, `-1`, `abc` | 404 | `tests/interface/tv.spec.ts` |

## 4. Cross-cutting

| ID | Title | Prio | Steps | Expected result | Automated |
|----|-------|------|-------|------------------|-----------|
| GEN-01 | Rate-limit headers on every response | P1 | Any request | `X-RateLimit-Limit` and `X-RateLimit-Remaining` present, numeric, limit > 0 | Spot-checked on the primary test of every endpoint |
| GEN-02 | Cache-Control / no ETag | P2 | Any cached-response endpoint (pages, blocks, services, content, radio) | `Cache-Control: no-cache, private`; no `ETag` | Spot-checked on the primary test of every endpoint |
| GEN-03 | CORS header present | P2 | Any request (no `Origin` header sent) | `Access-Control-Allow-Origin` present | Spot-checked on the primary test of every endpoint. The cross-origin variant (a request carrying `Origin`) isn't sent |
| GEN-04 | Error body shape | P1 | Any documented error case | `{message: string}` (or `{message, errors}` for 422) in the server's locale | Covered per-endpoint wherever a 4xx/5xx is tested |
| GEN-05 | No authentication anywhere | P1 | Any endpoint, no cookies/tokens sent | Succeeds or fails per its own documented logic, never a 401 | Implicit — no test ever sends credentials |
| GEN-06 | 429 on exceeding the rate limit | P2 | Burst >900 req/min from one IP | 429; `error` schema; `Retry-After` + `X-RateLimit-Reset` present | — (deliberately excluded, see README) |

## Remaining gaps

Not gaps in effort — each needs something this black-box test position doesn't have:

- **Geo/IP control** (CNT-06, BLK-09): need a client whose IP resolves to a country the
  title isn't released in. Would need a proxy/VPN into a specific country; not attempted.
- **Dashboard/CMS access** (SVC-04, CNT-07, CNT-13, PAGE-04): need to toggle a provider,
  disable a title, edit a title and observe the cache, or attempt a colliding page slug —
  all editor-side actions with no equivalent read-only API call.
- **Deliberately excluded** (LOGIN-13, GEN-06): triggering a real 429 means bursting past
  900 req/min on production, which the rest of the suite (and anyone else behind the same
  IP) shares. Not done without an explicit go-ahead — see README "Notes on scope".

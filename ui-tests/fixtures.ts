import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { assertValidUiBaseUrl } from '../src/config';

/**
 * The label of the watch control: "Смотреть" (watch). Shared so the dashboard's
 * readiness wait and every spec asserting on it test the exact same label, not two
 * copies that could silently drift apart if the UI copy ever changes. A title
 * someone has started shows "Продолжить: HH:MM" instead, but an anonymous visitor
 * has no progress, so that state never comes up here.
 */
export const WATCH_BUTTON_NAME = /^Смотреть/;

/**
 * Hovers a top-nav dropdown item (Видеотека/Радио/Телевидение/...) to open it.
 * Scoped to `header .item.dropdown-icon` rather than a plain text locator: a
 * hidden, unrelated popover elsewhere on the page can contain the exact same
 * label text (confirmed live for "Радио", inside the "Телевидение" dropdown's
 * own channel-category list) — a strict-mode violation without this scope.
 * Matched exactly but whitespace-tolerant: a nav item's real textContent has
 * surrounding spaces (confirmed live, `" Радио "`), which a bare `^label$`
 * misses, while a plain substring match would also hit any future item whose
 * label merely contains this one.
 */
export async function hoverNavDropdown(page: Page, label: string): Promise<void> {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page.locator('header .item.dropdown-icon', { hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).hover();
}

/**
 * The title-details banner (movie or series at /home/itm, or a
 * station's /radio/{id} page — same banner component throughout): heading,
 * tags, description, ratings, buttons, back button.
 */
export function titleBanner(page: Page): Locator {
  return page.locator('.banner__info__content');
}

/**
 * The details page's watch control: «Смотреть», a link to /watch/ in client 4.0 (it
 * was a button before, hence the `button` alternative).
 */
export function watchControl(page: Page): Locator {
  return titleBanner(page).locator('a.main-button, button.main-button').filter({ hasText: WATCH_BUTTON_NAME });
}

/**
 * The banner's own heading. `.title` alone is far too generic to use directly —
 * it's reused by nav category tabs and by every dropdown popover row, including
 * hidden ones already in the DOM (confirmed live: 32 matches on one details
 * page without the banner scope).
 */
export function titleHeading(page: Page): Locator {
  return titleBanner(page).locator('.title');
}

/** Every radio station link — the "Радио" nav dropdown's entries and the station page's own list. */
export function radioStationLinks(page: Page): Locator {
  return page.locator('a[href^="/radio/"]');
}

/**
 * Shared base for browser UI tests. The web client opens anonymously on the Free
 * API (header «Войти», no search, no «Избранное», every video library locked), so
 * these tests run with no login and no saved session. `goto('/home')` is an auto
 * fixture so every spec starts on a dashboard that has really loaded.
 *
 * It waits for real hero-slider content before returning: the SPA shell (nav bar
 * included) loads before its data does, so a test that runs right after `goto()` —
 * even after the nav bar appears — can still catch the dashboard mid-skeleton
 * (confirmed via a trace: nav visible, but 0 headings and no slider counter yet,
 * both still shimmer placeholders).
 */
export const test = base.extend<{ dashboardHome: void }>({
  dashboardHome: [
    async ({ page }, use) => {
      assertValidUiBaseUrl();
      // A consentmanager.net cookie banner slides up over the bottom ~260px of
      // the page right after load and intercepts every click there (tabs, the
      // radio play button). Whenever it's visible before an action, this
      // dismisses it with "Отклонить все" (reject all), however late it appears.
      // `.cmpboxbtnno` is the CMP's own class for that button, independent of the
      // banner's language.
      await page.addLocatorHandler(page.locator('#cmpbox'), async (banner) => {
        await banner.locator('.cmpboxbtnno').click();
      });
      await page.goto('/home');
      await page.getByRole('button', { name: WATCH_BUTTON_NAME }).first().waitFor();
      // A cookie-less visit must come up as a guest: a header with «Войти» is
      // the client running on the Free API, which is what this suite is about.
      await expect(page.locator('header').getByRole('link', { name: 'Войти' }), 'the client did not open anonymously').toBeVisible();
      await use();
    },
    { auto: true },
  ],
});

/**
 * Clicks a service's entry in the "Видеотека" menu. For an anonymous visitor every
 * entry is locked (`popover__row--disabled`, a padlock icon, no link): the click
 * does not open `/vod/{service}`, it opens a "доступна в подписке" dialog instead.
 * Entries are told apart by their visible name, as there is no href to go by.
 */
export async function clickLockedCatalog(page: Page, name: string): Promise<void> {
  await hoverNavDropdown(page, 'Видеотека');
  await page
    .locator('header .popover__row--disabled')
    .filter({ has: page.locator('.title', { hasText: new RegExp(`^\\s*${name}\\s*$`) }) })
    .click();
}

/** How long one dashboard row may take to replace its placeholders with cards. */
const ROW_LOAD_TIMEOUT = 20_000;

/**
 * The first card of a row that is actually on screen. A row is a looping carousel:
 * its DOM starts with copies of the last cards, parked thousands of pixels left of
 * the row (confirmed live: x = -5152), so `.first()` is a card nobody can click.
 */
async function cardInView(row: Locator, cards: Locator): Promise<Locator> {
  const rowBox = (await row.boundingBox())!;
  for (const card of await cards.all()) {
    const box = await card.boundingBox();
    const middle = box ? box.x + box.width / 2 : NaN;
    if (middle >= rowBox.x && middle <= rowBox.x + rowBox.width) return card;
  }
  throw new Error('A dashboard row has title cards, but none of them is on screen.');
}

/**
 * The dashboard's first title card: a real `<a href="/home/itm?...">` link to a
 * details page (unlike the hero slider's own slides, which are plain buttons
 * with no href). Rows only load their cards once scrolled near the viewport
 * (confirmed live: 20 card links on load, 30 after scrolling one row into view),
 * and the first title row can sit below the fold, e.g. under the "Продолжить
 * просмотр" row.
 *
 * Walks the rows top-down and takes the first card of the first row that has
 * title cards, rather than the page's first card link. With lazy loading, a
 * lower row can load before a higher one, e.g. the "Жанры" row. Its cards are
 * genre collections ("Комедии"), not titles: no cast, no trailers. Each row is
 * waited on until it has settled (a title card, or none of its loading
 * placeholders left: checked live, a loading row shows `.animation--shine`
 * placeholders and no cards). A slow row is therefore never skipped for a
 * faster one below it.
 */
export async function firstTitleCard(page: Page): Promise<Locator> {
  const rows = page.locator('.video-slider');
  await rows.first().waitFor();
  for (const row of (await rows.all()).slice(0, 5)) {
    const cards = row.locator('a.video-item__link[href^="/home/itm"]');
    const placeholder = row.locator('.animation--shine').first();
    await row.scrollIntoViewIfNeeded();
    const rowState = async () =>
      (await cards.count()) > 0 ? 'has titles' : (await placeholder.count()) > 0 ? 'loading' : 'no titles';
    // A still-loading row gets its own budget on top of the test's: otherwise
    // the 30 s test timeout (partly spent on the dashboard itself) usually fires
    // first and hides this clearer "row still loading" failure.
    if ((await rowState()) === 'loading') test.info().setTimeout(test.info().timeout + ROW_LOAD_TIMEOUT);
    await expect.poll(rowState, { message: 'dashboard row still loading', timeout: ROW_LOAD_TIMEOUT }).not.toBe('loading');
    if ((await cards.count()) > 0) return await cardInView(row, cards);
  }
  throw new Error('None of the first 5 dashboard rows has title cards.');
}

/**
 * Opens the first title's details page (/home/itm?itm=...&path=...) via an
 * in-app click on a real card link. The click needs to be a real, trusted
 * event: a script-dispatched click on the same element is silently ignored by
 * the SPA's router (confirmed live). Call after `dashboardHome`.
 */
export async function openFirstTitleDetails(page: Page): Promise<void> {
  await (await firstTitleCard(page)).click();
  await page.waitForURL(/\/home\/itm/);
}

/**
 * Opens the first station's page (/radio/{id}) via the "Радио" nav dropdown —
 * same real-link, real-click shape as `openCatalog`/`openFirstTitleDetails`.
 */
export async function openFirstRadioStation(page: Page): Promise<void> {
  await hoverNavDropdown(page, 'Радио');
  const link = radioStationLinks(page).first();
  await link.waitFor();
  await link.click();
  await page.waitForURL(/\/radio\//);
}

export { expect };

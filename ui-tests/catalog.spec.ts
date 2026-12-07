import { test, expect, clickLockedCatalog } from './fixtures';

/**
 * Coverage for the "Видеотека" menu as an anonymous visitor sees it. The Free API has
 * no catalog pages, so the client lists the video libraries but keeps every one of
 * them locked: a click opens an offer to subscribe instead of `/vod/{service}`.
 * Checked on a few differently branded services rather than the whole menu.
 */
const SERVICES = ['START', 'Wink', 'PREMIER'] as const;

for (const name of SERVICES) {
  test(`${name} catalog is locked behind a subscription`, async ({ page }) => {
    await clickLockedCatalog(page, name);

    await expect(page.getByText('Видеотека доступна в подписке').first()).toBeVisible();
    await expect(page.getByText('Оформить подписку').first()).toBeVisible();
    // The click is answered by the dialog, not by a page.
    expect(new URL(page.url()).pathname).toBe('/home');
  });
}

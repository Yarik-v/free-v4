import { test, expect, hoverNavDropdown } from './fixtures';

/**
 * Coverage for the top navigation of the anonymous client: the "Телевидение" menu and
 * what a guest does not get (search, favorites).
 */
test.describe('navigation', () => {
  test('Телевидение dropdown lists real channel categories', async ({ page }) => {
    // Out of scope beyond this: the categories here are mostly paid channel
    // groups (see the plan) — this only confirms the dropdown itself is real
    // and populated, the same light check already done for Видеотека/Радио.
    await hoverNavDropdown(page, 'Телевидение');

    const categories = page.locator('a[href^="/tv/group/"]');
    await expect(categories.first()).toBeVisible();
    expect(await categories.count()).toBeGreaterThan(0);
  });

  test('a guest has no search and no favorites, only the login link', async ({ page }) => {
    // The Free API has neither, so the client leaves them out of the header.
    await expect(page.getByPlaceholder('Поиск')).toHaveCount(0);
    await expect(page.locator('header').getByRole('link', { name: 'Избранное' })).toHaveCount(0);
    await expect(page.locator('header').getByRole('link', { name: 'Войти' })).toBeVisible();
  });
});

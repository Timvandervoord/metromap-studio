/** @fileoverview Messages, dialogs and links of the interface: the bugs B13 to B19 stay fixed. */
import { test, expect, drawLineWithStation, logIn, openEditor, saveNewMap, settle } from './helpers.js';

test('B13: a station without a link does nothing on a shared map', async ({ page }) => {
  await logIn(page, 'b13@example.com');
  await drawLineWithStation(page);
  await saveNewMap(page, 'No link');
  await page.click('#btn-share');
  await expect(page.locator('#share-url-input')).toHaveValue(/shared/);
  const address = await page.locator('#share-url-input').inputValue();
  await page.goto(new URL(new URL(address).pathname, page.url()).href);
  await settle(page);
  const shared = page.url();
  await page.locator('a.stationLink').first().dispatchEvent('click');
  await page.waitForTimeout(500);
  expect(page.url()).toBe(shared);
});

test('B14: Escape closes the delete confirmation, then the window behind it', async ({ page }) => {
  await logIn(page, 'b14@example.com');
  await saveNewMap(page, 'Keep');
  await page.click('#btn-my-maps');
  await page.locator('.btn-delete-map').first().click();
  await expect(page.locator('#deleteMapModal')).toHaveClass(/show/);
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await expect(page.locator('#deleteMapModal')).toBeHidden();
  await expect(page.locator('#dashboardModal')).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await expect(page.locator('#dashboardModal')).toBeHidden();
});

test('B15: the message after saving is Dutch in the Dutch interface', async ({ page }) => {
  await logIn(page, 'b15@example.com');
  await saveNewMap(page, 'Kaart');
  await expect(page.locator('.mm-toast-success', { hasText: 'Kaart opgeslagen' })).toBeVisible();
  await page.click('#btn-my-maps');
  await expect(page.locator('#dashboardModal')).toContainText('1 kaart');
});

test.describe('B15: login errors', () => {
  test('follow the interface language', async ({ page }) => {
    await page.route('**/api/auth/login', (route) => route.fulfill({
      status: 200, json: { success: true },
    }));
    let answer: { status: number; json: object } = { status: 200, json: {} };
    await page.route('**/api/auth/verify', (route) => route.fulfill(answer));
    await openEditor(page);
    await page.click('#btn-save');
    await expect(page.locator('#login-email')).toHaveAttribute('placeholder', 'E-mailadres');
    await page.fill('#login-email', 'b15-error@example.com');
    await page.click('#login-submit-email');
    await page.fill('#login-code', '000000');
    for (const [json, text] of [
      [{ error: 'Invalid', code: 'invalid_code' }, 'Deze code klopt niet'],
      [{ error: 'Too many', code: 'too_many_attempts', params: { minutes: 15 } }, 'over 15 min.'],
      [{ error: 'Only', code: 'email_domain', params: { domains: 'a.nl' } }, 'e-mailadressen van: a.nl'],
      [{ error: 'Something new' }, 'Inloggen is niet gelukt. Probeer het opnieuw. (Something new)'],
    ] as const) {
      answer = { status: 401, json };
      await page.click('#login-submit-code');
      await expect(page.locator('#login-code-error')).toContainText(text);
    }
  });
  test.use({ allowedErrors: [/http 401: .*auth.verify/] });
});

test.describe('a refused save', () => {
  test.use({ allowedErrors: [/http 40[34]: .*api.maps/] });
  test('says what to do', async ({ page }) => {
    await logIn(page, 'refused@example.com');
    const id = await saveNewMap(page, 'Refused');
    const error = page.locator('.mm-toast-error');
    const token = await page.evaluate(() => (window as any).__CSRF_TOKEN__);
    await page.evaluate(() => { (window as any).__CSRF_TOKEN__ = 'expired'; });
    await page.click('#btn-save');
    await expect(error.filter({ hasText: 'Je sessie is verlopen' })).toBeVisible();
    await page.click('#btn-share');
    await expect(error.filter({ hasText: 'Je sessie is verlopen' })).toHaveCount(2);
    await page.evaluate(async ([mapId, csrf]) => {
      (window as any).__CSRF_TOKEN__ = csrf;
      await fetch(`/public/api/maps/${mapId}`, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf! } });
    }, [id, token]);
    await page.click('#btn-save');
    await expect(error.filter({ hasText: 'Deze kaart bestaat niet meer' })).toBeVisible();
  });
});

test('B17 and B19: a dialog is not covered by the message or tooltip of the page behind it', async ({ page }) => {
  await openEditor(page);
  await drawLineWithStation(page);
  await page.click('#metrolineEditBtn');
  await expect(page.locator('#metrolineLegendModal')).toBeVisible();
  await page.click('#metroline-save-confirm');
  await expect(page.locator('#metrolineLegendModal')).toBeHidden();
  await expect(page.locator('.mm-toast')).toHaveCount(1);
  await page.hover('#legendEditBtn');
  await expect(page.locator('.tooltip.show')).toBeVisible();
  await page.click('#legendEditBtn');
  await expect(page.locator('#stationLegendModal')).toBeVisible();
  await page.waitForTimeout(400);
  // At once: both also go away by themselves after a while.
  expect(await page.locator('.mm-toast').count()).toBe(0);
  expect(await page.locator('.tooltip.show').count()).toBe(0);
});

test('B18: the islands of a shared map stay on one row at 320 pixels in German', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await logIn(page, 'b18@example.com');
  await saveNewMap(page, 'Klein');
  await page.click('#btn-share');
  await expect(page.locator('#share-url-input')).toHaveValue(/shared/);
  const address = await page.locator('#share-url-input').inputValue();
  await page.goto(new URL(new URL(address).pathname, page.url()).href);
  await settle(page);
  await page.click('#hamburgerMenuBtn');
  await page.click('[data-lang=de]');
  await page.waitForTimeout(500);
  const tops = await page.locator('.nav-island').evaluateAll((islands) => islands.map((island) => island.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);
});

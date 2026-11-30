import { expect, test } from '@playwright/test';
import { logIn, logOut } from './helpers.js';

test('PL-01: sign in through core, see My work with the Medhanta QLIMS header, and log out', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Medhanta QLIMS' })).toBeVisible();
  await logIn(page, 'op1');
  await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
  await expect(page.locator('header.bar')).toContainText('Medhanta QLIMS');
  await expect(page.locator('header.bar')).toContainText('OP1');
  await logOut(page);
});

test('PL-01: a tap or a key on the screen renews the idle session, at most once a minute', async ({ page }) => {
  await page.clock.install();
  await logIn(page, 'op1');
  await page.clock.fastForward(61_000);
  const renewal = page.waitForRequest((r) => r.url().endsWith('/api/session'));
  await page.keyboard.press('Tab');
  expect((await renewal).headers()['x-background-poll']).toBeUndefined();
});

test('PL-01: a person without a Medhanta QLIMS permission is refused at sign-in', async ({ page }) => {
  await page.goto('/login?login_hint=norole');
  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
});

test('PL-01: on a phone the tabs fold behind one Menu button; the page never runs sideways', async ({ page }) => {
  await logIn(page, 'op1');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('header.bar nav')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.locator('header.bar nav').getByRole('button', { name: 'My work', exact: true }).click();
  await expect(page.locator('header.bar nav')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
});

import { expect, test } from '@playwright/test';

test.describe('WorkSphere Critical End-to-End Flows', () => {
  test('landing page loads and navigates to login', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /WorkSphere/i })).toBeVisible();
    await page.getByRole('link', { name: /Sign in to Workspace/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByLabel(/Work email/i)).toBeVisible();
  });

  test('login form shows safe client validation error on invalid email', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/Work email/i).fill('bad-email');
    await page.getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page.getByText(/Please enter a valid work email/i)).toBeVisible();
  });

  test('authenticated dashboard, projects, and AI assistant drawer work end-to-end', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/Work email/i).fill('owner@acme.dev');
    await page.getByLabel(/Password/i).fill('WorkSphere!2026');
    await page.getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText(/Workspace Dashboard/i)).toBeVisible();

    await page.getByRole('button', { name: /AI Assistant/i }).click();
    await expect(page.getByRole('dialog', { name: /WorkSphere AI Assistant/i })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

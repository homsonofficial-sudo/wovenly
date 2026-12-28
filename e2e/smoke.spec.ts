import { expect, test } from "@playwright/test";

/**
 * Signed-out smoke tests: the public surface and the auth boundary.
 * These need no accounts, no AI quota and no database writes, so they
 * are safe to run against production.
 */

test("landing renders hero, composer and example chips", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Weave words into websites/i }),
  ).toBeVisible();
  await expect(page.getByLabel("Describe your website")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start weaving" }),
  ).toBeVisible();
});

test("example chip fills the composer", async ({ page }) => {
  await page.goto("/");
  const example = "A tourist website for Assam with packages and contact";
  await page.getByRole("button", { name: example }).click();
  await expect(page.getByLabel("Describe your website")).toHaveValue(example);
});

test("login page renders sign-in form", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByLabel(/email/i)).toBeVisible();
  await expect(page.getByLabel(/password/i)).toBeVisible();
});

test("auth forms use POST so credentials never land in the URL", async ({
  page,
}) => {
  // Regression: pre-hydration native submission defaulted to GET,
  // leaking email/password into the query string.
  for (const path of [
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
  ]) {
    await page.goto(path);
    const form = page.locator("form:has(input[name='password']), form:has(input[name='email'])").first();
    await expect(form).toHaveAttribute("method", /post/i);
  }
});

test("dashboard redirects signed-out visitors to login", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
});

test("websites page redirects signed-out visitors to login", async ({
  page,
}) => {
  await page.goto("/dashboard/websites");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fwebsites/);
});

test("ZIP export API rejects signed-out requests", async ({ request }) => {
  const response = await request.get(
    "/api/projects/00000000-0000-4000-8000-000000000000/export",
  );
  expect(response.status()).toBe(401);
});

test("unknown page shows the branded 404", async ({ page }) => {
  await page.goto("/this-page-does-not-exist");
  await expect(
    page.getByRole("heading", { name: /isn't woven yet/i }),
  ).toBeVisible();
});

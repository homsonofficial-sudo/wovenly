import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke e2e (Milestone 7). Runs against a local production server by
 * default, or any deployment via PLAYWRIGHT_BASE_URL:
 *
 *   npm run build && npm run test:e2e
 *   PLAYWRIGHT_BASE_URL=https://wovenly-gamma.vercel.app npm run test:e2e
 *
 * First run needs the browser once: npx playwright install chromium
 */
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
const isLocal = baseURL.includes("localhost") || baseURL.includes("127.0.0.1");

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: isLocal
    ? {
        command: "npm run start",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      }
    : undefined,
});

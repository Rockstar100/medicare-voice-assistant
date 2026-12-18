import { defineConfig, devices } from "@playwright/test";

const port = process.env.E2E_PORT || "3000";
// A fresh database per run, so bookings from an earlier run cannot take the slots. Workers inherit this value.
process.env.E2E_RUN ??= String(Date.now());

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  // The first reply after a cold start waits on the database and the reply writer.
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
      ],
    },
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: `npm run dev -- -p ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
    env: {
      ...process.env,
      AUTH_DEV_CODE: "123456",
      STAFF_EMAILS: "desk@e2e.test",
      DATABASE_URL: process.env.DATABASE_URL || `pglite:./data/e2e-${process.env.E2E_RUN}`,
    },
  },
});

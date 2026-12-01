import { defineConfig, devices } from "@playwright/test";

// Set PORT to run the tests alongside a dev server you already have open, e.g. PORT=5175.
const origin = `http://localhost:${process.env.PORT ?? 5174}`;

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  outputDir: "./e2e-results",
  use: {
    baseURL: origin,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The dev server hosts a single website, and every test starts by wiping and setting it up
  // again, so tests run one at a time. Running them against a dev server you already have open
  // replaces whatever website you were working on there.
  workers: 1,
  fullyParallel: false,
  webServer: {
    command: "npm run dev",
    url: `${origin}/admin`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});

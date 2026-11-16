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
  // The dev server keeps data in memory, so tests create their own uniquely named websites
  // and can safely share a server that is already running.
  webServer: {
    command: "npm run dev",
    url: `${origin}/admin`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});

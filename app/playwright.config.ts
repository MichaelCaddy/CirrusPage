import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  outputDir: "./e2e-results",
  use: {
    baseURL: "http://localhost:5174",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The dev server keeps data in memory, so tests create their own uniquely named websites
  // and can safely share a server that is already running.
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5174/admin",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});

import { defineConfig, devices } from "@playwright/test";

// End-to-end checks against the built site. The sign-up forms are enabled with a test account
// name, and every request to Buttondown is intercepted by the tests.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4322", ...devices["Desktop Chrome"], channel: "chrome" },
  webServer: {
    command: "pnpm exec astro build && pnpm exec astro preview --port 4322 --ignore-lock",
    url: "http://localhost:4322",
    env: { PUBLIC_BUTTONDOWN_USERNAME: "rivid-test" },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

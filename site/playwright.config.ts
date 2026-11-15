import { defineConfig, devices } from "@playwright/test";

// End-to-end checks against the built site. The sign-up forms are enabled with a test account
// name, and every request to Buttondown is intercepted by the tests.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4322", ...devices["Desktop Chrome"], channel: "chrome" },
  webServer: {
    // Its own output folder: a test build (with a test Buttondown account) must never land in dist/.
    command: "pnpm exec astro build --outDir dist-e2e && pnpm exec astro preview --outDir dist-e2e --port 4322 --ignore-lock",
    url: "http://localhost:4322",
    env: { PUBLIC_BUTTONDOWN_USERNAME: "rivid-test" },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

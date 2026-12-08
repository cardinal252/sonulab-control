import { defineConfig, devices } from "@playwright/test";

// End-to-end tests drive the real UI (built-in demo device) in a browser. Every test is video recorded
// (always, not only on failure) so the gestures can be reviewed by eye: `pnpm e2e` then `pnpm e2e:report`.
// Videos are written to e2e-results/<test>/video.webm and linked from the HTML report.
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e-results",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e-report" }]],
  use: {
    baseURL: "http://localhost:1420",
    video: { mode: "on", size: { width: 1280, height: 720 } },
    // A short pause between actions so the recorded videos are watchable; E2E_SLOWMO=0 turns it off.
    launchOptions: { slowMo: Number(process.env.E2E_SLOWMO ?? 80) },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 5_000,
  },
  webServer: {
    command: "pnpm dev",
    url: "http://localhost:1420",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: "desktop",
      testIgnore: /touch\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 810 }, video: { mode: "on", size: { width: 1440, height: 810 } } },
    },
    {
      // Touch: tap, double-tap, long-press and drags are sent as real touch input through the DevTools protocol.
      name: "tablet-touch",
      testMatch: /(touch|workflows|presets-midi|faceplates-models|library-live|readonly-info)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, video: { mode: "on", size: { width: 1024, height: 768 } } },
    },
    {
      name: "phone-touch",
      testMatch: /touch\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, video: { mode: "on", size: { width: 390, height: 844 } } },
    },
    {
      // Safari engine (what the iPad app's web view uses): rendering and pointer smoke checks.
      name: "webkit",
      testMatch: /(smoke|readonly-info)\.spec\.ts/,
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } },
    },
  ],
});

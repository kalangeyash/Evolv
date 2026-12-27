import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests run against the *production* static export, served under the
 * same /Evolv base path GitHub Pages uses. Build first: BASE_PATH=/Evolv pnpm build
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: "http://localhost:4173/Evolv/",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/serve-out.mjs",
    env: { BASE_PATH: "/Evolv", PORT: "4173" },
    url: "http://localhost:4173/Evolv/",
    reuseExistingServer: true,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 960 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
    // WebKit is Safari's engine; this approximates Safari and iOS but is not a real iOS device.
    { name: "webkit-desktop", use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 960 } } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 900 } } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
    // Small iPhone viewports: SE 3rd gen (375 × 667) and the 320 px first-gen SE
    // as an extreme. WebKit emulation, not real devices.
    { name: "iphone-small", use: { ...devices["iPhone SE (3rd gen)"] } },
    { name: "iphone-320", use: { ...devices["iPhone SE"] } },
    { name: "iphone", use: { ...devices["iPhone 14"] } },
  ],
});

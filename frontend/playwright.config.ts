import { defineConfig, devices } from "@playwright/test";

/**
 * Tests de bout en bout sur la pile Docker en marche (docker compose up -d) avec les comptes
 * de démonstration (docker compose exec api python -m app.cli seed-demo).
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    locale: "fr-FR",
    trace: "retain-on-failure",
    // Caméra et micro simulés (mire sans visage, bip) pour tester la surveillance sans matériel.
    launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});

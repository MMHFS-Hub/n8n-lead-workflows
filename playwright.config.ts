import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    // The postman is at every door at once.
    contextOptions: { reducedMotion: "reduce" },
    launchOptions: { executablePath: process.env["CHROME_PATH"] },
    channel: process.env["CHROME_PATH"] ? undefined : "chrome",
  },
  webServer: {
    command: "npm run build && npx vite preview page --port 4173",
    url: "http://localhost:4173",
    timeout: 120_000,
  },
});

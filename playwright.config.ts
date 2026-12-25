import { defineConfig } from "@playwright/test";

const PORT = 3100;
export const E2E_ENV = {
  DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgresql://torch:torch_dev_only@localhost:5432/torch_e2e",
  APP_BASE_URL: `http://localhost:${PORT}`,
  ASSET_ROOT: "./data/e2e-assets",
  ALLOW_MOCK_PROVIDER: "true",
  ALLOW_LIVE_PUBLISH: "false",
  LINKEDIN_CLIENT_ID: "",
  LINKEDIN_CLIENT_SECRET: "",
  LINKEDIN_API_VERSION: "",
  LINKEDIN_REDIRECT_URI: `http://localhost:${PORT}/api/connections/linkedin/callback`,
  SESSION_SECRET: "e2e-session-secret-e2e-session-secret-e2e-session-secret",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
  AI_PROVIDER: "none",
};

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /.*\.spec\.ts/,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [["list"], ["./tests/e2e/keep-failures.ts"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health/live`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: E2E_ENV,
  },
});

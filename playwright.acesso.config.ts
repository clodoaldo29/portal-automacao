import { defineConfig } from '@playwright/test';

// Login and access checks against the Worker itself (wrangler dev, local copy of the D1 database), on the build in dist/.
// Run with: npm run build && npm run test:acesso
export default defineConfig({
  testDir: 'tests/acesso',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:8787', channel: 'chrome', headless: true, viewport: { width: 1280, height: 860 } },
  webServer: {
    command: 'npx wrangler d1 migrations apply portal-automacao-acesso --local && npx wrangler dev --local --port 8787',
    url: 'http://localhost:8787/entrar',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});

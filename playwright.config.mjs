import { defineConfig } from '@playwright/test';
import { resolveChromiumExecutable } from './scripts/resolve-chromium.mjs';

const executablePath = resolveChromiumExecutable();

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1280, height: 820 },
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--enable-webgl',
        '--ignore-gpu-blocklist'
      ]
    }
  },
  webServer: {
    command: 'node scripts/serve-static.mjs demo-dist 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 15000
  }
});

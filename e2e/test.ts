import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { test as base } from '@playwright/test';

export { expect } from '@playwright/test';

const FIXTURES = resolve(import.meta.dirname, '../tests/fixtures/runtime');

/**
 * public/runtime/ is git-ignored and only exists where a collector ran.
 * Every spec serves the versioned fixtures in its place; routes a spec
 * registers itself are added later and take precedence.
 */
export const test = base.extend<{ runtimeFixtures: void }>({
  runtimeFixtures: [
    async ({ page }, use) => {
      await page.route('**/runtime/*.json', async (route) => {
        const name = basename(new URL(route.request().url()).pathname);
        try {
          const body = await readFile(resolve(FIXTURES, name), 'utf8');
          await route.fulfill({ body, contentType: 'application/json' });
        } catch {
          await route.fulfill({ status: 404 });
        }
      });
      await use();
    },
    { auto: true },
  ],
});

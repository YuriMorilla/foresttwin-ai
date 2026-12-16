import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { test as base, type Page } from '@playwright/test';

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

/** Below 768 px the filters sit behind a "Filtros" button; open them when they are hidden. */
export async function openFilters(page: Page) {
  const toggle = page.getByRole('button', { name: /^Filtros/ });
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
}

/** Below 768 px the detail panel is a bottom sheet that starts lowered; raise it. */
export async function openPanel(page: Page, title: string) {
  if ((page.viewportSize()?.width ?? 1440) >= 768) return;
  const handle = page.getByRole('button', { name: title, exact: true });
  if ((await handle.getAttribute('aria-expanded')) === 'false') await handle.click();
}

/** Lower the bottom sheet so the map underneath can be used again (no-op on wide screens). */
export async function closePanel(page: Page, title: string) {
  if ((page.viewportSize()?.width ?? 1440) >= 768) return;
  const handle = page.getByRole('button', { name: title, exact: true });
  if ((await handle.getAttribute('aria-expanded')) === 'true') await handle.click();
}

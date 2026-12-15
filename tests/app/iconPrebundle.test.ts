import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import config from '../../vite.config';

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

it('pre-bundles every icon the app imports, so the dev server never reloads mid-navigation', () => {
  const used = new Set(
    sources('src').flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/from '(@mui\/icons-material\/\w+)'/g)].map((m) => m[1]),
    ),
  );
  const included = new Set(config.optimizeDeps?.include ?? []);
  expect([...used].filter((icon) => !included.has(icon))).toEqual([]);
  expect(used.size).toBeGreaterThan(0);
});

// Copies the versioned runtime fixtures into public/runtime/ for a local demo.
// Never overwrites a snapshot a collector already published.
import { copyFile, constants, mkdir, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'tests/fixtures/runtime');
const target = resolve(root, 'public/runtime');
await mkdir(target, { recursive: true });
for (const name of await readdir(source)) {
  if (!name.endsWith('.json')) continue;
  try {
    await copyFile(resolve(source, name), resolve(target, name), constants.COPYFILE_EXCL);
    console.log(`copied ${name}`);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.log(`kept ${name} (already published)`);
  }
}

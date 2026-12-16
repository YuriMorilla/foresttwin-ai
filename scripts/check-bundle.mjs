// Fails when any JavaScript chunk loaded on first paint exceeds the budget.
// "Initial" = the HTML entry plus its static import closure in Vite's manifest;
// chunks reached only through dynamic import() (MapLibre, Monitor, Lab) are lazy.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BUDGET_BYTES = 500_000; // Vite reports kB as 1000 bytes.
const dist = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));

const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry);
if (entries.length === 0) throw new Error('No entry chunk in dist/.vite/manifest.json');

const initial = new Set();
const visit = (key) => {
  if (initial.has(key)) return;
  initial.add(key);
  for (const next of manifest[key].imports ?? []) visit(next);
};
for (const [key] of entries) visit(key);

const kb = (bytes) => `${(bytes / 1000).toFixed(2)} kB`;
const rows = [...initial].map((key) => {
  const file = manifest[key].file;
  return { file, bytes: statSync(join(dist, file)).size };
});
const lazy = Object.values(manifest)
  .filter((chunk) => chunk.file.endsWith('.js') && !rows.some((row) => row.file === chunk.file))
  .map((chunk) => ({ file: chunk.file, bytes: statSync(join(dist, chunk.file)).size }));

console.log('Initial chunks (budget 500 kB each):');
for (const row of rows) console.log(`  ${row.bytes > BUDGET_BYTES ? 'FAIL' : 'ok  '} ${kb(row.bytes).padStart(11)}  ${row.file}`);
console.log('Lazy chunks:');
for (const row of lazy) console.log(`       ${kb(row.bytes).padStart(11)}  ${row.file}`);

const over = rows.filter((row) => row.bytes > BUDGET_BYTES);
if (over.length) {
  console.error(`\n${over.length} initial chunk(s) exceed 500 kB.`);
  process.exit(1);
}

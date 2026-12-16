import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { loadUrban, parseUrbanManifest, PLANTATION_MIN_ZOOM, plantationVisibleAt } from '../../../src/features/study/urban';

const manifest = JSON.parse(readFileSync('public/study/urban.json', 'utf8'));
const geometry = readFileSync('public/study/urban.geojson');

afterEach(() => vi.unstubAllGlobals());

function serve(bytes: ArrayBuffer | string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/study/urban.json'
        ? new Response(JSON.stringify(manifest))
        : new Response(bytes),
    ),
  );
}

it('accepts the published manifest and names the five seats', () => {
  const parsed = parseUrbanManifest(manifest);
  expect(parsed.seats.map((s) => s.name)).toEqual(['Três Lagoas', 'Água Clara', 'Brasilândia', 'Selvíria', 'Inocência']);
  expect(parsed.model_input).toBe(false);
});

it('rejects a manifest that claims to be a model input or points elsewhere', () => {
  expect(() => parseUrbanManifest({ ...manifest, model_input: true })).toThrow();
  expect(() => parseUrbanManifest({ ...manifest, geometry_url: 'https://example.com/u.geojson' })).toThrow();
});

it('loads the geometry only when its bytes match the manifest hash', async () => {
  serve(geometry.buffer.slice(geometry.byteOffset, geometry.byteOffset + geometry.byteLength) as ArrayBuffer);
  const data = await loadUrban();
  expect(data.geometry.geometry.type).toMatch(/Polygon/);
  serve('{"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[]}}');
  await expect(loadUrban()).rejects.toThrow(/divergente/);
});

it('hides plantations below the legible zoom', () => {
  expect(plantationVisibleAt(PLANTATION_MIN_ZOOM - 0.1)).toBe(false);
  expect(plantationVisibleAt(PLANTATION_MIN_ZOOM)).toBe(true);
});

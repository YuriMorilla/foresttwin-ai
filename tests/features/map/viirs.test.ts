import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/runtime/firms-viirs.json';
import { parseViirs, viirsLayerNote, viirsPoints } from '../../../src/features/map/viirs';

const clone = () => structuredClone(fixture) as typeof fixture;
const AFTER = Date.parse('2026-12-15T23:40:00Z');
const FAKE_KEY = '0123456789abcdef0123456789abcdef';

describe('VIIRS (NASA FIRMS) layer', () => {
  it('accepts the collected file as unconfirmed orbital detections outside the model', () => {
    const doc = parseViirs(fixture);
    expect(doc.model_input).toBe(false);
    expect(doc.window.days).toBeLessThanOrEqual(5);
    expect(doc.detections.every((d) => d.kind === 'orbital_unconfirmed')).toBe(true);
    expect(doc.sources.map((s) => s.id)).toEqual(['firms-viirs-snpp-375m', 'firms-viirs-noaa20-375m']);
  });
  it('rejects a file that carries a key, another host or a point from an unavailable source', () => {
    const key = clone();
    key.sources[0].url = key.sources[0].url.replace('<MAP_KEY>', FAKE_KEY);
    expect(() => parseViirs(key)).toThrow();
    const host = clone();
    host.sources[0].url = 'https://example.com/api/area/csv/<MAP_KEY>/VIIRS_SNPP_NRT/0,0,1,1/5/2026-12-11';
    expect(() => parseViirs(host)).toThrow();
    const failed = clone();
    const used = failed.sources.find((s) => s.id === failed.detections[0].source_id)!;
    Object.assign(used, { status: 'unavailable', reason: 'falhou', sha256: null, rows: 0 });
    expect(() => parseViirs(failed)).toThrow();
    expect(() => parseViirs({ ...clone(), model_input: true })).toThrow();
  });
  it('keeps only the points inside the chosen period and names the satellite', () => {
    const doc = parseViirs(fixture);
    const all = viirsPoints(doc, 24 * 30, AFTER);
    expect(all).toHaveLength(doc.detections.length);
    expect(all[0].satellite).toBe('NOAA-20');
    expect(viirsPoints(doc, 1, AFTER)).toHaveLength(0);
    // A point from after "now" (a stale clock) is never shown as recent.
    expect(viirsPoints(doc, 24 * 30, Date.parse('2026-12-01T00:00:00Z'))).toHaveLength(0);
  });
  it('explains missing, failed and short-window states in words', () => {
    expect(viirsLayerNote({ state: 'missing' }, 24)).toMatch(/pnpm collect:viirs/);
    expect(viirsLayerNote({ state: 'error' }, 24)).toMatch(/Falha/);
    const doc = parseViirs(fixture);
    expect(viirsLayerNote({ state: 'ready', doc }, 24 * 30)).toMatch(/5 dias/);
    const off = clone();
    for (const s of off.sources) Object.assign(s, { status: 'unavailable', reason: 'FIRMS_MAP_KEY não definida', sha256: null, rows: 0 });
    off.detections = [];
    expect(viirsLayerNote({ state: 'ready', doc: parseViirs(off) }, 24)).toMatch(/indisponível/);
    expect(viirsLayerNote({ state: 'ready', doc }, 24)).toBeNull();
  });
});

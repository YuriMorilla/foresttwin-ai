import { describe, expect, it } from 'vitest';
import snapshot from '../../public/study/ms-2025.json';
import evaluation from '../../public/study/evaluation-2025.json';
import { parseStudyEvaluation, parseStudySnapshot } from '../../src/study/studySchema';

describe('source-backed study contract', () => {
  it('accepts the actual export with 85 unconfirmed observations and undefined budget precision', () => {
    expect(parseStudySnapshot(snapshot).detections).toHaveLength(85);
    expect(parseStudyEvaluation(evaluation).metrics.spatial_test.model.budget.precision).toBeNull();
  });
  it.each([
    ['late availability', (v: typeof snapshot) => { v.detections[0].available_at = '2099-01-01T00:00:00Z'; }],
    ['non UTC', (v: typeof snapshot) => { v.detections[0].observed_at = '2025-01-05T17:49:00-03:00'; }],
    ['invalid coordinates', (v: typeof snapshot) => { v.detections[0].latitude = 91; }],
    ['invalid polygon', (v: typeof snapshot) => { v.municipalities[0].geometry.coordinates[0][0][0] = 181; }],
    ['wrong source', (v: typeof snapshot) => { v.detections[0].source_id = 'inpe-ref-2024'; }],
    ['missing hash', (v: typeof snapshot) => { v.detections[0].asset_sha256 = ''; }],
    ['mismatched hash', (v: typeof snapshot) => { v.municipalities[0].asset_sha256 = 'a'.repeat(64); }],
    ['confirmed kind', (v: typeof snapshot) => { v.detections[0].kind = 'confirmed_fire'; }],
    ['unknown municipality', (v: typeof snapshot) => { v.detections[0].municipality_code = '5000000'; }],
    ['duplicate identity', (v: typeof snapshot) => { v.detections[1].id = v.detections[0].id; }],
    ['invalid counts', (v: typeof snapshot) => { v.audits.regional_detection_count = 0; }],
    ['non official source', (v: typeof snapshot) => { v.sources[0].url = 'https://example.com/source.zip'; }],
    ['wrong source archive', (v: typeof snapshot) => { v.sources.find((s) => s.id === 'inpe-ref-2025')!.url = v.sources.find((s) => s.id === 'inpe-ref-2024')!.url; }],
  ])('rejects %s', (_, mutate) => {
    const value = structuredClone(snapshot); mutate(value);
    expect(() => parseStudySnapshot(value)).toThrow();
  });
  it.each([
    ['range', (v: typeof evaluation) => { v.metrics.spatial_test.model.brier = 2; }],
    ['count', (v: typeof evaluation) => { v.metrics.temporal_test.model.positive_count = 99999; }],
    ['null contract', (v: typeof evaluation) => { v.metrics.spatial_test.model.budget.precision = 0 as never; }],
    ['prevalence', (v: typeof evaluation) => { v.metrics.temporal_test.model.prevalence = 0; }],
    ['interval', (v: typeof evaluation) => { v.metrics.temporal_test.model.uncertainty.pr_auc_95 = [0.8, 0.1]; }],
    ['field claim', (v: typeof evaluation) => { v.metadata.quality.field_validated = true; }],
    ['false G2', (v: typeof evaluation) => { v.conclusion.g2_passed = true; }],
    ['error table counts', (v: typeof evaluation) => { v.errors.spatial_test.model.by_month[0].positive_count = 99999; }],
    ['missing ECE', (v: typeof evaluation) => { v.metrics.spatial_test.model.calibration_ece = null as never; }],
    ['non 2025 test', (v: typeof evaluation) => { v.metadata.test_as_of_range[0] = '2024-01-01T00:00:00Z'; }],
  ])('rejects malformed evaluation %s', (_, mutate) => {
    const value = structuredClone(evaluation); mutate(value);
    expect(() => parseStudyEvaluation(value)).toThrow();
  });
});

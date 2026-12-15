import { describe, expect, it } from 'vitest';
import { calibrationInterval, failureGroups, wilson } from '../../../src/features/forecast/modelCardData';

const BINS = [
  { lower: 0, upper: 0.1, mean_probability: 0.05, observed_rate: 0.03, samples: 1000 },
  { lower: 0.1, upper: 0.2, mean_probability: 0.14, observed_rate: 0.08, samples: 400 },
  { lower: 0.2, upper: 0.3, mean_probability: 0.24, observed_rate: 0.5, samples: 4 },
  { lower: 0.3, upper: 0.4, mean_probability: null, observed_rate: null, samples: 0 },
];

describe('Wilson interval', () => {
  it('matches a hand-computed 95% interval', () => {
    const [low, high] = wilson(30, 1000);
    expect(low).toBeCloseTo(0.0211, 3);
    expect(high).toBeCloseTo(0.0425, 3);
  });

  it('stays inside [0, 1] at the edges', () => {
    expect(wilson(0, 50)[0]).toBe(0);
    expect(wilson(50, 50)[1]).toBeCloseTo(1, 10);
  });
});

describe('calibration interval for a live probability', () => {
  it('uses the test-year bin that holds the probability', () => {
    const interval = calibrationInterval(0.15, BINS);
    expect(interval).toMatchObject({ lower: 0.1, upper: 0.2, samples: 400, observed: 0.08 });
    expect(interval!.low).toBeLessThan(0.08);
    expect(interval!.high).toBeGreaterThan(0.08);
  });

  it('refuses bins with too few cases or no cases', () => {
    expect(calibrationInterval(0.25, BINS)).toBeNull();
    expect(calibrationInterval(0.35, BINS)).toBeNull();
    expect(calibrationInterval(null, BINS)).toBeNull();
  });

  it('puts exactly 1 in the last bin', () => {
    const last = [{ lower: 0.9, upper: 1, mean_probability: 0.95, observed_rate: 0.9, samples: 100 }];
    expect(calibrationInterval(1, last)).not.toBeNull();
  });
});

describe('where the model fails', () => {
  it('lists groups with detections the threshold mostly missed', () => {
    const groups = [
      { group: 'municipality_code', value: '5004403', positives: 336, recall: 0.02, ap: 0.05, precision: 0.02 },
      { group: 'municipality_code', value: '5000203', positives: 576, recall: 0.88, ap: 0.19, precision: 0.13 },
      { group: 'month', value: 8, positives: 216, recall: 0, ap: 0.05, precision: 0 },
      { group: 'month', value: 4, positives: 0, recall: null, ap: null, precision: 0 },
    ];
    expect(failureGroups(groups).map((g) => g.label)).toEqual(['Inocência', 'agosto']);
  });
});

import { expect, it } from 'vitest';
import { toMapColor } from '../../src/app/themeMode';

it('converts CSS Color 4 srgb serialisations, which MapLibre rejects, to rgb()', () => {
  expect(toMapColor('color(srgb 0.375294 0.566275 0.479216)')).toBe('rgb(96, 144, 122)');
  expect(toMapColor('color(srgb 1 0 0.5 / 0.4)')).toBe('rgba(255, 0, 128, 0.4)');
});

it('keeps colors MapLibre already parses and falls back on unknown spaces', () => {
  expect(toMapColor('#1f6f4a')).toBe('#1f6f4a');
  expect(toMapColor('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)');
  expect(toMapColor('color(display-p3 1 0 0)', 'transparent')).toBe('transparent');
  expect(toMapColor('', 'transparent')).toBe('transparent');
});

import { describe, expect, it } from 'vitest';
import proj4 from 'proj4';
import { createDemoScenario } from '../../src/demo/scenario';

const utm23South = '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs +type=crs';

describe('demo plot geometry', () => {
  it('stores the projected EPSG:32723 polygon area in square metres', () => {
    const scenario = createDemoScenario();
    for (const plot of scenario.plots) {
      const ring = plot.geometry.coordinates[0];
      const projected = ring.map((position) => proj4('EPSG:4326', utm23South, position));
      let twiceArea = 0;
      for (let index = 0; index < projected.length - 1; index += 1) {
        twiceArea += projected[index][0] * projected[index + 1][1] - projected[index + 1][0] * projected[index][1];
      }
      const expectedAreaM2 = Math.abs(twiceArea) / 2;
      expect(plot.geometry.area_m2).toBeCloseTo(expectedAreaM2, 0);
    }
  });
});

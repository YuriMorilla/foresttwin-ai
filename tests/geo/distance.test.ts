import { describe, expect, it } from 'vitest';
import proj4 from 'proj4';
import { createDemoScenario } from '../../src/demo/scenario';
import { distancePointToPolygonMeters } from '../../src/geo/distance';

const utm23South = '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs +type=crs';
const toWgs84 = (easting: number, northing: number): [number, number] =>
  proj4(utm23South, 'EPSG:4326', [easting, northing]) as [number, number];

describe('distancePointToPolygonMeters', () => {
  const ring = [
    toWgs84(300_000, 7_550_000),
    toWgs84(301_000, 7_550_000),
    toWgs84(301_000, 7_551_000),
    toWgs84(300_000, 7_551_000),
    toWgs84(300_000, 7_550_000),
  ];

  it('returns zero for a point inside the polygon', () => {
    expect(distancePointToPolygonMeters(toWgs84(300_500, 7_550_500), ring)).toBe(0);
  });

  it('measures 100 projected meters to the nearest edge', () => {
    expect(distancePointToPolygonMeters(toWgs84(301_100, 7_550_500), ring)).toBeCloseTo(100, 0);
  });

  it('measures to a corner when the point is beyond two edges', () => {
    expect(distancePointToPolygonMeters(toWgs84(301_060, 7_551_080), ring)).toBeCloseTo(100, 0);
  });

  it('matches the rounded distances in the fictional scenario', () => {
    const scenario = createDemoScenario();
    for (const priority of scenario.priorities) {
      if (!priority.nearest_detection) continue;
      const plot = scenario.plots.find(({ id }) => id === priority.plot_id)!;
      const detection = scenario.detections.find(({ id }) => id === priority.nearest_detection!.detection_id)!;
      const point: [number, number] = [detection.location.longitude, detection.location.latitude];
      const distance = distancePointToPolygonMeters(point, plot.geometry.coordinates[0]);
      expect(Math.round(distance)).toBe(priority.nearest_detection.distance_m);
    }
  });

  it('rejects coordinates outside the demo UTM 23S region', () => {
    expect(() => distancePointToPolygonMeters([-73, -10], ring)).toThrow(/demo region/i);
  });
});

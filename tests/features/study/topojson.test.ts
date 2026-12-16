import { describe, expect, it } from 'vitest';
import { decodeTopology } from '../../../src/features/study/topojson';

const topology = {
  type: 'Topology',
  transform: { scale: [0.5, 0.25], translate: [-52, -20] },
  objects: {
    silviculture: {
      type: 'GeometryCollection',
      geometries: [
        { type: 'MultiPolygon', properties: { class: 9, year: 2025 }, arcs: [[[0], [1]], [[2]]] },
      ],
    },
  },
  arcs: [
    [[0, 0], [4, 0], [0, 4], [-4, 0], [0, -4]],
    [[1, 1], [0, 2], [2, 0], [0, -2], [-2, 0]],
    [[10, 10], [2, 0], [0, 2], [-2, -2]],
  ],
};

describe('decodeTopology', () => {
  it('rebuilds absolute rings from delta-encoded quantized arcs, one polygon feature per part', () => {
    const features = decodeTopology(topology, 'silviculture');
    expect(features).toHaveLength(2);
    expect(features[0]).toEqual({
      type: 'Feature',
      properties: { class: 9, year: 2025 },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[-52, -20], [-50, -20], [-50, -19], [-52, -19], [-52, -20]],
          [[-51.5, -19.75], [-51.5, -19.25], [-50.5, -19.25], [-50.5, -19.75], [-51.5, -19.75]],
        ],
      },
    });
    expect(features[1].geometry.coordinates[0]).toEqual([[-47, -17.5], [-46, -17.5], [-46, -17], [-47, -17.5]]);
  });

  it('rejects malformed topologies instead of drawing partial geometry', () => {
    expect(() => decodeTopology({ ...topology, type: 'FeatureCollection' }, 'silviculture')).toThrow();
    expect(() => decodeTopology(topology, 'missing')).toThrow();
    expect(() => decodeTopology({ ...topology, arcs: [[[0, 0], [1, 'x']]] }, 'silviculture')).toThrow();
    const unclosed = { ...topology, arcs: [[[0, 0], [1, 0], [0, 1]], ...topology.arcs.slice(1)] };
    expect(() => decodeTopology(unclosed, 'silviculture')).toThrow();
    const missingArc = structuredClone(topology);
    missingArc.objects.silviculture.geometries[0].arcs = [[[9]]];
    expect(() => decodeTopology(missingArc, 'silviculture')).toThrow();
  });
});

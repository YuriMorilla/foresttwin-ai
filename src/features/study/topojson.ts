// Minimal TopoJSON decoder for the silviculture display mask (no dependency).
// Supports what research/foresttwin_study/silviculture.py emits: quantized,
// delta-encoded arcs, one arc per ring, MultiPolygon geometries. Anything else
// is rejected so a malformed file never draws partial geometry.
import type { Feature, Polygon, Position } from 'geojson';
import { z } from 'zod';

const integer = z.number().int();
const topologySchema = z.object({
  type: z.literal('Topology'),
  transform: z.object({
    scale: z.tuple([z.number().positive(), z.number().positive()]),
    translate: z.tuple([z.number(), z.number()]),
  }),
  objects: z.record(z.string(), z.object({
    type: z.literal('GeometryCollection'),
    geometries: z.array(z.object({
      type: z.literal('MultiPolygon'),
      properties: z.record(z.string(), z.unknown()).optional(),
      arcs: z.array(z.array(z.tuple([integer.nonnegative()]))),
    })),
  })),
  arcs: z.array(z.array(z.tuple([integer, integer]))),
});

export function decodeTopology(input: unknown, objectName: string): Feature<Polygon>[] {
  const topology = topologySchema.parse(input);
  const object = topology.objects[objectName];
  if (!object) throw new Error(`TopoJSON sem o objeto ${objectName}`);
  const [sx, sy] = topology.transform.scale;
  const [tx, ty] = topology.transform.translate;
  const rings: Position[][] = topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    const ring = arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * sx + tx, y * sy + ty];
    });
    const [first, last] = [ring[0], ring.at(-1)];
    if (ring.length < 4 || !first || !last || first[0] !== last[0] || first[1] !== last[1]) {
      throw new Error('Anel TopoJSON aberto ou degenerado');
    }
    return ring;
  });
  return object.geometries.flatMap((geometry) =>
    geometry.arcs.map((polygon) => ({
      type: 'Feature' as const,
      properties: geometry.properties ?? {},
      geometry: {
        type: 'Polygon' as const,
        coordinates: polygon.map(([index]) => {
          const ring = rings[index];
          if (!ring) throw new Error('Referência de arco inexistente');
          return ring;
        }),
      },
    })),
  );
}

import { projectWgs84ToUtm23South, type Position, type ProjectedPosition } from '../domain/projectedGeometry';

// EPSG:32723 is appropriate only for the fictional farm around 22°S, 47°W.
function inDemoRegion([longitude, latitude]: Position): boolean {
  return Number.isFinite(longitude) && Number.isFinite(latitude)
    && longitude >= -48 && longitude <= -46
    && latitude >= -23 && latitude <= -21;
}

function pointOnSegment(point: ProjectedPosition, start: ProjectedPosition, end: ProjectedPosition): boolean {
  const cross = (point[0] - start[0]) * (end[1] - start[1]) - (point[1] - start[1]) * (end[0] - start[0]);
  if (Math.abs(cross) > 1e-6) return false;
  return point[0] >= Math.min(start[0], end[0]) - 1e-6
    && point[0] <= Math.max(start[0], end[0]) + 1e-6
    && point[1] >= Math.min(start[1], end[1]) - 1e-6
    && point[1] <= Math.max(start[1], end[1]) + 1e-6;
}

function pointInsideRing(point: ProjectedPosition, ring: readonly ProjectedPosition[]): boolean {
  let inside = false;
  for (let index = 0; index < ring.length; index += 1) {
    const start = ring[index];
    const end = ring[(index + 1) % ring.length];
    if (pointOnSegment(point, start, end)) return true;
    if ((start[1] > point[1]) !== (end[1] > point[1])
      && point[0] < ((end[0] - start[0]) * (point[1] - start[1])) / (end[1] - start[1]) + start[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function pointSegmentDistance(point: ProjectedPosition, start: ProjectedPosition, end: ProjectedPosition): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const denominator = dx * dx + dy * dy;
  const fraction = denominator === 0 ? 0 : Math.max(0, Math.min(1,
    ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / denominator));
  return Math.hypot(point[0] - start[0] - fraction * dx, point[1] - start[1] - fraction * dy);
}

/** Distance to a demo plot's exterior ring in projected EPSG:32723 meters. */
export function distancePointToPolygonMeters(point: [number, number], ring: [number, number][]): number {
  if (ring.length < 3 || ![point, ...ring].every(inDemoRegion)) {
    throw new RangeError('Polygon and point must be within the demo region and have at least three vertices');
  }
  const projectedPoint = projectWgs84ToUtm23South(point);
  const projectedRing = ring.map(projectWgs84ToUtm23South);
  if (pointInsideRing(projectedPoint, projectedRing)) return 0;
  let minimum = Infinity;
  for (let index = 0; index < projectedRing.length; index += 1) {
    minimum = Math.min(minimum, pointSegmentDistance(projectedPoint, projectedRing[index], projectedRing[(index + 1) % projectedRing.length]));
  }
  return minimum;
}

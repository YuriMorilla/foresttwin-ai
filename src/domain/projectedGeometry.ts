import proj4 from 'proj4';

const utm23South = '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs +type=crs';

export type Position = readonly [longitude: number, latitude: number];
export type ProjectedPosition = readonly [easting: number, northing: number];

export function projectWgs84ToUtm23South(position: Position): ProjectedPosition {
  const [easting, northing] = proj4('EPSG:4326', utm23South, [position[0], position[1]]);
  return [easting, northing];
}

function projectedRingAreaM2(ring: readonly Position[]): number {
  const points = ring.map(projectWgs84ToUtm23South);
  let twiceArea = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    twiceArea += points[index][0] * points[index + 1][1] - points[index + 1][0] * points[index][1];
  }
  return Math.abs(twiceArea) / 2;
}

export function areaM2ForWgs84Polygon(rings: readonly (readonly Position[])[]): number {
  const [outer, ...holes] = rings;
  if (!outer) return 0;
  return Math.round(projectedRingAreaM2(outer) - holes.reduce((area, hole) => area + projectedRingAreaM2(hole), 0));
}

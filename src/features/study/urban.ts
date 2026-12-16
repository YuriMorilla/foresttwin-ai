import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { Feature, MultiPolygon, Polygon } from 'geojson';

/** Plantations draw from this zoom on; below it a 30 m mask reads as a solid green blanket. */
export const PLANTATION_MIN_ZOOM = 9;
export const plantationVisibleAt = (zoom: number) => zoom >= PLANTATION_MIN_ZOOM;

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const manifestSchema = z.object({
  schema_version: z.literal('foresttwin.urban-areas.v1'),
  as_of: z.iso.datetime({ offset: true }),
  data_origin: z.literal('external'),
  model_input: z.literal(false),
  purpose: z.string(),
  max_cell_urban_share: z.number().min(0).max(1),
  area_km2: z.number().nonnegative(),
  sources: z
    .array(
      z.object({
        id: z.enum(['ibge-areas-urbanizadas-2019', 'osm-landuse-residential']),
        url: z.url().startsWith('https://'),
        sha256: sha,
        retrieved_at: z.string(),
        attribution: z.string(),
      }),
    )
    .length(2),
  seats: z.array(
    z.object({
      name: z.string(),
      place: z.string().nullable(),
      longitude: z.number().min(-54).max(-51),
      latitude: z.number().min(-22).max(-19),
      osm_id: z.string(),
    }),
  ),
  geometry_url: z.literal('/study/urban.geojson'),
  geometry_sha256: sha,
  sha256: sha,
});
export type UrbanManifest = z.infer<typeof manifestSchema>;
export type UrbanData = { manifest: UrbanManifest; geometry: Feature<Polygon | MultiPolygon> };

export const parseUrbanManifest = (value: unknown) => manifestSchema.parse(value);

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (n) => n.toString(16).padStart(2, '0')).join('');

export async function loadUrban(): Promise<UrbanData> {
  const response = await fetch('/study/urban.json');
  if (!response.ok) throw new Error('Áreas urbanas indisponíveis');
  const manifest = parseUrbanManifest(await response.json());
  const geometryResponse = await fetch(manifest.geometry_url);
  if (!geometryResponse.ok) throw new Error('Áreas urbanas indisponíveis');
  const bytes = await geometryResponse.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== manifest.geometry_sha256)
    throw new Error('Áreas urbanas com versão divergente');
  const geometry = JSON.parse(new TextDecoder().decode(bytes)) as Feature<Polygon | MultiPolygon>;
  if (!geometry.geometry || !/Polygon$/.test(geometry.geometry.type))
    throw new Error('Áreas urbanas sem polígonos');
  return { manifest, geometry };
}

let loading: Promise<UrbanData> | undefined;
export function useUrban() {
  const [data, setData] = useState<UrbanData>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    loading ??= loadUrban().catch((cause) => {
      loading = undefined;
      throw cause;
    });
    loading
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  return { data, error };
}

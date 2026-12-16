import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { FeatureCollection } from 'geojson';
import { decodeTopology } from './topojson';
import { PanelSkeleton } from '../../app/Skeletons';

const manifestSchema = z.object({
  schema_version: z.literal('1.0'), status: z.literal('available'),
  year: z.number().int(), collection: z.number().int(), class_code: z.literal(9),
  data_origin: z.literal('external'), as_of: z.iso.datetime({ offset: true }),
  source_url: z.url().startsWith('https://prd.plataforma.mapbiomas.org/'),
  geometry_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  snapshot_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  configuration_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  sample_resolution_m_approx: z.number().positive(), caveat: z.string(),
  display_geometry: z.object({
    url: z.string().regex(/^\/silviculture\/[a-z0-9.-]+\.topojson$/),
    format: z.literal('topojson'),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    derived_from_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    quantization_deg: z.number().positive(),
    max_error_m_approx: z.number().nonnegative(),
  }),
  detections: z.array(z.object({ id: z.string(), distance_m: z.number().nonnegative().nullable(), inside_sampled_mask: z.boolean() })),
});
type SilvicultureData = { manifest: z.infer<typeof manifestSchema>; geometry: FeatureCollection };
let loading: Promise<SilvicultureData> | undefined;
async function load(): Promise<SilvicultureData> {
  const response = await fetch('/silviculture/manifest.json');
  if (!response.ok) throw new Error('MapBiomas indisponível');
  const manifest = manifestSchema.parse(await response.json());
  for (const [url, expected] of [['/study/ms-2025.json', manifest.snapshot_sha256], ['/silviculture/source-configuration.json', manifest.configuration_sha256]]) {
    const source = await fetch(url);
    if (!source.ok) throw new Error('Fonte da silvicultura indisponível');
    const bytes = await source.arrayBuffer();
    const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');
    if (actual !== expected) throw new Error('Fonte da silvicultura divergente');
  }
  const display = manifest.display_geometry;
  if (display.derived_from_sha256 !== manifest.geometry_sha256) throw new Error('Máscara de exibição sem origem verificável');
  const geometryResponse = await fetch(display.url);
  if (!geometryResponse.ok) throw new Error('Máscara indisponível');
  const bytes = await geometryResponse.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');
  if (digest !== display.sha256) throw new Error('Máscara com versão divergente');
  // Display-only TopoJSON (~1 m grid); distances in the manifest come from the full mask.
  const features = decodeTopology(JSON.parse(new TextDecoder().decode(bytes)), 'silviculture');
  return { manifest, geometry: { type: 'FeatureCollection', features } };
}
export function useSilviculture(enabled = true) {
  const [data, setData] = useState<SilvicultureData>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loading ??= load().catch((cause) => { loading = undefined; throw cause; });
    loading.then((value) => { if (active) setData(value); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [enabled]);
  return { data, error };
}
export function SilvicultureInfo({ detectionId }: { detectionId?: string }) {
  const { data, error } = useSilviculture();
  if (error) return <p role="status">Camada MapBiomas indisponível. Consulte as fontes do estudo.</p>;
  if (!data) return <PanelSkeleton label="Carregando silvicultura MapBiomas…" rows={2} />;
  const { manifest } = data;
  const detection = manifest.detections.find((d) => d.id === detectionId);
  return <section aria-label="Silvicultura MapBiomas">
    <h2>Silvicultura · MapBiomas {manifest.year}</h2>
    <p>Coleção {manifest.collection} · classe 9 · amostragem visual de aproximadamente {manifest.sample_resolution_m_approx} m.</p>
    {detection && <p>Distância aproximada do centro do pixel à máscara mapeada {detection.distance_m === null ? 'indefinida no recorte' : `${Math.round(detection.distance_m)} m`}.{detection.inside_sampled_mask && ' O centro está dentro da máscara amostrada.'}</p>}
    <details><summary>Fonte e limites da camada</summary><p>{manifest.caveat}</p><p>Obtenção {manifest.as_of}</p><p><a href={manifest.source_url} target="_blank" rel="noreferrer">Plataforma oficial MapBiomas</a></p><p>Geometria do mapa quantizada para exibição (erro máximo ≈ {manifest.display_geometry.max_error_m_approx} m); distâncias calculadas na máscara completa.</p><p className="study-hash">Máscara SHA-256 {manifest.geometry_sha256}</p><p className="study-hash">Exibição SHA-256 {manifest.display_geometry.sha256}</p></details>
  </section>;
}

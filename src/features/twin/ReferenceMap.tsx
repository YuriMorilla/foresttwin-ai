import { useEffect, useRef, useState } from 'react';
import * as maplibre from 'maplibre-gl';
import type { Feature, Point } from 'geojson';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadStudy } from '../../study/loadStudy';
import { mapPalette, useMapPalette } from '../../app/themeMode';

export const reference: Feature<Point, { label: string }> = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [-52.4833, -20.4500] },
  properties: { label: 'Fazenda Bom Retiro · referência de estudo (2014)' },
};
const sources = [
  ['Repositório Institucional da UNESP', 'https://repositorio.unesp.br/entities/publication/3984bb81-d930-4cfb-b6e1-495fb3dec808'],
  ['Artigo do Journal of Agricultural Science · p. 2', 'https://ccsenet.org/journal/index.php/jas/article/download/0/0/39325/40157#page=2'],
];

export function ReferenceMap() {
  const container = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDetailsElement>(null);
  const [failed, setFailed] = useState(false);
  const mapRef = useRef<maplibre.Map | null>(null);
  const palette = useMapPalette();
  useEffect(() => {
    if (!container.current) return;
    const initialPalette = mapPalette();
    const [longitude, latitude] = reference.geometry.coordinates;
    const coordinates: [number, number] = [longitude, latitude];
    let map: maplibre.Map;
    try {
      maplibre.setWorkerUrl(workerUrl);
      map = new maplibre.Map({
        container: container.current, center: coordinates, zoom: 8.7,
        style: { version: 8, sources: {}, layers: [
          { id: 'background', type: 'background', paint: { 'background-color': initialPalette['--map-bg'] } },
        ] },
      });
    } catch {
      setFailed(true);
      return;
    }
    let active = true;
    mapRef.current = map;
    map.addControl(new maplibre.NavigationControl({ showCompass: false }));
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'twin-pin';
    marker.textContent = '●';
    marker.setAttribute('aria-label', reference.properties.label);
    marker.onclick = () => {
      if (detail.current) {
        detail.current.open = true;
        detail.current.querySelector('summary')?.focus();
      }
    };
    new maplibre.Marker({ element: marker }).setLngLat(coordinates).addTo(map);
    map.once('load', () => {
      void loadStudy().then(({ snapshot }) => {
        if (!active) return;
        map.addSource('twin-municipalities', { type: 'geojson', data: {
          type: 'FeatureCollection',
          features: snapshot.municipalities.map(({ geometry }) => ({
            type: 'Feature', geometry, properties: {},
          })),
        } });
        map.addLayer({ id: 'twin-context', type: 'fill', source: 'twin-municipalities',
          paint: { 'fill-color': mapPalette()['--map-land'], 'fill-outline-color': mapPalette()['--map-line'] } });
      }).catch(() => { /* The reference pin is available without the municipal context. */ });
    });
    return () => { active = false; mapRef.current = null; map.remove(); };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map?.isStyleLoaded()) return;
    map.setPaintProperty('background', 'background-color', palette['--map-bg']);
    if (map.getLayer('twin-context')) {
      map.setPaintProperty('twin-context', 'fill-color', palette['--map-land']);
      map.setPaintProperty('twin-context', 'fill-outline-color', palette['--map-line']);
    }
  }, [palette]);

  return (
    <section className="twin-card twin-reference" aria-label="Referência histórica">
      <div className="twin-map" ref={container} role="region" aria-label="Mapa da referência histórica" hidden={failed} />
      {failed && <p role="status">Mapa indisponível neste navegador. Consulte as coordenadas abaixo.</p>}
      <details ref={detail} open={failed || undefined}>
        <summary>{reference.properties.label}</summary>
        <p>Três Lagoas (MS) · 20,4500° S · 52,4833° O</p>
        <p>Localização aproximada · limite do talhão não confirmado</p>
        <p>Fontes da referência geográfica</p>
        <ul>{sources.map(([label, url]) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
      </details>
    </section>
  );
}

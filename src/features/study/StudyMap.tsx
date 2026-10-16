import { useEffect, useRef, useState } from 'react';
import * as maplibre from 'maplibre-gl';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { StudySnapshot } from '../../study/studySchema';

maplibre.setWorkerUrl(workerUrl);
type Props = { snapshot: StudySnapshot; detections: StudySnapshot['detections']; selected: string | null; onSelect: (id: string) => void };
function polygons(snapshot: StudySnapshot): FeatureCollection<Polygon | MultiPolygon> {
  return { type: 'FeatureCollection', features: snapshot.municipalities.map((m) => ({ type: 'Feature', geometry: m.geometry, properties: { id: m.code, name: m.name } })) };
}
function points(detections: StudySnapshot['detections']): FeatureCollection {
  return { type: 'FeatureCollection', features: detections.map((d) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.longitude, d.latitude] }, properties: { id: d.id } })) };
}
export function StudyMap({ snapshot, detections, selected, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const latest = useRef({ snapshot, detections, selected, onSelect });
  latest.current = { snapshot, detections, selected, onSelect };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!container.current) return;
    let instance: LibreMap;
    try {
      instance = new maplibre.Map({ container: container.current, style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#142f32' } }] }, center: [-52.5, -20.2], zoom: 7, attributionControl: false });
    } catch { setFailed(true); return; }
    map.current = instance;
    instance.addControl(new maplibre.NavigationControl(), 'top-right');
    const bounds = new maplibre.LngLatBounds();
    const addCoordinates = (coordinates: number[] | number[][] | number[][][] | number[][][][]): void => {
      if (typeof coordinates[0] === 'number') bounds.extend(coordinates as [number, number]);
      else for (const child of coordinates) addCoordinates(child as number[] | number[][] | number[][][]);
    };
    for (const m of latest.current.snapshot.municipalities) addCoordinates(m.geometry.coordinates);
    instance.on('load', () => {
      instance.addSource('study-municipalities', { type: 'geojson', data: polygons(latest.current.snapshot) });
      instance.addSource('study-detections', { type: 'geojson', data: points(latest.current.detections) });
      instance.addLayer({ id: 'study-fill', type: 'fill', source: 'study-municipalities', paint: { 'fill-color': '#578d7b', 'fill-opacity': 0.42 } });
      instance.addLayer({ id: 'study-lines', type: 'line', source: 'study-municipalities', paint: { 'line-color': '#b1d4bc', 'line-width': 1.4 } });
      instance.addLayer({ id: 'study-selection', type: 'line', source: 'study-municipalities', filter: ['==', ['get', 'id'], latest.current.selected ?? ''], paint: { 'line-color': '#fff4ba', 'line-width': 4 } });
      instance.addLayer({ id: 'study-points', type: 'circle', source: 'study-detections', paint: { 'circle-color': '#ffb76b', 'circle-radius': 5, 'circle-stroke-color': '#603a1e', 'circle-stroke-width': 1.3 } });
      instance.addLayer({ id: 'study-point-selection', type: 'circle', source: 'study-detections', filter: ['==', ['get', 'id'], latest.current.selected ?? ''], paint: { 'circle-radius': 9, 'circle-color': 'transparent', 'circle-stroke-color': '#fff4ba', 'circle-stroke-width': 3 } });
      instance.fitBounds(bounds, { padding: 42, duration: 0 });
    });
    instance.on('click', (event) => {
      const features = instance.queryRenderedFeatures(event.point, { layers: ['study-points', 'study-fill'] });
      const id = features[0]?.properties?.id;
      if (typeof id === 'string') latest.current.onSelect(id);
    });
    instance.on('idle', () => { if (instance.getLayer('study-points')) setReady(true); });
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(container.current);
    return () => { observer.disconnect(); instance.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const instance = map.current;
    if (!instance?.getSource('study-detections')) return;
    (instance.getSource('study-detections') as GeoJSONSource).setData(points(detections));
    instance.setFilter('study-selection', ['==', ['get', 'id'], selected ?? '']);
    instance.setFilter('study-point-selection', ['==', ['get', 'id'], selected ?? '']);
  }, [detections, selected]);
  return <div className="study-map-shell">
    <div className="study-map" ref={container} aria-label="Mapa regional do estudo MS" data-render-ready={ready} data-municipality-count={snapshot.municipalities.length} data-detection-count={detections.length} />
    <div className="study-map-key"><span><i className="study-municipality-key" />Municípios · IBGE 2023</span><span><i className="study-point-key" />INPE · detecção orbital não confirmada</span></div>
    <div className="study-map-credit">Base cartográfica do estudo · IBGE / INPE · WGS84</div>
    {failed && <div className="study-map-error" role="status">Mapa indisponível neste navegador. As observações continuam acessíveis na lista.</div>}
  </div>;
}

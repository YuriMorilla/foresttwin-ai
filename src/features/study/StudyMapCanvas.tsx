import { useEffect, useRef, useState } from 'react';
import * as maplibre from 'maplibre-gl';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { StudySnapshot } from '../../study/studySchema';
import { useSilviculture } from './Silviculture';

maplibre.setWorkerUrl(workerUrl);
type Geography = Pick<StudySnapshot, 'municipalities'>;
type MapDetection = Pick<
  StudySnapshot['detections'][number],
  'id' | 'longitude' | 'latitude'
>;
export type StudyMapProps = {
  snapshot: Geography;
  detections: MapDetection[];
  selected: string | null;
  onSelect: (id: string) => void;
  ariaLabel?: string;
  eagerSilviculture?: boolean;
};
function polygons(
  snapshot: Geography,
): FeatureCollection<Polygon | MultiPolygon> {
  return {
    type: 'FeatureCollection',
    features: snapshot.municipalities.map((m) => ({
      type: 'Feature',
      geometry: m.geometry,
      properties: { id: m.code, name: m.name },
    })),
  };
}
function points(detections: MapDetection[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: detections.map((d) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [d.longitude, d.latitude] },
      properties: { id: d.id },
    })),
  };
}
export function StudyMapCanvas({
  snapshot,
  detections,
  selected,
  onSelect,
  ariaLabel = 'Mapa regional do estudo MS',
  eagerSilviculture = true,
}: StudyMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const latest = useRef({ snapshot, detections, selected, onSelect });
  latest.current = { snapshot, detections, selected, onSelect };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showSilviculture, setShowSilviculture] = useState(eagerSilviculture);
  const [requestedSilviculture, setRequestedSilviculture] = useState(eagerSilviculture);
  const { data: silviculture, error: silvicultureError } = useSilviculture(requestedSilviculture);
  const [silvicultureReady, setSilvicultureReady] = useState(false);
  const regionBounds = useRef<maplibre.LngLatBounds | null>(null);
  useEffect(() => {
    if (!container.current) return;
    let instance: LibreMap;
    try {
      instance = new maplibre.Map({
        container: container.current,
        style: {
          version: 8,
          sources: {},
          layers: [
            {
              id: 'background',
              type: 'background',
              paint: { 'background-color': '#142f32' },
            },
          ],
        },
        center: [-52.5, -20.2],
        zoom: 7,
        attributionControl: false,
      });
    } catch {
      setFailed(true);
      return;
    }
    map.current = instance;
    instance.addControl(new maplibre.NavigationControl(), 'top-right');
    const bounds = new maplibre.LngLatBounds();
    const addCoordinates = (
      coordinates: number[] | number[][] | number[][][] | number[][][][],
    ): void => {
      if (typeof coordinates[0] === 'number')
        bounds.extend(coordinates as [number, number]);
      else
        for (const child of coordinates)
          addCoordinates(child as number[] | number[][] | number[][][]);
    };
    for (const m of latest.current.snapshot.municipalities)
      addCoordinates(m.geometry.coordinates);
    regionBounds.current = bounds;
    instance.on('load', () => {
      instance.addSource('study-municipalities', {
        type: 'geojson',
        data: polygons(latest.current.snapshot),
      });
      instance.addSource('study-detections', {
        type: 'geojson',
        data: points(latest.current.detections),
      });
      instance.addLayer({
        id: 'study-fill',
        type: 'fill',
        source: 'study-municipalities',
        paint: { 'fill-color': '#578d7b', 'fill-opacity': 0.42 },
      });
      instance.addLayer({
        id: 'study-lines',
        type: 'line',
        source: 'study-municipalities',
        paint: { 'line-color': '#b1d4bc', 'line-width': 1.4 },
      });
      instance.addLayer({
        id: 'study-selection',
        type: 'line',
        source: 'study-municipalities',
        filter: ['==', ['get', 'id'], latest.current.selected ?? ''],
        paint: { 'line-color': '#fff4ba', 'line-width': 4 },
      });
      instance.addLayer({
        id: 'study-points',
        type: 'circle',
        source: 'study-detections',
        paint: {
          'circle-color': '#ff704c',
          'circle-radius': 6,
          'circle-stroke-color': '#fff3d6',
          'circle-stroke-width': 1.4,
        },
      });
      instance.addLayer({
        id: 'study-point-selection',
        type: 'circle',
        source: 'study-detections',
        filter: ['==', ['get', 'id'], latest.current.selected ?? ''],
        paint: {
          'circle-radius': 9,
          'circle-color': 'transparent',
          'circle-stroke-color': '#fff4ba',
          'circle-stroke-width': 3,
        },
      });
      instance.fitBounds(bounds, { padding: 42, duration: 0 });
    });
    instance.on('click', (event) => {
      const features = instance.queryRenderedFeatures(event.point, {
        layers: ['study-points', 'study-fill'],
      });
      const id = features[0]?.properties?.id;
      if (typeof id === 'string') latest.current.onSelect(id);
    });
    instance.on('idle', () => {
      if (instance.getLayer('study-points')) setReady(true);
      if (
        instance.getSource('study-silviculture') &&
        instance.isSourceLoaded('study-silviculture')
      )
        setSilvicultureReady(true);
    });
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      instance.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const instance = map.current;
    if (!instance?.getSource('study-detections')) return;
    (instance.getSource('study-detections') as GeoJSONSource).setData(
      points(detections),
    );
    instance.setFilter('study-selection', [
      '==',
      ['get', 'id'],
      selected ?? '',
    ]);
    instance.setFilter('study-point-selection', [
      '==',
      ['get', 'id'],
      selected ?? '',
    ]);
  }, [detections, selected]);
  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance || !selected) return;
    const point = latest.current.detections.find((d) => d.id === selected);
    if (point) {
      instance.easeTo({
        center: [point.longitude, point.latitude],
        zoom: Math.max(instance.getZoom(), 10),
        duration: 0,
      });
      return;
    }
    const municipality = latest.current.snapshot.municipalities.find(
      (m) => m.code === selected,
    );
    if (municipality) {
      const extent = new maplibre.LngLatBounds();
      const rings =
        municipality.geometry.type === 'Polygon'
          ? [municipality.geometry.coordinates]
          : municipality.geometry.coordinates;
      for (const polygon of rings)
        for (const ring of polygon)
          for (const coordinate of ring)
            extent.extend(coordinate as [number, number]);
      instance.fitBounds(extent, { padding: 48, duration: 0 });
    }
  }, [selected, ready]);
  useEffect(() => {
    const instance = map.current;
    if (!ready || !silviculture || !instance) return;
    if (!instance.getSource('study-silviculture')) {
      instance.addSource('study-silviculture', {
        type: 'geojson',
        data: silviculture.geometry,
      });
      instance.addLayer(
        {
          id: 'study-silviculture',
          type: 'fill',
          source: 'study-silviculture',
          paint: { 'fill-color': '#83b875', 'fill-opacity': 0.65 },
        },
        'study-lines',
      );
    }
    instance.setLayoutProperty(
      'study-silviculture',
      'visibility',
      showSilviculture ? 'visible' : 'none',
    );
  }, [ready, silviculture, showSilviculture]);
  return (
    <div className="study-map-shell">
      {!ready && !failed && (
        <div className="map-loading" role="status">
          Carregando mapa regional…
        </div>
      )}
      <div
        className="study-map"
        ref={container}
        aria-label={ariaLabel}
        data-render-ready={ready}
        data-silviculture-ready={silvicultureReady}
        data-municipality-count={snapshot.municipalities.length}
        data-detection-count={detections.length}
      />
      <button
        className="map-reset"
        onClick={() => {
          if (regionBounds.current)
            map.current?.fitBounds(regionBounds.current, {
              padding: 42,
              duration: 0,
            });
        }}
      >
        Ver toda a região <span aria-hidden="true">↗</span>
      </button>
      <div className="study-map-key">
        <span>
          <i className="study-municipality-key" />
          Municípios · IBGE 2023
        </span>
        <span>
          <i className="study-point-key" />
          Pontos laranja · detecções de calor (INPE)
        </span>
        <label>
          <input
            type="checkbox"
            checked={showSilviculture}
            onChange={(event) => {
              if (event.target.checked) setRequestedSilviculture(true);
              setShowSilviculture(event.target.checked);
            }}
          />{' '}
          Silvicultura · MapBiomas 2025{' '}
          {silvicultureError
            ? '· indisponível'
            : requestedSilviculture && !silviculture
              ? '· carregando'
              : ''}
        </label>
        <small className="map-meaning">
          Silvicultura é contexto de cobertura do solo.
        </small>
      </div>
      <div className="study-map-credit">
        Base cartográfica do estudo · IBGE / INPE · WGS84
      </div>
      {failed && (
        <div className="study-map-error" role="status">
          Mapa indisponível neste navegador. As observações continuam acessíveis
          na lista.
        </div>
      )}
    </div>
  );
}

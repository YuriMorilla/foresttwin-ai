import { useEffect, useRef, useState } from 'react';
import * as maplibre from 'maplibre-gl';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import type { StudySnapshot } from '../../study/studySchema';
import { useSilviculture } from './Silviculture';
import { mapPalette, useMapPalette, type MapPalette } from '../../app/themeMode';
import ZoomOutMapOutlined from '@mui/icons-material/ZoomOutMapOutlined';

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

/** Repaint the map layers when the light/dark theme changes. */
function paintMap(instance: LibreMap, palette: MapPalette) {
  const set = (layer: string, property: Parameters<LibreMap['setPaintProperty']>[1], value: string) => {
    if (instance.getLayer(layer)) instance.setPaintProperty(layer, property, value);
  };
  set('background', 'background-color', palette['--map-bg']);
  set('study-fill', 'fill-color', palette['--map-land']);
  set('study-lines', 'line-color', palette['--map-line']);
  set('study-selection', 'line-color', palette['--map-line-selected']);
  set('study-points', 'circle-color', palette['--map-point']);
  set('study-points', 'circle-stroke-color', palette['--map-point-ring']);
  set('study-point-selection', 'circle-stroke-color', palette['--map-line-selected']);
  set('study-silviculture', 'fill-color', palette['--map-forest']);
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
  const palette = useMapPalette();
  const regionBounds = useRef<maplibre.LngLatBounds | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const initialPalette = mapPalette();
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
              paint: { 'background-color': initialPalette['--map-bg'] },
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
        paint: { 'fill-color': initialPalette['--map-land'], 'fill-opacity': 0.9 },
      });
      instance.addLayer({
        id: 'study-lines',
        type: 'line',
        source: 'study-municipalities',
        paint: { 'line-color': initialPalette['--map-line'], 'line-width': 1.2 },
      });
      instance.addLayer({
        id: 'study-selection',
        type: 'line',
        source: 'study-municipalities',
        filter: ['==', ['get', 'id'], latest.current.selected ?? ''],
        paint: { 'line-color': initialPalette['--map-line-selected'], 'line-width': 3 },
      });
      instance.addLayer({
        id: 'study-points',
        type: 'circle',
        source: 'study-detections',
        paint: {
          'circle-color': initialPalette['--map-point'],
          'circle-radius': 6,
          'circle-stroke-color': initialPalette['--map-point-ring'],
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
          'circle-stroke-color': initialPalette['--map-line-selected'],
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
          paint: { 'fill-color': palette['--map-forest'], 'fill-opacity': 0.55 },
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
  useEffect(() => {
    if (ready && map.current) paintMap(map.current, palette);
  }, [ready, palette]);
  return (
    <div className="study-map-shell">
      {!ready && !failed && (
        <div className="map-loading" role="status" aria-label="Carregando mapa regional…">
            <span className="visually-hidden">Carregando mapa regional…</span>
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
        <ZoomOutMapOutlined sx={{ fontSize: 16 }} aria-hidden="true" /> Ver toda a região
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

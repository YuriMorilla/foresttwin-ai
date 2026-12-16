import { useEffect, useRef, useState } from 'react';
import * as maplibre from 'maplibre-gl';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import type { StudySnapshot } from '../../study/studySchema';
import { useSilviculture } from './Silviculture';
import { PLANTATION_MIN_ZOOM, plantationVisibleAt, useUrban } from './urban';
import { mapPalette, useMapPalette, type MapPalette } from '../../app/themeMode';
import { DEFAULT_LAYERS, type CellLayer, type Choropleth, type MapLayers, type ViirsPoint, type WeatherPoint } from './mapLayers';
import ZoomOutMapOutlined from '@mui/icons-material/ZoomOutMapOutlined';

maplibre.setWorkerUrl(workerUrl);
export type { CellLayer, Choropleth, MapLayers, ViirsPoint, WeatherPoint } from './mapLayers';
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
  layers?: MapLayers;
  weatherPoints?: WeatherPoint[] | null;
  /** VIIRS 375 m (NASA FIRMS): drawn as hollow rings so they never read as INPE points. */
  viirsPoints?: ViirsPoint[] | null;
  choropleth?: Choropleth | null;
  cells?: CellLayer | null;
};
function polygons(
  snapshot: Geography,
  choropleth?: Choropleth | null,
): FeatureCollection<Polygon | MultiPolygon> {
  return {
    type: 'FeatureCollection',
    features: snapshot.municipalities.map((m) => ({
      type: 'Feature',
      geometry: m.geometry,
      properties: { id: m.code, name: m.name, level: choropleth?.levels[m.code] ?? 0 },
    })),
  };
}
function cellFeatures(layer: CellLayer | null | undefined): FeatureCollection<Polygon> {
  return {
    type: 'FeatureCollection',
    features: (layer?.cells ?? []).map((cell) => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [cell.ring] },
      properties: { id: cell.id, level: cell.level },
    })),
  };
}
function cellColor(palette: MapPalette): Paint {
  return ['match', ['get', 'level'],
    1, palette['--risk-1'], 2, palette['--risk-2'], 3, palette['--risk-3'],
    4, palette['--risk-4'], 5, palette['--risk-5'], palette['--map-abstain']];
}
function weatherFeatures(rows: WeatherPoint[] | null | undefined): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (rows ?? []).map((row) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [row.longitude, row.latitude] },
      properties: { code: row.code, name: row.name, summary: row.summary },
    })),
  };
}
function viirsFeatures(rows: ViirsPoint[] | null | undefined): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: (rows ?? []).map((row) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [row.longitude, row.latitude] },
      properties: {
        satellite: row.satellite,
        observedAt: row.observedAt,
        confidence: row.confidence ?? '',
        frp: row.frp ?? -1,
      },
    })),
  };
}
const VIIRS_CONFIDENCE: Record<string, string> = { l: 'baixa', n: 'nominal', h: 'alta' };
const when = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Campo_Grande',
});
type Paint = maplibre.ExpressionSpecification | string;
function landColor(palette: MapPalette, choropleth: boolean): Paint {
  if (!choropleth) return palette['--map-land'];
  return ['match', ['get', 'level'],
    1, palette['--risk-1'], 2, palette['--risk-2'], 3, palette['--risk-3'],
    4, palette['--risk-4'], 5, palette['--risk-5'], palette['--map-land']];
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
function paintMap(instance: LibreMap, palette: MapPalette, choropleth: boolean) {
  const set = (layer: string, property: Parameters<LibreMap['setPaintProperty']>[1], value: Paint) => {
    if (instance.getLayer(layer)) instance.setPaintProperty(layer, property, value);
  };
  set('background', 'background-color', palette['--map-bg']);
  set('study-cells', 'fill-color', cellColor(palette));
  set('study-cell-selection', 'line-color', palette['--map-line-selected']);
  set('study-fill', 'fill-color', landColor(palette, choropleth));
  set('study-weather', 'circle-color', palette['--data-model']);
  set('study-weather', 'circle-stroke-color', palette['--map-point-ring']);
  set('study-lines', 'line-color', palette['--map-line']);
  set('study-selection', 'line-color', palette['--map-line-selected']);
  set('study-viirs', 'circle-color', palette['--map-point-ring']);
  set('study-viirs', 'circle-stroke-color', palette['--map-point']);
  set('study-points', 'circle-color', palette['--map-point']);
  set('study-points', 'circle-stroke-color', palette['--map-point-ring']);
  set('study-point-selection', 'circle-stroke-color', palette['--map-line-selected']);
  set('study-silviculture', 'fill-color', palette['--map-forest']);
  set('study-silviculture-line', 'line-color', palette['--map-forest-line']);
  set('study-urban', 'fill-color', palette['--map-urban']);
  set('study-urban-line', 'line-color', palette['--map-urban-line']);
}
export function StudyMapCanvas({
  snapshot,
  detections,
  selected,
  onSelect,
  ariaLabel = 'Mapa regional do estudo MS',
  layers = DEFAULT_LAYERS,
  weatherPoints = null,
  viirsPoints = null,
  choropleth = null,
  cells = null,
}: StudyMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const latest = useRef({ snapshot, detections, selected, onSelect, weatherPoints, viirsPoints, choropleth, cells });
  latest.current = { snapshot, detections, selected, onSelect, weatherPoints, viirsPoints, choropleth, cells };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const showSilviculture = layers.silviculture;
  // The 15 MB-class mask loads on first request and then stays cached for later toggles.
  const [requestedSilviculture, setRequestedSilviculture] = useState(layers.silviculture);
  if (layers.silviculture && !requestedSilviculture) setRequestedSilviculture(true);
  const { data: silviculture, error: silvicultureError } = useSilviculture(requestedSilviculture);
  const [silvicultureReady, setSilvicultureReady] = useState(false);
  const { data: urban } = useUrban();
  const [zoom, setZoom] = useState(7);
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
        data: polygons(latest.current.snapshot, latest.current.choropleth),
      });
      instance.addSource('study-weather', {
        type: 'geojson',
        data: weatherFeatures(latest.current.weatherPoints),
      });
      instance.addSource('study-viirs', { type: 'geojson', data: viirsFeatures(latest.current.viirsPoints) });
      instance.addSource('study-detections', {
        type: 'geojson',
        data: points(latest.current.detections),
      });
      instance.addLayer({
        id: 'study-fill',
        type: 'fill',
        source: 'study-municipalities',
        paint: { 'fill-color': landColor(initialPalette, Boolean(latest.current.choropleth)), 'fill-opacity': 0.9 },
      });
      instance.addSource('study-cells', { type: 'geojson', data: cellFeatures(latest.current.cells) });
      instance.addLayer({
        id: 'study-cells',
        type: 'fill',
        source: 'study-cells',
        paint: { 'fill-color': cellColor(initialPalette), 'fill-opacity': 0.85 },
      });
      instance.addLayer({
        id: 'study-cell-selection',
        type: 'line',
        source: 'study-cells',
        filter: ['==', ['get', 'id'], latest.current.selected ?? ''],
        paint: { 'line-color': initialPalette['--map-line-selected'], 'line-width': 3 },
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
        id: 'study-weather',
        type: 'circle',
        source: 'study-weather',
        paint: {
          'circle-color': initialPalette['--data-model'],
          'circle-radius': 7,
          'circle-stroke-color': initialPalette['--map-point-ring'],
          'circle-stroke-width': 2,
        },
      });
      instance.addLayer({
        id: 'study-viirs',
        type: 'circle',
        source: 'study-viirs',
        layout: { visibility: 'none' },
        paint: {
          'circle-color': initialPalette['--map-point-ring'],
          'circle-radius': 4.5,
          'circle-stroke-color': initialPalette['--map-point'],
          'circle-stroke-width': 2.5,
        },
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
      setZoom(instance.getZoom());
    });
    instance.on('zoomend', () => setZoom(instance.getZoom()));
    instance.on('click', (event) => {
      const weather = instance.getLayoutProperty('study-weather', 'visibility') !== 'none'
        ? instance.queryRenderedFeatures(event.point, { layers: ['study-weather'] })[0]
        : undefined;
      if (weather) {
        const { name, summary } = weather.properties as { name: string; summary: string };
        const body = document.createElement('div');
        body.className = 'weather-popup';
        const title = document.createElement('strong');
        title.textContent = `${name} · estimativa de modelo`;
        const text = document.createElement('span');
        text.textContent = summary;
        body.append(title, text);
        new maplibre.Popup({ closeButton: true, maxWidth: '260px' })
          .setLngLat(event.lngLat).setDOMContent(body).addTo(instance);
        return;
      }
      const viirs = instance.getLayoutProperty('study-viirs', 'visibility') !== 'none'
        ? instance.queryRenderedFeatures(event.point, { layers: ['study-viirs', 'study-points'] })[0]
        : undefined;
      if (viirs?.layer.id === 'study-viirs') {
        const { satellite, observedAt, confidence, frp } = viirs.properties as {
          satellite: string; observedAt: string; confidence: string; frp: number;
        };
        const body = document.createElement('div');
        body.className = 'weather-popup';
        const title = document.createElement('strong');
        title.textContent = `VIIRS 375 m · ${satellite} · NASA FIRMS`;
        const text = document.createElement('span');
        const details = [`Passagem ${when.format(new Date(observedAt))}`];
        if (confidence) details.push(`confiança ${VIIRS_CONFIDENCE[confidence] ?? confidence}`);
        if (frp >= 0) details.push(`FRP ${frp.toLocaleString('pt-BR')} MW`);
        text.textContent = `${details.join(' · ')}.`;
        const note = document.createElement('small');
        note.textContent = 'Detecção orbital não confirmada; fonte separada do INPE.';
        body.append(title, text, note);
        new maplibre.Popup({ closeButton: true, maxWidth: '280px' })
          .setLngLat(event.lngLat).setDOMContent(body).addTo(instance);
        return;
      }
      const layersAtPoint = ['study-points', 'study-cells', 'study-fill'].filter(
        (layer) => instance.getLayoutProperty(layer, 'visibility') !== 'none',
      );
      const features = instance.queryRenderedFeatures(event.point, { layers: layersAtPoint });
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
    instance.setFilter('study-cell-selection', ['==', ['get', 'id'], selected ?? '']);
    instance.setFilter('study-point-selection', [
      '==',
      ['get', 'id'],
      selected ?? '',
    ]);
  }, [detections, selected]);
  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance) return;
    const show = (layer: string, visible: boolean) => {
      if (instance.getLayer(layer)) instance.setLayoutProperty(layer, 'visibility', visible ? 'visible' : 'none');
    };
    show('study-points', layers.detections);
    show('study-point-selection', layers.detections);
    show('study-weather', layers.weather && Boolean(weatherPoints?.length));
    (instance.getSource('study-weather') as GeoJSONSource | undefined)?.setData(weatherFeatures(weatherPoints));
    show('study-viirs', Boolean(layers.viirs) && Boolean(viirsPoints?.length));
    (instance.getSource('study-viirs') as GeoJSONSource | undefined)?.setData(viirsFeatures(viirsPoints));
  }, [ready, layers.detections, layers.weather, layers.viirs, weatherPoints, viirsPoints]);
  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance) return;
    (instance.getSource('study-municipalities') as GeoJSONSource | undefined)
      ?.setData(polygons(latest.current.snapshot, choropleth));
  }, [ready, choropleth]);
  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance) return;
    (instance.getSource('study-cells') as GeoJSONSource | undefined)?.setData(cellFeatures(cells));
  }, [ready, cells]);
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
    const cell = latest.current.cells?.cells.find((c) => c.id === selected);
    if (cell) {
      const [lon, lat] = cell.ring[0];
      instance.easeTo({ center: [lon, lat], zoom: Math.max(instance.getZoom(), 11), duration: 0 });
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
      // Under the urban layer, so towns stay readable; from a legible zoom only (ADR0016).
      const below = instance.getLayer('study-urban') ? 'study-urban' : 'study-lines';
      instance.addLayer(
        {
          id: 'study-silviculture',
          type: 'fill',
          source: 'study-silviculture',
          minzoom: PLANTATION_MIN_ZOOM,
          paint: { 'fill-color': palette['--map-forest'], 'fill-opacity': 0.35 },
        },
        below,
      );
      instance.addLayer(
        {
          id: 'study-silviculture-line',
          type: 'line',
          source: 'study-silviculture',
          minzoom: PLANTATION_MIN_ZOOM + 1,
          paint: { 'line-color': palette['--map-forest-line'], 'line-width': 0.6, 'line-opacity': 0.8 },
        },
        below,
      );
    }
    for (const id of ['study-silviculture', 'study-silviculture-line'])
      instance.setLayoutProperty(id, 'visibility', showSilviculture ? 'visible' : 'none');
  }, [ready, silviculture, showSilviculture]);
  useEffect(() => {
    const instance = map.current;
    if (!ready || !urban || !instance || instance.getSource('study-urban')) return;
    instance.addSource('study-urban', { type: 'geojson', data: urban.geometry });
    instance.addLayer(
      { id: 'study-urban', type: 'fill', source: 'study-urban', paint: { 'fill-color': palette['--map-urban'], 'fill-opacity': 0.7 } },
      'study-lines',
    );
    instance.addLayer(
      { id: 'study-urban-line', type: 'line', source: 'study-urban', paint: { 'line-color': palette['--map-urban-line'], 'line-width': 0.8 } },
      'study-lines',
    );
    // Seat names as DOM labels: the style has no glyph server. Decorative; names are in the lists.
    const markers = urban.manifest.seats.map((seat) => {
      const label = document.createElement('span');
      label.className = 'map-seat-label';
      label.textContent = seat.name;
      label.setAttribute('aria-hidden', 'true');
      return new maplibre.Marker({ element: label, anchor: 'left', offset: [8, 0] })
        .setLngLat([seat.longitude, seat.latitude])
        .addTo(instance);
    });
    return () => markers.forEach((marker) => marker.remove());
    // palette only seeds the first paint; paintMap keeps it in step afterwards.
  }, [ready, urban]);
  useEffect(() => {
    if (ready && map.current) paintMap(map.current, palette, Boolean(choropleth));
  }, [ready, palette, choropleth]);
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
        data-urban-ready={Boolean(urban && ready)}
        data-municipality-count={snapshot.municipalities.length}
        data-detection-count={detections.length}
        data-cell-count={cells?.cells.length ?? 0}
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
      <div className="study-map-key" aria-label="Legenda do mapa">
        {cells ? (
          <>
            <strong className="map-key-title">{cells.title}</strong>
            {cells.legend.map((text, index) => (
              <span key={text}>
                <i className="risk-key" data-level={index + 1} aria-hidden="true" />
                {text}
              </span>
            ))}
            {cells.abstainLabel && (
              <span>
                <i className="risk-key" data-level="0" aria-hidden="true" />
                {cells.abstainLabel}
              </span>
            )}
            {cells.note && <span className="map-key-note">{cells.note}</span>}
          </>
        ) : choropleth ? (
          <>
            <strong className="map-key-title">{choropleth.title}</strong>
            {choropleth.legend.map((text, index) => (
              <span key={text}>
                <i className="risk-key" data-level={index + 1} aria-hidden="true" />
                {text}
              </span>
            ))}
          </>
        ) : (
          <span>
            <i className="study-municipality-key" />
            Municípios · IBGE 2023
          </span>
        )}
        {layers.detections && (
          <span>
            <i className="study-point-key" />
            Detecções de calor (INPE)
          </span>
        )}
        {layers.viirs && viirsPoints && (
          <span>
            <i className="viirs-point-key" aria-hidden="true" />
            VIIRS 375 m · NASA FIRMS ·{' '}
            {viirsPoints.length === 0 ? 'nenhum foco no período'
              : `${viirsPoints.length} ${viirsPoints.length === 1 ? 'foco' : 'focos'}`}
          </span>
        )}
        {layers.weather && weatherPoints && weatherPoints.length > 0 && (
          <span>
            <i className="weather-point-key" />
            Clima · estimativa GFS nas sedes
          </span>
        )}
        {layers.silviculture && (
          <span>
            <i className="silviculture-key" />
            Plantio · MapBiomas 2025 · ~30 m
            {silvicultureError
              ? ' · indisponível'
              : !silviculture
                ? ' · carregando'
                : !plantationVisibleAt(zoom)
                  ? ' · aproxime o mapa para ver'
                  : ''}
          </span>
        )}
        {urban && (
          <span>
            <i className="urban-key" aria-hidden="true" />
            Área urbana · IBGE 2019 + OSM
          </span>
        )}
        {layers.silviculture && (
          <small className="map-meaning">Plantio é contexto de cobertura do solo.</small>
        )}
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

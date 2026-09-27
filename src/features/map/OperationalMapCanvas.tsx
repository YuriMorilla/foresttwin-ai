import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { GeoJSONSource, Map as MapLibreMap, MapEventType, MapLayerMouseEvent, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { OperationalMap } from '../../domain/operationalMap';
import type { DetectionMode, VisibleLayers } from '../../domain/mapView';
import { originSummary } from '../../domain/provenance';
import {
  buildDetectionGeoJson, buildPlotGeoJson, buildSensorGeoJson, dangerColor, MAP_LAYER_IDS, MAP_SOURCE_IDS,
} from './layers';
import './map.css';

export type MapCanvasProps = {
  data: OperationalMap;
  selectedPlotId: string | null;
  focusRevision?: number;
  visibleLayers: VisibleLayers;
  detectionMode: DetectionMode;
  onSelectPlot: (id: string) => void;
  onSatelliteFailureChange?: (failed: boolean) => void;
};

const demoImageryUrl = 'https://cloudless.eox.at';
const demoImagery = {
  tileUrl: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg',
  attribution: `EOxCloudless ${demoImageryUrl} by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2020)`,
  dateLabel: 'mosaico Sentinel-2 de 2020',
} as const;

maplibregl.setWorkerUrl(workerUrl);

function imageryConfiguration() {
  const tileUrl = import.meta.env.VITE_FIREOPS_SATELLITE_TILE_URL;
  const attribution = import.meta.env.VITE_FIREOPS_SATELLITE_ATTRIBUTION;
  const dateLabel = import.meta.env.VITE_FIREOPS_SATELLITE_DATE_LABEL;
  return tileUrl && attribution && dateLabel ? { tileUrl, attribution, dateLabel } : demoImagery;
}

function satelliteStyle(tileUrl: string, attribution: string): StyleSpecification {
  return {
    version: 8,
    sources: { satellite: { type: 'raster', tiles: [tileUrl], tileSize: 256, attribution } },
    layers: [{ id: 'satellite', type: 'raster', source: 'satellite' }],
  };
}

const fallbackStyle: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'fallback-background', type: 'background', paint: { 'background-color': '#243936' } }],
};

function source(map: MapLibreMap, id: string): GeoJSONSource | undefined {
  return map.getSource(id) as GeoJSONSource | undefined;
}

function installLayers(map: MapLibreMap, data: OperationalMap): void {
  const inputs = [
    [MAP_SOURCE_IDS.plots, buildPlotGeoJson(data)],
    [MAP_SOURCE_IDS.detections, buildDetectionGeoJson(data)],
    [MAP_SOURCE_IDS.sensors, buildSensorGeoJson(data)],
  ] as const;
  for (const [id, geojson] of inputs) {
    if (source(map, id)) source(map, id)?.setData(geojson);
    else map.addSource(id, { type: 'geojson', data: geojson });
  }
  if (!map.getLayer(MAP_LAYER_IDS.plotFill)) map.addLayer({
    id: MAP_LAYER_IDS.plotFill, type: 'fill', source: MAP_SOURCE_IDS.plots,
    paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.38 },
  });
  if (!map.getLayer(MAP_LAYER_IDS.plotOutline)) map.addLayer({
    id: MAP_LAYER_IDS.plotOutline, type: 'line', source: MAP_SOURCE_IDS.plots,
    paint: { 'line-color': '#f6f9ea', 'line-width': 1.5, 'line-opacity': 0.9 },
  });
  if (!map.getLayer(MAP_LAYER_IDS.simulatedPlotOutline)) map.addLayer({
    id: MAP_LAYER_IDS.simulatedPlotOutline, type: 'line', source: MAP_SOURCE_IDS.plots,
    filter: ['==', ['get', 'dataOrigin'], 'simulated'],
    paint: { 'line-color': '#ffe6a6', 'line-width': 2.5, 'line-dasharray': [2, 2] },
  });
  if (!map.getLayer(MAP_LAYER_IDS.detectionHeatmap)) map.addLayer({
    id: MAP_LAYER_IDS.detectionHeatmap, type: 'heatmap', source: MAP_SOURCE_IDS.detections,
    paint: { 'heatmap-weight': 1, 'heatmap-radius': 28, 'heatmap-intensity': 1.4,
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(255,157,55,0)', 0.4, '#ffb646', 1, '#e64d3d'] },
  });
  if (!map.getLayer(MAP_LAYER_IDS.detectionPoints)) map.addLayer({
    id: MAP_LAYER_IDS.detectionPoints, type: 'circle', source: MAP_SOURCE_IDS.detections,
    paint: { 'circle-radius': 8, 'circle-color': ['case', ['==', ['get', 'dataOrigin'], 'simulated'], '#f37f3b', '#d665d7'], 'circle-stroke-color': '#fff6dd', 'circle-stroke-width': 2 },
  });
  if (!map.getLayer(MAP_LAYER_IDS.sensors)) map.addLayer({
    id: MAP_LAYER_IDS.sensors, type: 'circle', source: MAP_SOURCE_IDS.sensors,
    paint: { 'circle-radius': 6, 'circle-color': ['case', ['==', ['get', 'dataOrigin'], 'simulated'], '#7dd9e8', '#6c8eff'], 'circle-stroke-color': '#122f37', 'circle-stroke-width': 2 },
  });
}

function updatePresentation(map: MapLibreMap, data: OperationalMap, selectedPlotId: string | null, visibleLayers: VisibleLayers, detectionMode: DetectionMode): void {
  const mixed = originSummary(data) === 'mixed';
  const visibility = (id: string, shown: boolean) => {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', shown ? 'visible' : 'none');
  };
  map.setFilter(MAP_LAYER_IDS.plotOutline, mixed ? ['==', ['get', 'dataOrigin'], 'external'] : null);
  map.setFilter(MAP_LAYER_IDS.detectionHeatmap, mixed ? ['==', ['get', 'dataOrigin'], 'external'] : null);
  map.setFilter(MAP_LAYER_IDS.detectionPoints, mixed && detectionMode === 'heatmap' ? ['==', ['get', 'dataOrigin'], 'simulated'] : null);
  visibility(MAP_LAYER_IDS.plotFill, visibleLayers.plots);
  visibility(MAP_LAYER_IDS.plotOutline, visibleLayers.plots);
  visibility(MAP_LAYER_IDS.simulatedPlotOutline, visibleLayers.plots && mixed);
  visibility(MAP_LAYER_IDS.detectionPoints, visibleLayers.detections && (detectionMode === 'points' || mixed));
  visibility(MAP_LAYER_IDS.detectionHeatmap, visibleLayers.detections && detectionMode === 'heatmap');
  visibility(MAP_LAYER_IDS.sensors, visibleLayers.sensors);
  if (map.getLayer(MAP_LAYER_IDS.plotOutline)) {
    map.setPaintProperty(MAP_LAYER_IDS.plotOutline, 'line-width', ['case', ['==', ['get', 'plotId'], selectedPlotId ?? ''], 4, 1.5]);
    map.setPaintProperty(MAP_LAYER_IDS.simulatedPlotOutline, 'line-width', ['case', ['==', ['get', 'plotId'], selectedPlotId ?? ''], 4, 2.5]);
  }
}

function linkedDemoAttribution(attribution: string) {
  const urlStart = attribution.indexOf(demoImageryUrl);
  return <>{attribution.slice(0, urlStart)}<a href={demoImageryUrl}>{demoImageryUrl}</a>{attribution.slice(urlStart + demoImageryUrl.length)}</>;
}

function updateMobilePadding(map: MapLibreMap, selectedPlotId: string | null): void {
  const bottom = window.matchMedia('(max-width: 900px)').matches
    ? window.innerHeight * (selectedPlotId ? 0.62 : 0.43)
    : 0;
  map.setPadding({ top: 0, right: 0, bottom, left: 0 });
}

function focusPlot(map: MapLibreMap, data: OperationalMap, plotId: string): void {
  const plot = data.plots.find((item) => item.id === plotId);
  if (!plot) return;
  const positions = plot.geometry.coordinates.flat();
  const longitudes = positions.map(([longitude]) => longitude);
  const latitudes = positions.map(([, latitude]) => latitude);
  map.easeTo({
    center: [(Math.min(...longitudes) + Math.max(...longitudes)) / 2, (Math.min(...latitudes) + Math.max(...latitudes)) / 2],
    duration: 0,
  });
}

export function OperationalMapCanvas({ data, selectedPlotId, focusRevision = 0, visibleLayers, detectionMode, onSelectPlot, onSatelliteFailureChange }: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const latest = useRef({ data, selectedPlotId, visibleLayers, detectionMode, onSelectPlot, onSatelliteFailureChange });
  latest.current = { data, selectedPlotId, visibleLayers, detectionMode, onSelectPlot, onSatelliteFailureChange };
  const [satelliteFailed, setSatelliteFailed] = useState(false);
  const [renderReady, setRenderReady] = useState(false);
  const imagery = imageryConfiguration();
  const provenance = originSummary(data);

  useEffect(() => {
    if (!containerRef.current) return;
    latest.current.onSatelliteFailureChange?.(false);
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: satelliteStyle(imagery.tileUrl, imagery.attribution),
      center: [latest.current.data.farm.center.longitude, latest.current.data.farm.center.latitude],
      zoom: 13,
      attributionControl: { compact: false },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl(), 'bottom-right');
    const sync = () => {
      const current = latest.current;
      installLayers(map, current.data);
      updatePresentation(map, current.data, current.selectedPlotId, current.visibleLayers, current.detectionMode);
      updateMobilePadding(map, current.selectedPlotId);
    };
    const onResize = () => updateMobilePadding(map, latest.current.selectedPlotId);
    const selectPlot = (event: MapLayerMouseEvent) => {
      const plotId = event.features?.[0]?.properties?.plotId;
      if (typeof plotId === 'string') latest.current.onSelectPlot(plotId);
    };
    const onError = (event: MapEventType['error']) => {
      const failure = event as unknown as { sourceId?: string; error?: { message?: string } };
      const tileHost = new URL(imagery.tileUrl, window.location.href).host;
      if (failure.sourceId === 'satellite' || (tileHost && failure.error?.message?.includes(tileHost))) {
        setRenderReady(false);
        setSatelliteFailed(true);
        latest.current.onSatelliteFailureChange?.(true);
        map.setStyle(fallbackStyle);
      }
    };
    const onIdle = () => {
      if (map.getLayer(MAP_LAYER_IDS.plotFill)) setRenderReady(true);
    };
    map.on('load', sync);
    map.on('style.load', sync);
    map.on('idle', onIdle);
    map.on('click', MAP_LAYER_IDS.plotFill, selectPlot);
    map.on('error', onError);
    window.addEventListener('resize', onResize);
    onResize();
    return () => {
      map.off('load', sync);
      map.off('style.load', sync);
      map.off('idle', onIdle);
      map.off('click', MAP_LAYER_IDS.plotFill, selectPlot);
      map.off('error', onError);
      window.removeEventListener('resize', onResize);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getSource(MAP_SOURCE_IDS.plots)) {
      installLayers(map, data);
      updatePresentation(map, data, selectedPlotId, visibleLayers, detectionMode);
    }
    if (map) updateMobilePadding(map, selectedPlotId);
  }, [data, selectedPlotId, visibleLayers, detectionMode]);

  useEffect(() => {
    if (selectedPlotId && mapRef.current) focusPlot(mapRef.current, data, selectedPlotId);
  }, [data, selectedPlotId, focusRevision]);

  return <div className="operational-map-shell">
    <div ref={containerRef} className="operational-map-canvas" data-render-ready={renderReady} aria-label="Mapa operacional de talhões e detecções orbitais não confirmadas" />
    <div className="operational-map-legend" aria-label="Legenda do mapa">
      <strong>Perigo de incêndio</strong>
      <span><i style={{ backgroundColor: dangerColor('low') }} />Baixo</span>
      <span><i style={{ backgroundColor: dangerColor('moderate') }} />Moderado</span>
      <span><i style={{ backgroundColor: dangerColor('high') }} />Alto</span>
      <span><i style={{ backgroundColor: dangerColor('insufficient_data') }} />Dados insuficientes</span>
      {provenance === 'mixed' ? <>
        <span><i className="operational-map-detection-key" />Detecção orbital não confirmada · simulada</span>
        <span><i className="operational-map-detection-key external" />Detecção orbital não confirmada · externa</span>
        <span><i className="operational-map-sensor-key" />Sensor simulado</span>
        <span><i className="operational-map-sensor-key external" />Sensor externo</span>
        <span><i className="operational-map-simulated-outline-key" />Contorno tracejado: geometria de talhão simulada</span>
        {detectionMode === 'heatmap' && <small>Heatmap: somente detecções externas; simulações permanecem como pontos.</small>}
      </> : <>
        <span><i className={`operational-map-detection-key${provenance === 'external' ? ' external' : ''}`} />Detecção orbital não confirmada · {provenance === 'simulated' ? 'simulada' : 'externa'}</span>
        {detectionMode === 'heatmap' && <small>{provenance === 'simulated' ? 'Heatmap demonstrativo: detecções simuladas.' : 'Heatmap: detecções externas não confirmadas.'}</small>}
      </>}
      <small>Prioridade operacional no painel do talhão.</small>
    </div>
    <div className="operational-map-credits">
      <span>{provenance === 'simulated' ? 'Dados operacionais simulados' : provenance === 'external' ? 'Dados operacionais externos' : 'Dados operacionais mistos — incluem simulações'}</span>
      <span>Imagem base: {imagery === demoImagery ? linkedDemoAttribution(imagery.attribution) : imagery.attribution}, {imagery.dateLabel}. Não representa observação atual.</span>
    </div>
    {satelliteFailed && <div className="operational-map-notice" role="status">
      Imagem de satélite indisponível. Base cartográfica simplificada ativa; talhões e observações continuam visíveis.
    </div>}
  </div>;
}

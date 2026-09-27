// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoScenario } from '../../../src/demo/scenario';
import { MAP_LAYER_IDS, MAP_SOURCE_IDS } from '../../../src/features/map/layers';

type Handler = (event?: { features?: { properties?: { plotId?: string } }[]; sourceId?: string; error?: { message?: string } }) => void;
const { MapDouble } = vi.hoisted(() => { class MapDouble {
  static instances: MapDouble[] = [];
  listeners = new Map<string, Set<Handler>>();
  sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  layers = new Set<string>();
  layerSpecs = new Map<string, { paint?: Record<string, unknown>; filter?: unknown }>();
  layerSources = new Map<string, string>();
  options: { style: { sources?: Record<string, { tiles?: string[]; attribution?: string }> } };
  remove = vi.fn();
  setLayoutProperty = vi.fn();
  setFilter = vi.fn();
  setPaintProperty = vi.fn();
  setPadding = vi.fn();
  easeTo = vi.fn();
  setStyle = vi.fn();
  addControl = vi.fn();
  constructor(options: MapDouble['options']) { this.options = options; MapDouble.instances.push(this); }
  on(event: string, layerOrHandler: string | Handler, handler?: Handler) {
    const key = handler ? `${event}:${layerOrHandler}` : event;
    const callbacks = this.listeners.get(key) ?? new Set();
    callbacks.add(handler ?? layerOrHandler as Handler);
    this.listeners.set(key, callbacks);
    return this;
  }
  off(event: string, layerOrHandler: string | Handler, handler?: Handler) {
    this.listeners.get(handler ? `${event}:${layerOrHandler}` : event)?.delete(handler ?? layerOrHandler as Handler);
    return this;
  }
  emit(event: string, detail?: Parameters<Handler>[0], layer?: string) {
    for (const handler of this.listeners.get(layer ? `${event}:${layer}` : event) ?? []) handler(detail);
  }
  addSource(id: string) { this.sources.set(id, { setData: vi.fn() }); }
  getSource(id: string) { return this.sources.get(id); }
  addLayer(layer: { id: string; source?: string; paint?: Record<string, unknown>; filter?: unknown }) { this.layers.add(layer.id); this.layerSpecs.set(layer.id, layer); if (layer.source) this.layerSources.set(layer.id, layer.source); }
  getLayer(id: string) { return this.layers.has(id) ? { id } : undefined; }
}
return { MapDouble }; });

vi.mock('maplibre-gl', () => ({
  Map: MapDouble, NavigationControl: class {}, setWorkerUrl: vi.fn(),
}));

import { OperationalMapCanvas } from '../../../src/features/map/OperationalMapCanvas';

const data = createDemoScenario();
const visibleLayers = { plots: true, detections: true, sensors: true };
beforeEach(() => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false }))));
afterEach(() => { cleanup(); MapDouble.instances.length = 0; vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('OperationalMapCanvas', () => {
  it('shows the required EOxCloudless 2020 attribution and provider link', () => {
    render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const requiredAttribution = 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2020)';
    expect(MapDouble.instances[0].options.style.sources?.satellite.attribution).toBe(requiredAttribution);
    const credit = document.querySelector('.operational-map-credits');
    expect(credit?.textContent).toContain(requiredAttribution);
    const link = screen.getByRole('link', { name: 'https://cloudless.eox.at' });
    expect(link.getAttribute('href')).toBe('https://cloudless.eox.at');
    expect(credit?.contains(link)).toBe(true);
  });

  it('starts a satellite map with source attribution and separate operational layers', () => {
    render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    expect(map.options.style.sources?.satellite.tiles?.[0]).toContain('s2cloudless-2020');
    act(() => map.emit('load'));
    expect([...map.sources.keys()]).toEqual(Object.values(MAP_SOURCE_IDS));
    expect(map.layers.has(MAP_LAYER_IDS.detectionPoints)).toBe(true);
    expect(map.layers.has(MAP_LAYER_IDS.detectionHeatmap)).toBe(true);
    expect(map.layerSources.get(MAP_LAYER_IDS.detectionPoints)).toBe(MAP_SOURCE_IDS.detections);
    expect(map.layerSources.get(MAP_LAYER_IDS.detectionHeatmap)).toBe(MAP_SOURCE_IDS.detections);
    expect(screen.getByText(/EOX.*2020/i)).toBeTruthy();
    expect(screen.getByText(/dados operacionais simulados/i)).toBeTruthy();
    expect(screen.getByText(/Perigo de incêndio/i)).toBeTruthy();
    expect(screen.getByText(/Detecção orbital não confirmada/i)).toBeTruthy();
  });

  it('labels mixed map provenance when the envelope is external but its records are simulated', () => {
    render(<OperationalMapCanvas data={{ ...data, data_origin: 'external' }} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    expect(screen.getByText('Dados operacionais mistos — incluem simulações')).toBeTruthy();
    expect(screen.queryByText('Dados operacionais externos')).toBeNull();
  });

  it('distinguishes mixed feature origins and keeps simulated detections out of the heatmap', () => {
    const mixed = {
      ...data,
      data_origin: 'external' as const,
      plots: data.plots.map((plot, index) => index === 0 ? { ...plot, data_origin: 'external' as const } : plot),
      detections: data.detections.map((detection, index) => index === 0 ? { ...detection, data_origin: 'external' as const } : detection),
      sensors: data.sensors.map((sensor) => ({ ...sensor, data_origin: 'external' as const })),
    };
    render(<OperationalMapCanvas data={mixed} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="heatmap" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('load'));

    expect(map.layerSpecs.get(MAP_LAYER_IDS.detectionPoints)?.paint?.['circle-color']).toEqual(['case', ['==', ['get', 'dataOrigin'], 'simulated'], '#f37f3b', '#d665d7']);
    expect(map.layerSpecs.get(MAP_LAYER_IDS.sensors)?.paint?.['circle-color']).toEqual(['case', ['==', ['get', 'dataOrigin'], 'simulated'], '#7dd9e8', '#6c8eff']);
    expect(map.layerSpecs.get('fireops-plot-simulated-outline')).toMatchObject({ paint: { 'line-dasharray': [2, 2] } });
    expect(map.setFilter).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionHeatmap, ['==', ['get', 'dataOrigin'], 'external']);
    expect(map.setFilter).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionPoints, ['==', ['get', 'dataOrigin'], 'simulated']);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionPoints, 'visibility', 'visible');
    expect(map.setFilter).toHaveBeenCalledWith(MAP_LAYER_IDS.plotOutline, ['==', ['get', 'dataOrigin'], 'external']);
    expect(screen.getByText('Heatmap: somente detecções externas; simulações permanecem como pontos.')).toBeTruthy();
    expect(screen.getByText('Contorno tracejado: geometria de talhão simulada')).toBeTruthy();
  });

  it('keeps the all-simulated demo heatmap and hides its detection points', () => {
    render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="heatmap" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('load'));
    expect(map.setFilter).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionHeatmap, null);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionHeatmap, 'visibility', 'visible');
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionPoints, 'visibility', 'none');
    expect(screen.getByText('Heatmap demonstrativo: detecções simuladas.')).toBeTruthy();
  });

  it('uses a configured licensed imagery source with its own attribution and date', () => {
    vi.stubEnv('VITE_FIREOPS_SATELLITE_TILE_URL', 'https://licensed.example/{z}/{x}/{y}.png');
    vi.stubEnv('VITE_FIREOPS_SATELLITE_ATTRIBUTION', 'Licensed provider');
    vi.stubEnv('VITE_FIREOPS_SATELLITE_DATE_LABEL', '2026-08');
    render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const source = MapDouble.instances[0].options.style.sources?.satellite;
    expect(source?.tiles).toEqual(['https://licensed.example/{z}/{x}/{y}.png']);
    expect(screen.getByText(/Licensed provider.*2026-08/i)).toBeTruthy();
    act(() => MapDouble.instances[0].emit('error', { error: { message: 'Failed to load https://licensed.example/12/1432/2314.png' } }));
    expect(screen.getByRole('status').textContent).toMatch(/imagem de satélite indisponível/i);
  });

  it('falls back when a relative configured tile source reports an error', () => {
    vi.stubEnv('VITE_FIREOPS_SATELLITE_TILE_URL', '/tiles/{z}/{x}/{y}.png');
    vi.stubEnv('VITE_FIREOPS_SATELLITE_ATTRIBUTION', 'Licensed local tiles');
    vi.stubEnv('VITE_FIREOPS_SATELLITE_DATE_LABEL', '2026-08');
    render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('load'));
    act(() => map.emit('error', { sourceId: 'satellite' }));
    expect(screen.getByRole('status').textContent).toMatch(/imagem de satélite indisponível/i);
    expect(map.setStyle).toHaveBeenCalledWith(expect.objectContaining({ version: 8, sources: {} }));
  });

  it('updates visibility and detection mode on the same map instance', () => {
    const { rerender } = render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('load'));
    rerender(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={{ ...visibleLayers, detections: false, sensors: false }} detectionMode="heatmap" onSelectPlot={vi.fn()} />);
    expect(MapDouble.instances).toHaveLength(1);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionPoints, 'visibility', 'none');
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionHeatmap, 'visibility', 'none');
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.sensors, 'visibility', 'none');
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.plotFill, 'visibility', 'visible');
    rerender(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="heatmap" onSelectPlot={vi.fn()} />);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionHeatmap, 'visibility', 'visible');
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.detectionPoints, 'visibility', 'none');
  });

  it('refreshes GeoJSON data and calls selection when a plot is clicked', () => {
    const onSelectPlot = vi.fn();
    const { rerender } = render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={onSelectPlot} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('load'));
    act(() => map.emit('click', { features: [{ properties: { plotId: 'plot-03' } }] }, MAP_LAYER_IDS.plotFill));
    expect(onSelectPlot).toHaveBeenCalledWith('plot-03');
    rerender(<OperationalMapCanvas data={{ ...data, detections: [] }} selectedPlotId="plot-03" visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={onSelectPlot} />);
    expect(map.sources.get(MAP_SOURCE_IDS.detections)?.setData).toHaveBeenCalledWith({ type: 'FeatureCollection', features: [] });
    expect(map.setPaintProperty).toHaveBeenCalledWith(MAP_LAYER_IDS.plotOutline, 'line-width', expect.any(Array));
  });

  it('switches to a local fallback style and warns when satellite tiles fail', () => {
    render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('error', { error: { message: 'Failed to load https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857' } }));
    expect(screen.getByRole('status').textContent).toMatch(/imagem de satélite indisponível/i);
    expect(map.setStyle).toHaveBeenCalledWith(expect.objectContaining({ version: 8, sources: {} }));
    act(() => map.emit('style.load'));
    expect(map.layers.has(MAP_LAYER_IDS.plotFill)).toBe(true);
  });

  it('disposes the map and registered handlers on unmount', () => {
    const { unmount } = render(<OperationalMapCanvas data={data} selectedPlotId={null} visibleLayers={visibleLayers} detectionMode="points" onSelectPlot={vi.fn()} />);
    const map = MapDouble.instances[0];
    act(() => map.emit('load'));
    unmount();
    expect(map.remove).toHaveBeenCalledTimes(1);
    expect([...map.listeners.values()].every((handlers) => handlers.size === 0)).toBe(true);
  });
});

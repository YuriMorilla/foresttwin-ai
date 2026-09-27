import type { FeatureCollection, Point, Polygon } from 'geojson';
import type { OperationalMap } from '../../domain/operationalMap';

export const MAP_SOURCE_IDS = { plots: 'fireops-plots', detections: 'fireops-detections', sensors: 'fireops-sensors' } as const;
export const MAP_LAYER_IDS = {
  plotFill: 'fireops-plot-fill', plotOutline: 'fireops-plot-outline', simulatedPlotOutline: 'fireops-plot-simulated-outline',
  detectionPoints: 'fireops-detection-points', detectionHeatmap: 'fireops-detection-heatmap',
  sensors: 'fireops-sensors-circle',
} as const;

export type DangerLevel = 'low' | 'moderate' | 'high' | 'insufficient_data';

export function dangerColor(level: DangerLevel): string {
  switch (level) {
    case 'low': return '#5dbb63';
    case 'moderate': return '#f8c44f';
    case 'high': return '#ef674c';
    case 'insufficient_data': return '#a2aab2';
  }
}

export type PlotProperties = {
  plotId: string;
  name: string;
  danger: DangerLevel;
  priority: string;
  color: string;
  dataOrigin: string;
};

export type DetectionProperties = {
  detectionId: string;
  kind: 'orbital_unconfirmed';
  source: string;
  observedAt: string;
  dataOrigin: string;
};

export type SensorProperties = { sensorId: string; kind: 'weather_station'; dataOrigin: string };

export function buildPlotGeoJson(data: OperationalMap): FeatureCollection<Polygon, PlotProperties> {
  return {
    type: 'FeatureCollection',
    features: data.plots.map((plot) => {
      const assessment = data.dangers.find((item) => item.plot_id === plot.id);
      const danger = assessment && assessment.quality.status !== 'insufficient'
        ? assessment.level
        : 'insufficient_data';
      return {
        type: 'Feature' as const,
        id: plot.id,
        geometry: { type: 'Polygon' as const, coordinates: plot.geometry.coordinates },
        properties: {
          plotId: plot.id,
          name: plot.name,
          danger,
          priority: data.priorities.find((item) => item.plot_id === plot.id)?.level ?? 'insufficient_data',
          color: dangerColor(danger),
          dataOrigin: plot.data_origin,
        },
      };
    }),
  };
}

export function buildDetectionGeoJson(data: OperationalMap): FeatureCollection<Point, DetectionProperties> {
  return {
    type: 'FeatureCollection',
    features: data.detections.map((detection) => ({
      type: 'Feature',
      id: detection.id,
      geometry: { type: 'Point', coordinates: [detection.location.longitude, detection.location.latitude] },
      properties: {
        detectionId: detection.id,
        kind: detection.kind,
        source: detection.source,
        observedAt: detection.observed_at,
        dataOrigin: detection.data_origin,
      },
    })),
  };
}

export function buildSensorGeoJson(data: OperationalMap): FeatureCollection<Point, SensorProperties> {
  return {
    type: 'FeatureCollection',
    features: data.sensors.map((sensor) => ({
      type: 'Feature',
      id: sensor.id,
      geometry: { type: 'Point', coordinates: [sensor.location.longitude, sensor.location.latitude] },
      properties: { sensorId: sensor.id, kind: sensor.kind, dataOrigin: sensor.data_origin },
    })),
  };
}

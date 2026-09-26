import { parseOperationalMap, type OperationalMap } from '../domain/operationalMap';
import { areaM2ForWgs84Polygon, type Position } from '../domain/projectedGeometry';

export const DEMO_AS_OF = '2026-09-26T12:00:00Z';

const origin = 'simulated' as const;
const goodQuality = { status: 'good' as const, source: 'fictional-demo' };
const limitedQuality = { status: 'limited' as const, source: 'fictional-demo' };
const insufficientQuality = { status: 'insufficient' as const, source: 'fictional-demo', notes: 'Observações insuficientes para classificar perigo.' };
const plotIds = Array.from({ length: 6 }, (_, index) => `plot-0${index + 1}`);
const priorityLevels = ['low', 'moderate', 'high', 'moderate', 'high', 'insufficient_data'] as const;
const dangerLevels = ['low', 'moderate', 'high', 'moderate', 'high'] as const;
const nearestDetections = [null, 'detection-01', null, 'detection-02', 'detection-03', null];

function plotGeometry(index: number) {
  const west = -47.12 + index * 0.008;
  const south = -22.11;
  const east = west + 0.005;
  const north = south + 0.005;
  const coordinates: Position[][] = [[[west, south], [east, south], [east, north], [west, north], [west, south]]];
  return {
    type: 'Polygon' as const,
    coordinates,
    srid: 4326 as const,
    version: 'v1',
    valid_from: '2026-01-01T00:00:00Z',
    valid_to: null,
    area_m2: areaM2ForWgs84Polygon(coordinates),
  };
}

const scenario = {
  schema_version: '1.0',
  as_of: DEMO_AS_OF,
  data_origin: origin,
  farm: {
    id: 'demo-farm-01',
    name: 'Fazenda Horizonte (fictícia)',
    center: { longitude: -47.098, latitude: -22.107 },
    data_origin: origin,
  },
  plots: plotIds.map((id, index) => ({
    id,
    farm_id: 'demo-farm-01',
    name: `Talhão 0${index + 1}`,
    geometry: plotGeometry(index),
    data_origin: origin,
    quality: index === 5 ? insufficientQuality : goodQuality,
  })),
  detections: [1, 3, 4].map((plotIndex, index) => ({
    id: `detection-0${index + 1}`,
    kind: 'orbital_unconfirmed' as const,
    location: { longitude: -47.1175 + plotIndex * 0.008, latitude: -22.1075 },
    observed_at: `2026-09-26T${String(8 + index).padStart(2, '0')}:00:00Z`,
    available_at: `2026-09-26T${String(8 + index).padStart(2, '0')}:20:00Z`,
    ingested_at: `2026-09-26T${String(8 + index).padStart(2, '0')}:25:00Z`,
    source: 'fictional-orbital-demo',
    data_origin: origin,
    quality: goodQuality,
  })),
  dangers: plotIds.slice(0, 5).map((plotId, index) => ({
    plot_id: plotId,
    level: dangerLevels[index],
    observed_at: '2026-09-26T09:00:00Z',
    available_at: '2026-09-26T09:30:00Z',
    ingested_at: '2026-09-26T09:35:00Z',
    model_version: 'fictional-rule-v1',
    data_origin: origin,
    quality: index === 4 ? limitedQuality : goodQuality,
  })),
  priorities: plotIds.map((plotId, index) => ({
    plot_id: plotId,
    level: priorityLevels[index],
    policy_version: 'fictional-policy-v1',
    reason_codes: index === 5
      ? [{ code: 'INSUFFICIENT_DATA', text: 'Dados insuficientes para atribuir prioridade demonstrativa.' }]
      : [{ code: priorityLevels[index] === 'high' ? 'DEMO_HIGH_DANGER' : 'DEMO_ENVIRONMENT', text: 'Condições ambientais fictícias para demonstração.' }],
    nearest_detection: nearestDetections[index] === null ? null : {
      detection_id: nearestDetections[index],
      distance_m: 0,
      method: 'projected_utm' as const,
      unit: 'm' as const,
    },
    data_origin: origin,
    quality: index === 5 ? insufficientQuality : goodQuality,
  })),
  sensors: [{
    id: 'sensor-01', kind: 'weather_station', location: { longitude: -47.098, latitude: -22.107 },
    temperature_c: 31.2, relative_humidity_pct: 26,
    observed_at: '2026-09-26T09:00:00Z', available_at: '2026-09-26T09:02:00Z', ingested_at: '2026-09-26T09:03:00Z',
    data_origin: origin, quality: goodQuality,
  }],
  history: [{
    id: 'history-01', plot_id: 'plot-03', kind: 'demonstration_note',
    text: 'Registro fictício de revisão de condições. Nenhuma ocorrência validada em campo.',
    observed_at: '2026-09-26T08:00:00Z', available_at: '2026-09-26T08:00:00Z', ingested_at: '2026-09-26T08:01:00Z',
    data_origin: origin,
  }],
};

export function createDemoScenario(): OperationalMap {
  return parseOperationalMap(scenario);
}

import type { OperationalMap } from './operationalMap';

export type DataOrigin = OperationalMap['data_origin'];
export type OriginSummary = DataOrigin | 'mixed';

export function originSummary(data: OperationalMap): OriginSummary {
  const origins: DataOrigin[] = [
    data.data_origin,
    data.farm.data_origin,
    ...data.plots.map((record) => record.data_origin),
    ...data.detections.map((record) => record.data_origin),
    ...data.dangers.map((record) => record.data_origin),
    ...data.priorities.map((record) => record.data_origin),
    ...data.sensors.map((record) => record.data_origin),
    ...data.history.map((record) => record.data_origin),
  ];
  return origins.every((origin) => origin === origins[0]) ? origins[0] : 'mixed';
}

export function originSummaryLabel(data: OperationalMap): string {
  switch (originSummary(data)) {
    case 'simulated': return 'Dados simulados — demonstração';
    case 'external': return 'Dados externos · via API';
    case 'mixed': return 'Dados mistos — incluem simulações';
  }
}

export function recordOriginLabel(origin: DataOrigin): string {
  return origin === 'simulated' ? 'simulada' : 'externa';
}

import type { LiveSnapshot } from './liveSchema';

export type Detection = LiveSnapshot['detections'][number];
export type Review = {
  detection_id: string;
  at: string;
  actor: string;
  note: string;
  status: string;
};
export type Filters = {
  municipality: string;
  hours: number;
  review: 'all' | 'pending' | 'reviewed';
};

export function filterDetections(
  snapshot: LiveSnapshot,
  filters: Filters,
  reviews: Review[],
) {
  const reviewed = new Set(reviews.map((review) => review.detection_id));
  const cutoff = Date.parse(snapshot.as_of) - filters.hours * 3600_000;
  return snapshot.detections
    .filter(
      (detection) =>
        (!filters.municipality ||
          detection.municipality_code === filters.municipality) &&
        (!filters.hours || Date.parse(detection.observed_at) >= cutoff) &&
        (filters.review === 'all' ||
          reviewed.has(detection.id) === (filters.review === 'reviewed')),
    )
    .sort(
      (a, b) =>
        Date.parse(b.observed_at) - Date.parse(a.observed_at) ||
        a.id.localeCompare(b.id),
    );
}

export function detectionsCsv(
  detections: Detection[],
  municipalities: Record<string, string>,
  reviews: Review[],
) {
  function cell(value: string | number) {
    const text = String(value);
    const isFormula =
      typeof value === 'string' &&
      (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text));
    const safe = isFormula ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }
  const rows = [
    [
      'id',
      'municipio',
      'codigo_ibge',
      'observado_utc',
      'obtido_utc',
      'latitude',
      'longitude',
      'satelite',
      'revisao_local',
      'fonte',
      'sha256',
    ],
    ...detections.map((d) => [
      d.id,
      municipalities[d.municipality_code],
      d.municipality_code,
      d.observed_at,
      d.available_at,
      d.latitude,
      d.longitude,
      d.satellite,
      reviews.filter((r) => r.detection_id === d.id).at(-1)?.status ??
        'A verificar',
      d.source_url,
      d.sha256,
    ]),
  ];
  return '\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n');
}

export function downloadFile(content: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function displayTime(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

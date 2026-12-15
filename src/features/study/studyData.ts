/** What the history screen needs from either the 2025 study snapshot or a yearly slice. */
export type HistoryDetection = {
  id: string;
  source_id: string;
  observed_at: string;
  available_at: string;
  latitude: number;
  longitude: number;
  municipality_code: string;
  source_municipality: string;
  source_disagreement: boolean;
  on_boundary: boolean;
};
export type HistorySource = { id: string; url: string; sha256: string; attribution: string; kind?: string; retrieved_at?: string };
export type HistoryView = {
  municipalities: { code: string; name: string; source_id: string }[];
  sources: HistorySource[];
};

export function monthlyCounts(detections: Pick<HistoryDetection, 'observed_at'>[]) {
  return Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    label: [
      'Jan',
      'Fev',
      'Mar',
      'Abr',
      'Mai',
      'Jun',
      'Jul',
      'Ago',
      'Set',
      'Out',
      'Nov',
      'Dez',
    ][index],
    count: detections.filter(
      (d) => Number(d.observed_at.slice(5, 7)) === index + 1,
    ).length,
  }));
}

export function studyCsv(
  snapshot: HistoryView,
  detections: HistoryDetection[],
) {
  function cell(value: string | number) {
    const text = String(value);
    const safe =
      typeof value === 'string' &&
      (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))
        ? `'${text}`
        : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }
  const rows = [
    [
      'id',
      'municipio',
      'ibge',
      'passagem_utc',
      'obtencao_utc',
      'latitude',
      'longitude',
      'fonte',
      'sha256',
    ],
    ...detections.map((d) => {
      const source = snapshot.sources.find((s) => s.id === d.source_id);
      return [
        d.id,
        snapshot.municipalities.find((m) => m.code === d.municipality_code)
          ?.name ?? '',
        d.municipality_code,
        d.observed_at,
        d.available_at,
        d.latitude,
        d.longitude,
        source?.url ?? '',
        source?.sha256 ?? '',
      ];
    }),
  ];
  return '\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n');
}

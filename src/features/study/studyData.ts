import type { StudySnapshot } from '../../study/studySchema';

export function monthlyCounts(detections: StudySnapshot['detections']) {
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
  snapshot: StudySnapshot,
  detections: StudySnapshot['detections'],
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

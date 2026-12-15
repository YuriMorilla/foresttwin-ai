import type { Choropleth } from '../study/mapLayers';

/** Fixed, documented bins (upper bounds) so a colour always means the same range. */
export const RISK_BINS = [0.05, 0.1, 0.2, 0.4, 1] as const;
const pct = (value: number) => `${Math.round(value * 100)}%`;
const LEGEND = RISK_BINS.map((upper, index) =>
  index === 0 ? `Nível 1 · menos de ${pct(upper)}`
    : index === RISK_BINS.length - 1 ? `Nível 5 · ${pct(RISK_BINS[index - 1])} ou mais`
      : `Nível ${index + 1} · ${pct(RISK_BINS[index - 1])} a ${pct(upper)}`);

type Row = { municipality_code: string; probability: number | null; status: string };

/** Municipality → level 1–5. Abstentions get no level and keep the neutral land colour. */
export function forecastChoropleth(rows: Row[]): Choropleth {
  const levels: Record<string, number> = {};
  for (const row of rows) {
    if (row.status !== 'issued' || row.probability === null) continue;
    levels[row.municipality_code] = RISK_BINS.findIndex((upper) => row.probability! < upper) + 1 || RISK_BINS.length;
  }
  return { levels, legend: LEGEND, title: 'Chance de detecção orbital em 72 h' };
}

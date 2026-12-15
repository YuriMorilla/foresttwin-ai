import type { WeatherSnapshot } from '../live/weatherState';
import type { WeatherPoint } from '../study/mapLayers';

const number = (value: number | null, unit: string) =>
  value === null ? null : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${unit}`;
const time = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

/** Model-estimate points for the map; unavailable values are said, never shown as zero. */
export function weatherPoints(data: WeatherSnapshot | null): WeatherPoint[] {
  return (data?.model_locations ?? []).map((row) => {
    const parts = [
      number(row.temperature_c, '°C'),
      row.humidity_pct === null ? null : `umidade ${number(row.humidity_pct, '%')}`,
      row.wind_kmh === null ? null : `vento ${number(row.wind_kmh, 'km/h')}`,
    ].filter(Boolean);
    const valid = row.valid_at ? ` · válido ${time.format(Date.parse(row.valid_at))}` : '';
    return {
      code: row.code,
      name: row.name,
      longitude: row.longitude,
      latitude: row.latitude,
      summary: parts.length ? `${parts.join(' · ')}${valid}` : 'Valores indisponíveis nesta consulta.',
    };
  });
}

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { PanelSkeleton } from '../../app/Skeletons';

export { RecentWeather } from '../live/RecentWeather';

const metric = z.object({ samples: z.number().int().nonnegative(), positives: z.number().int().nonnegative(), ap: z.number().min(0).max(1).nullable(), brier: z.number().min(0).max(1).nullable(), precision: z.number().nullable(), recall: z.number().nullable() });
const predictors = z.object({ monthly: metric, calendar: metric, weather: metric });
const municipalityNames: Record<string, string> = { '5000203': 'Água Clara', '5002308': 'Brasilândia', '5004403': 'Inocência', '5007802': 'Selvíria', '5008305': 'Três Lagoas' };
const experiment = z.object({ schema_version: z.literal('1.0'), kind: z.literal('weather_experiment'), generated_at: z.string(), sample_count: z.number(), features: z.array(z.string()), metrics: z.object({ temporal_test: predictors, spatial_test: predictors }), conclusion: z.object({ text: z.string(), weather_improves_calendar: z.record(z.string(), z.boolean()), independent_test_completed: z.boolean() }), daily_coverage: z.array(z.object({ municipality_code: z.string(), year: z.number(), days: z.number(), complete_weather_days: z.number() })), sources: z.array(z.unknown()), station_mapping: z.array(z.object({ municipality_code: z.string(), distance_m: z.number(), eligible: z.boolean(), station: z.object({ code: z.string(), name: z.string() }) })), episodes: z.array(z.object({ municipality_code: z.string(), start: z.string(), end: z.string(), positive_windows: z.number(), weather_found: z.boolean(), weather_max_probability: z.number() })) });

export function WeatherExperiment() {
  const [data, setData] = useState<z.infer<typeof experiment> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    fetch('/weather/experiment.json').then(async response => {
      if (!response.ok) throw new Error('Experimento indisponível');
      return experiment.parse(await response.json());
    }).then(value => { if (active) setData(value); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  const format = (value: number | null) => value === null ? 'Indefinido' : value.toFixed(4);
  return <section aria-label="Experimento meteorológico"><h2>Meteorologia e previsão de detecções</h2>
    <p>Comparação exploratória com séries históricas reais INMET. Teste independente prospectivo reservado para 2027.</p>
    {error && <p role="alert">Experimento meteorológico indisponível.</p>}
    {!data && !error && <PanelSkeleton label="Carregando avaliação meteorológica…" rows={4} />}
    {data && <><p>{data.conclusion.text}</p><p>{data.sample_count.toLocaleString('pt-BR')} linhas · corte e variáveis anteriores ao horizonte de 72 horas.</p>
      {(['temporal_test', 'spatial_test'] as const).map(split => <div key={split}><h3>{split === 'temporal_test' ? 'Teste temporal · 2025' : 'Três Lagoas e região · 2025'}</h3>
        <p>Melhora de AP e Brier ao acrescentar meteorologia {data.conclusion.weather_improves_calendar[split] ? 'observada nesta análise' : 'não demonstrada nesta análise'}.</p>
        <div className="study-table-scroll"><table><thead><tr><th>Modelo</th><th>Amostras</th><th>Positivos</th><th>AP ↑</th><th>Brier ↓</th><th>Precisão</th><th>Recall</th></tr></thead><tbody>
          {(['monthly', 'calendar', 'weather'] as const).map(name => { const m = data.metrics[split][name]; return <tr key={name}><th>{{ monthly: 'Referência mensal', calendar: 'Calendário e geografia', weather: 'Com meteorologia' }[name]}</th><td>{m.samples}</td><td>{m.positives}</td><td>{format(m.ap)}</td><td>{format(m.brier)}</td><td>{format(m.precision)}</td><td>{format(m.recall)}</td></tr>; })}
        </tbody></table></div></div>)}
      <details><summary>Cobertura diária por município e ano</summary><p>Valores faltantes usam imputação ajustada somente no treino e indicadores de ausência.</p><table><thead><tr><th>Município</th><th>Ano</th><th>Dias</th><th>Meteorologia completa</th></tr></thead><tbody>{data.daily_coverage.filter(row => row.municipality_code in municipalityNames).map(row => <tr key={`${row.municipality_code}-${row.year}`}><td>{municipalityNames[row.municipality_code]}</td><td>{row.year}</td><td>{row.days}</td><td>{row.complete_weather_days}</td></tr>)}</tbody></table></details>
      <details><summary>Estações usadas na região</summary>{data.station_mapping.filter(row => row.municipality_code in municipalityNames).map(row => <p key={row.municipality_code}>{municipalityNames[row.municipality_code]} · {row.station.code} {row.station.name} · {(row.distance_m / 1000).toFixed(1)} km do centroide · {row.eligible ? 'dentro do limite de 150 km' : 'fora do limite'}</p>)}</details>
      <details><summary>Sequência de janelas positivas na região</summary><p>Agrupamento de dias consecutivos com alvo positivo. As janelas se sobrepõem e não contam incidentes independentes.</p>{data.episodes.map((episode, index) => <p key={index}>{municipalityNames[episode.municipality_code] ?? episode.municipality_code} · {new Date(episode.start).toISOString().slice(0, 10)} a {new Date(episode.end).toISOString().slice(0, 10)} UTC · {episode.positive_windows} janelas · maior estimativa {format(episode.weather_max_probability)} · {episode.weather_found ? 'alcançou' : 'abaixo do'} limiar experimental.</p>)}</details>
      <p><a href="/weather/experiment.json" target="_blank" rel="noreferrer">Baixar avaliação completa, fontes, erros e episódios</a></p>
    </>}
  </section>;
}



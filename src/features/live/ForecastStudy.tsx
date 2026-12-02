import { useEffect, useState } from 'react';
import { z } from 'zod';

const metric = z.object({
  samples: z.number().int().nonnegative(),
  positives: z.number().int().nonnegative(),
  ap: z.number().min(0).max(1).nullable(),
  brier: z.number().min(0).max(1).nullable(),
  precision: z.number().nullable(),
  recall: z.number().nullable(),
  confusion: z.object({
    tp: z.number(),
    fp: z.number(),
    tn: z.number(),
    fn: z.number(),
  }),
});
const schema = z.object({
  schema_version: z.literal('foresttwin.forecast-evaluation.v1'),
  model_version: z.string(),
  model_sha256: z.string(),
  status: z.literal('exploratory_retrospective'),
  uncertainty: z.object({
    deltas: z.object({
      full_vs_monthly: z.object({
        ap_95: z.tuple([z.number(), z.number()]).nullable(),
        brier_95: z.tuple([z.number(), z.number()]).nullable(),
      }),
    }),
  }),
  metrics: z.object({
    test: z.object({
      monthly: metric,
      calendar: metric,
      weather: metric,
      full: metric,
    }),
  }),
  conclusion: z.object({
    operationally_validated: z.literal(false),
    independent_test_completed: z.literal(false),
    text: z.string(),
  }),
});

export function ForecastStudy({ modelSha }: { modelSha?: string }) {
  const [data, setData] = useState<z.infer<typeof schema> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/forecast/evaluation.json', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Avaliação indisponível');
        return schema.parse(await response.json());
      })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  const format = (value: number | null) =>
    value === null ? 'Indefinido' : value.toFixed(4);
  const includesZero = (interval: [number, number] | null) =>
    !!interval && interval[0] <= 0 && interval[1] >= 0;
  function comparison() {
    if (!data) return '';
    const { full, calendar } = data.metrics.test;
    if (
      full.ap === null ||
      full.brier === null ||
      calendar.ap === null ||
      calendar.brier === null
    )
      return 'Há métricas indefinidas nesta comparação.';
    return full.ap > calendar.ap && full.brier < calendar.brier
      ? 'O modelo completo superou o calendário nas estimativas pontuais deste teste exploratório.'
      : 'Acrescentar meteorologia e focos recentes não superou o calendário em AP e Brier conjuntamente neste teste exploratório.';
  }
  return (
    <details className="forecast-study">
      <summary>Teste histórico da confiabilidade</summary>
      <p>
        Comparação regional exploratória em 2025, com meteorologia GFS
        histórica. O atraso de publicação de focos históricos é uma hipótese,
        pois sua disponibilidade individual é desconhecida.
      </p>
      {error && <p role="alert">Avaliação retrospectiva indisponível.</p>}
      {data && modelSha && data.model_sha256 !== modelSha && (
        <p role="alert">
          A avaliação publicada pertence a outra versão de modelo.
        </p>
      )}
      {data && (!modelSha || data.model_sha256 === modelSha) && (
        <>
          <p>{comparison()}</p>
          <p>
            Diferença completa menos referência mensal · intervalo bootstrap de
            95%: AP{' '}
            {data.uncertainty.deltas.full_vs_monthly.ap_95
              ?.map(format)
              .join(' a ') ?? 'indefinido'}
            ; Brier{' '}
            {data.uncertainty.deltas.full_vs_monthly.brier_95
              ?.map(format)
              .join(' a ') ?? 'indefinido'}
            .{' '}
            {includesZero(data.uncertainty.deltas.full_vs_monthly.ap_95) &&
              includesZero(data.uncertainty.deltas.full_vs_monthly.brier_95) &&
              'Os dois intervalos incluem zero, sem ganho robusto demonstrado.'}
          </p>
          <div className="study-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Modelo</th>
                  <th>AP ↑</th>
                  <th>Brier ↓</th>
                  <th>Recall</th>
                  <th>Falsos positivos</th>
                </tr>
              </thead>
              <tbody>
                {(['monthly', 'calendar', 'weather', 'full'] as const).map(
                  (name) => {
                    const row = data.metrics.test[name];
                    return (
                      <tr key={name}>
                        <th>
                          {
                            {
                              monthly: 'Sazonal',
                              calendar: 'Calendário',
                              weather: 'Meteorologia',
                              full: 'Meteo + INPE recente',
                            }[name]
                          }
                        </th>
                        <td>{format(row.ap)}</td>
                        <td>{format(row.brier)}</td>
                        <td>{format(row.recall)}</td>
                        <td>{row.confusion.fp}</td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
          <p>
            {data.metrics.test.full.samples.toLocaleString('pt-BR')}{' '}
            município-horas ·{' '}
            {data.metrics.test.full.positives.toLocaleString('pt-BR')} janelas
            positivas, sobrepostas. Limiar escolhido na validação anterior ao
            teste.
          </p>
          <p>
            O modelo foi ajustado para estes cinco municípios. Os resultados não
            avaliam generalização para outras regiões.
          </p>
          <a href="/forecast/evaluation.json" target="_blank" rel="noreferrer">
            Avaliação completa, calibração e incerteza
          </a>
        </>
      )}
    </details>
  );
}

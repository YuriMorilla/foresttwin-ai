import { useEffect, useState } from 'react';
import { z } from 'zod';

const interval = z.tuple([z.number().nullable(), z.number().nullable()]);
const verdict = z.object({
  verdict: z.enum([
    'beats_calendar',
    'partial',
    'not_distinguishable_from_calendar',
    'worse_than_calendar',
  ]),
  test_ap: z.number().nullable(),
  test_brier: z.number().nullable(),
  ap_delta_95: interval,
  brier_delta_95: interval,
});
export const v2EvaluationSchema = z.object({
  schema_version: z.literal('foresttwin.forecast-evaluation.v2'),
  model_version: z.literal('gfs-reference-72h-v2'),
  status: z.literal('exploratory_retrospective_shadow'),
  metrics: z.object({
    test: z.object({
      calendar: z.object({ ap: z.number().nullable(), brier: z.number() }),
    }),
  }),
  conclusion: z.object({
    operationally_validated: z.literal(false),
    test_already_examined: z.literal(true),
    beats_calendar: z.array(z.string()),
    verdicts: z.object({ drought: verdict, weather: verdict, full: verdict }),
    text: z.string().min(1),
  }),
});
type Evaluation = z.infer<typeof v2EvaluationSchema>;

export const V2_EVALUATION_URL = '/forecast/v2/evaluation.json';

const LABELS = {
  drought: 'Calendário + seca',
  weather: 'Calendário + clima atual',
  full: 'Completo (seca, clima, INPE recente)',
} as const;
const VERDICTS = {
  beats_calendar: 'Supera o calendário',
  partial: 'Ganho só em uma métrica',
  not_distinguishable_from_calendar: 'Não se distingue do calendário',
  worse_than_calendar: 'Pior que o calendário',
} as const;

const format = (value: number | null) =>
  value === null ? 'indefinido' : value.toFixed(4);
const range = ([low, high]: [number | null, number | null]) =>
  `${format(low)} a ${format(high)}`;

/** Retrospective v2 (drought) ablation. The live v2 model only runs in shadow. */
export function ForecastV2Study() {
  const [data, setData] = useState<Evaluation | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(V2_EVALUATION_URL, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Avaliação v2 indisponível');
        return v2EvaluationSchema.parse(await response.json());
      })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  return (
    <details className="forecast-study">
      <summary>Modelo v2 com variáveis de seca (sombra, não usado)</summary>
      <p>
        A v2 acrescenta chuva acumulada, dias sem chuva, déficit de pressão de
        vapor e Índice de Monte Alegre. Ela roda em sombra: suas emissões são
        registradas à parte e não substituem a previsão acima.
      </p>
      {error && <p role="alert">Avaliação da v2 indisponível.</p>}
      {data && (
        <>
          <p>
            <strong>{data.conclusion.text}</strong>
          </p>
          <div className="study-table-scroll">
            <table>
              <caption>
                Teste 2025 (já examinado antes). Diferença contra calendário +
                município, intervalo bootstrap de 95%. Calendário: AP{' '}
                {format(data.metrics.test.calendar.ap)}, Brier{' '}
                {format(data.metrics.test.calendar.brier)}.
              </caption>
              <thead>
                <tr>
                  <th>Conjunto</th>
                  <th>AP ↑</th>
                  <th>Δ AP (IC 95%)</th>
                  <th>Brier ↓</th>
                  <th>Δ Brier (IC 95%)</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {(['drought', 'weather', 'full'] as const).map((name) => {
                  const row = data.conclusion.verdicts[name];
                  return (
                    <tr key={name}>
                      <th>{LABELS[name]}</th>
                      <td>{format(row.test_ap)}</td>
                      <td>{range(row.ap_delta_95)}</td>
                      <td>{format(row.test_brier)}</td>
                      <td>{range(row.brier_delta_95)}</td>
                      <td>{VERDICTS[row.verdict]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p>
            Critério fixado antes do treino: superar exige os dois intervalos
            (AP e Brier) excluindo zero a favor do conjunto. Sem validação
            operacional ou de campo.
          </p>
          <a href={V2_EVALUATION_URL} target="_blank" rel="noreferrer">
            Avaliação v2 completa: orçamento top-k, avaliação diária e
            calibração por período
          </a>
        </>
      )}
    </details>
  );
}

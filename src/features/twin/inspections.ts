import { z } from 'zod';

export const ZONES = ['A', 'B', 'C'] as const;
export type Zone = (typeof ZONES)[number];
type Counts = { inspected: number; alive: number };
const fields = z.object({
  zone: z.enum(ZONES),
  observedOn: z.iso.date({ error: 'Informe uma data de observação válida.' }),
  inspector: z.string().trim().min(1, 'Informe o responsável.').max(100),
  sample: z.string().trim().min(1, 'Identifique a amostra ou o percurso.').max(100),
  coverage: z.string().trim().min(1, 'Identifique a cobertura observada.').max(120),
  inspected: z.int({ error: 'Informe um número inteiro de mudas inspecionadas.' })
    .positive('Inspecione pelo menos uma muda.'),
  alive: z.int({ error: 'Informe um número inteiro de mudas vivas.' })
    .nonnegative('A quantidade de mudas vivas deve ser maior ou igual a zero.'),
  note: z.string().trim().max(1000).default(''),
});
const validCounts = ({ alive, inspected }: Counts) => alive <= inspected;
const countsError = { path: ['alive'], message: 'Mudas vivas não podem exceder as inspecionadas.' };
export function todayInBrasilia() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}
export const inspectionInput = fields.refine(validCounts, countsError).refine(
  ({ observedOn }) => observedOn <= todayInBrasilia(),
  { path: ['observedOn'], message: 'A data da observação não pode ser futura.' },
);
export const inspectionRecord = fields.extend({
  id: z.string().min(1),
  data_origin: z.enum(['simulated', 'user_reported']),
  revises: z.string().min(1).optional(),
  recordedAt: z.iso.datetime().optional(),
}).refine(validCounts, countsError);
export type Inspection = z.infer<typeof inspectionRecord>;

export const INSPECTION_STATES = {
  missing: 'Sem vistoria',
  unpaired: 'Sem comparação',
  'no-decline': 'Sem queda na amostra',
  revisit: 'Revisitar zona',
};

export function observedSurvival({ alive, inspected }: Counts) {
  return (alive / inspected) * 100;
}

export function compareInspections(
  records: readonly Inspection[],
  zone: Zone,
  origin: Inspection['data_origin'],
) {
  const matching = records.filter((record) => record.zone === zone && record.data_origin === origin);
  const superseded = new Set(matching.map((record) => record.revises));
  const history = matching.filter((record) => !superseded.has(record.id))
    .sort((a, b) => a.observedOn.localeCompare(b.observedOn) || a.id.localeCompare(b.id));
  const latest = history.at(-1) ?? null;
  const previous = history.at(-2) ?? null;
  if (!latest) return { history, previous, latest, state: 'missing', delta: null } as const;
  if (!previous) return { history, previous, latest, state: 'unpaired', reason: 'single', delta: null } as const;
  const evidence = { history, previous, latest };
  const reason = latest.observedOn === previous.observedOn || history.at(-3)?.observedOn === previous.observedOn
    ? 'date'
    : latest.sample !== previous.sample ? 'sample'
    : latest.inspected !== previous.inspected ? 'denominator'
    : latest.coverage !== previous.coverage ? 'coverage'
    : null;
  if (reason) return { ...evidence, state: 'unpaired', reason, delta: null } as const;
  const delta = ((latest.alive - previous.alive) / previous.inspected) * 100;
  return { ...evidence, state: delta < 0 ? 'revisit' : 'no-decline', delta } as const;
}

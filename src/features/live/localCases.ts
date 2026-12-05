import { z } from 'zod';
import { detectionSchema } from './liveSchema';

const legacyKey = 'foresttwin-local-reviews-v1';
const eventPrefix = 'foresttwin-local-case-event-v2:';
export const isJournalKey = (key: string | null) => key === null || key === legacyKey || key.startsWith(eventPrefix);
const outcomes = z.enum(['Ocorrência relatada', 'Sem confirmação']);
const reference = detectionSchema.extend({ municipality_name: z.string().min(1) });
export type Evidence = z.infer<typeof reference>;
const base = z.object({ detection_id: z.string().regex(/^[a-f0-9]{64}$/), at: z.iso.datetime() });
const attribution = { actor: z.string().trim().min(1).max(80), note: z.string().trim().min(1).max(1000) };
const oldReview = base.extend({
  actor: z.string().min(1).max(80), note: z.string().min(1).max(1000),
  status: z.enum(['Em verificação', 'Ocorrência relatada', 'Sem confirmação']),
});
const change = base.extend({ ...attribution, outcome: outcomes.nullable() });
const newEvent = z.discriminatedUnion('action', [
  base.extend({ action: z.literal('opened'), evidence: reference }),
  change.extend({ action: z.literal('reviewed') }),
  change.extend({ action: z.literal('closed') }),
]);
export type CaseEvent = z.infer<typeof newEvent>;
type LegacyReview = z.infer<typeof oldReview> & { action: 'legacy' };
export type LocalCase = {
  id: string;
  evidence: Evidence | null;
  state: 'Aberta' | 'Em verificação' | 'Encerrada';
  history: (CaseEvent | LegacyReview)[];
};
export type CaseMap = Map<string, LocalCase>;
export type Journal = { cases: CaseMap; warning: boolean };

function record(cases: CaseMap, event: CaseEvent | LegacyReview) {
  const item: LocalCase = cases.get(event.detection_id) ?? {
    id: event.detection_id, evidence: null, state: 'Aberta', history: [],
  } satisfies LocalCase;
  if (event.action === 'opened') item.evidence ??= event.evidence;
  else if (event.action === 'closed') item.state = 'Encerrada';
  else if (item.state !== 'Encerrada') item.state = 'Em verificação';
  item.history.push(event);
  cases.set(item.id, item);
}

export function readJournal(): Journal {
  const cases: CaseMap = new Map();
  let warning = false;
  try {
    const source = localStorage.getItem(legacyKey);
    if (source) {
      try {
        const rows: unknown = JSON.parse(source);
        if (!Array.isArray(rows)) throw new Error();
        for (const row of rows) {
          const legacy = oldReview.safeParse(row);
          if (legacy.success) record(cases, { ...legacy.data, action: 'legacy' });
          else warning = true;
        }
      } catch { warning = true; }
    }
    const events: { key: string; value: CaseEvent }[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(eventPrefix)) continue;
      try {
        const value = newEvent.parse(JSON.parse(localStorage.getItem(key)!));
        if (value.action === 'opened' && value.evidence.id !== value.detection_id) throw new Error();
        events.push({ key, value });
      } catch { warning = true; }
    }
    events.sort((a, b) => a.value.at.localeCompare(b.value.at) || a.key.localeCompare(b.key));
    for (const { value } of events) record(cases, value);
  } catch { warning = true; }
  return { cases, warning };
}

export function appendCaseEvent(input: CaseEvent): Journal {
  const event = newEvent.parse(input);
  const journal = readJournal();
  if (journal.warning) throw new Error('O diário local não pôde ser lido por completo.');
  const item = journal.cases.get(event.detection_id);
  if (event.action === 'opened') {
    if (event.evidence.id !== event.detection_id) throw new Error('Referência incompatível.');
    if (item?.evidence) return journal;
  } else if (!item || item.state === 'Encerrada') {
    throw new Error('O caso precisa estar aberto para registrar a revisão.');
  }
  // Each tab appends its own entry without replacing another tab's history.
  localStorage.setItem(eventPrefix + crypto.randomUUID(), JSON.stringify(event));
  record(journal.cases, event);
  return journal;
}

export function exportJournal(cases: CaseMap) {
  const saved = Array.from(cases.values());
  return JSON.stringify({
    schema_version: 2, exported_at: new Date().toISOString(), scope: 'local-browser-operator-reports',
    cases: saved,
    reviews: saved.flatMap(({ history }) => history.filter((e) => e.action !== 'opened').map((e) => ({
      detection_id: e.detection_id, at: e.at, actor: e.actor, note: e.note,
      status: e.action === 'legacy' ? e.status : e.outcome ?? (e.action === 'closed' ? 'Encerrada' : 'Em verificação'),
    }))),
  }, null, 2);
}


export function reportedOutcome(item?: LocalCase): string {
  for (const entry of (item?.history ?? []).slice().reverse()) {
    if (entry.action === 'opened') continue;
    if (entry.action === 'legacy') {
      if (entry.status !== 'Em verificação') return entry.status;
    } else if (entry.outcome !== null) return entry.outcome;
  }
  return '';
}

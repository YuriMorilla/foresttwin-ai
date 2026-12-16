import { z } from 'zod';
import { reportedOutcome, type CaseMap } from '../live/localCases';

/**
 * Field occurrence register (ADR 0012): reports of fires seen on the ground,
 * kept in this browser and exchanged as CSV. They are field validation only:
 * no model reads them, and an orbital detection is never turned into one
 * without a person reporting it.
 */
export const OCCURRENCE_PREFIX = 'foresttwin:occurrence:v1:';

export const CAUSES = ['desconhecida', 'queima_agricola', 'raio', 'acidente', 'intencional', 'rede_eletrica', 'outra'] as const;
export type Cause = (typeof CAUSES)[number];
export const CAUSE_LABELS: Record<Cause, string> = {
  desconhecida: 'Desconhecida',
  queima_agricola: 'Queima agrícola ou limpeza',
  raio: 'Raio',
  acidente: 'Acidente ou veículo',
  intencional: 'Intencional',
  rede_eletrica: 'Rede elétrica',
  outra: 'Outra',
};

// Mato Grosso do Sul, with a small margin: reports from elsewhere are a typing mistake here.
const LAT = [-24.2, -17.0] as const;
const LON = [-58.3, -50.8] as const;
const DETECTION_ID = /^[A-Za-z0-9-]{8,64}$/;

export function todayInCampoGrande(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Campo_Grande', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

const coordinate = (range: readonly [number, number], name: string) =>
  z.number({ error: `Informe a ${name} em graus decimais.` }).refine(
    (value) => value >= range[0] && value <= range[1],
    `A ${name} fica fora de Mato Grosso do Sul.`,
  );

export const occurrenceInput = z.object({
  date: z.iso.date({ error: 'Informe a data no formato AAAA-MM-DD.' })
    .refine((value) => value <= todayInCampoGrande(), 'A data da ocorrência não pode ser futura.'),
  latitude: coordinate(LAT, 'latitude'),
  longitude: coordinate(LON, 'longitude'),
  municipality: z.string().trim().max(80).default(''),
  cause: z.enum(CAUSES, { error: 'Escolha uma causa da lista (ou "desconhecida").' }),
  area_ha: z.number({ error: 'Informe a área em hectares ou deixe em branco.' })
    .positive('A área deve ser maior que zero; deixe em branco se não for conhecida.')
    .max(100_000, 'A área passa de 100.000 ha; confira a unidade.')
    .nullable(),
  source: z.string().trim().min(1, 'Informe a fonte do relato.').max(120),
  note: z.string().trim().max(1000).default(''),
  detection_id: z.string().trim().refine((v) => v === '' || DETECTION_ID.test(v), 'ID de detecção inválido.')
    .transform((v) => v || null).nullable().default(null),
});
export type OccurrenceInput = z.input<typeof occurrenceInput>;

export const occurrenceRecord = occurrenceInput.safeExtend({
  id: z.uuid(),
  origin: z.literal('field_report'),
  recorded_at: z.iso.datetime(),
});
export type Occurrence = z.infer<typeof occurrenceRecord>;

export function readOccurrences(storage: Storage) {
  const records: Occurrence[] = [];
  let unreadable = 0;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(OCCURRENCE_PREFIX)) continue;
    try {
      const record = occurrenceRecord.parse(JSON.parse(storage.getItem(key) ?? ''));
      if (key !== OCCURRENCE_PREFIX + record.id) throw new Error('identity');
      records.push(record);
    } catch {
      unreadable++;
    }
  }
  records.sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at));
  return { records, unreadable };
}

const SAME: (keyof Occurrence)[] = ['date', 'latitude', 'longitude', 'cause', 'area_ha', 'source', 'note', 'detection_id'];

/** Validates and stores one report; an identical report already stored is refused. */
export function addOccurrence(storage: Storage, input: unknown): Occurrence {
  const fields = occurrenceInput.parse(input);
  const { records } = readOccurrences(storage);
  if (records.some((record) => SAME.every((key) => record[key] === fields[key as keyof typeof fields]))) {
    throw new Error('Já existe uma ocorrência idêntica no registro.');
  }
  const record: Occurrence = { ...fields, id: crypto.randomUUID(), origin: 'field_report', recorded_at: new Date().toISOString() };
  storage.setItem(OCCURRENCE_PREFIX + record.id, JSON.stringify(record));
  return record;
}

export function removeOccurrence(storage: Storage, id: string) {
  storage.removeItem(OCCURRENCE_PREFIX + id);
}

/** Adds every valid row that is not already registered. */
export function importOccurrences(storage: Storage, rows: unknown[]) {
  let added = 0;
  let duplicates = 0;
  for (const row of rows) {
    try {
      addOccurrence(storage, row);
      added++;
    } catch {
      duplicates++;
    }
  }
  return { added, duplicates };
}

// ---------------------------------------------------------------- CSV

export const CSV_COLUMNS = ['data', 'latitude', 'longitude', 'municipio', 'causa', 'area_ha', 'fonte', 'observacao', 'id_deteccao'] as const;
const MAX_ROWS = 5000;

function quote(value: string | number | null) {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  // Spreadsheets run text that starts like a formula; an apostrophe keeps it text.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function occurrencesCsv(records: readonly Occurrence[]) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const r of records) {
    lines.push([r.date, r.latitude, r.longitude, r.municipality, r.cause, r.area_ha, r.source, r.note, r.detection_id]
      .map((value) => (typeof value === 'string' && (value === r.date || value === r.cause) ? value : quote(value)))
      .join(','));
  }
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

/** RFC 4180 fields, quoted or not, with "" as an escaped quote. */
function splitCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const LABEL_TO_CAUSE = new Map<string, Cause>(
  CAUSES.flatMap((cause) => [[cause, cause], [CAUSE_LABELS[cause].toLowerCase(), cause]] as [string, Cause][]),
);

function number(text: string, decimalComma: boolean): number | null {
  const value = text.trim();
  if (!value) return null;
  const normal = decimalComma ? value.replace(/\./g, '').replace(',', '.') : value;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

const unquoteFormula = (text: string) => (/^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text);

export type CsvImport = { rows: OccurrenceInput[]; errors: { line: number; message: string }[] };

export function parseOccurrencesCsv(content: string): CsvImport {
  const text = content.replace(/^\ufeff/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const table = splitCsv(text, delimiter).filter((row) => row.some((cell) => cell.trim()));
  const header = (table[0] ?? []).map((cell) => cell.trim().toLowerCase());
  if (header.join(',') !== CSV_COLUMNS.join(',')) {
    return { rows: [], errors: [{ line: 1, message: `Cabeçalho esperado: ${CSV_COLUMNS.join(delimiter)}` }] };
  }
  if (table.length - 1 > MAX_ROWS) {
    return { rows: [], errors: [{ line: 1, message: `O arquivo tem mais de ${MAX_ROWS} linhas.` }] };
  }
  const rows: OccurrenceInput[] = [];
  const errors: CsvImport['errors'] = [];
  table.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const get = (column: (typeof CSV_COLUMNS)[number]) => unquoteFormula((cells[CSV_COLUMNS.indexOf(column)] ?? '').trim());
    const comma = delimiter === ';';
    const candidate = {
      date: get('data'),
      latitude: number(get('latitude'), comma),
      longitude: number(get('longitude'), comma),
      municipality: get('municipio'),
      cause: LABEL_TO_CAUSE.get(get('causa').toLowerCase()) ?? get('causa'),
      area_ha: number(get('area_ha'), comma),
      source: get('fonte'),
      note: get('observacao'),
      detection_id: get('id_deteccao'),
    };
    const parsed = occurrenceInput.safeParse(candidate);
    if (parsed.success) rows.push({ ...parsed.data, detection_id: parsed.data.detection_id ?? '' });
    else errors.push({ line, message: parsed.error.issues[0]?.message ?? 'Linha inválida.' });
  });
  return { rows, errors };
}

// ------------------------------------------------------ validation aids

type Point = { latitude: number; longitude: number };
export type OrbitalPoint = Point & { id: string; observed_at: string };

export function distanceKm(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Nearest orbital detection within `km` whose passage falls on the report's
 * local day or within `hours` of it. A match says the two were near in space and
 * time; it does not confirm that the detection was this fire.
 */
export function matchDetection(
  report: Point & { date: string },
  detections: readonly OrbitalPoint[],
  { km = 2, hours = 24 } = {},
) {
  // The local day runs 04:00Z to 04:00Z next day (UTC−4, no daylight saving).
  const start = Date.parse(`${report.date}T04:00:00Z`) - hours * 3600_000;
  const end = Date.parse(`${report.date}T04:00:00Z`) + (24 + hours) * 3600_000;
  let best: { detection: OrbitalPoint; distance_km: number } | null = null;
  for (const detection of detections) {
    const time = Date.parse(detection.observed_at);
    if (!(time >= start && time < end)) continue;
    const distance = distanceKm(report, detection);
    if (distance <= km && (!best || distance < best.distance_km)) best = { detection, distance_km: distance };
  }
  return best;
}

/** Local cases closed or reviewed as "Ocorrência relatada" become draft field reports. */
export function casesToOccurrences(cases: CaseMap): OccurrenceInput[] {
  const drafts: OccurrenceInput[] = [];
  for (const item of cases.values()) {
    if (!item.evidence || reportedOutcome(item) !== 'Ocorrência relatada') continue;
    const last = [...item.history].reverse().find((entry) => entry.action !== 'opened');
    const actor = last && 'actor' in last ? last.actor : 'Responsável não informado';
    drafts.push({
      date: todayInCampoGrande(new Date(item.evidence.observed_at)),
      latitude: item.evidence.latitude,
      longitude: item.evidence.longitude,
      municipality: item.evidence.municipality_name,
      cause: 'desconhecida',
      area_ha: null,
      source: `${actor} (diário local)`,
      note: last && 'note' in last ? last.note : '',
      detection_id: item.id,
    });
  }
  return drafts;
}

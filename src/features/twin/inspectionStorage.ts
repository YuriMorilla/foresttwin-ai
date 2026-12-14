import { inspectionInput, inspectionRecord, type Inspection } from './inspections';

export const INSPECTION_PREFIX = 'foresttwin:twin:inspection:v1:';

export function readInspections(storage: Storage) {
  const records: Inspection[] = [];
  let unreadable = 0;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(INSPECTION_PREFIX)) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try {
      const inspection = inspectionRecord.parse(JSON.parse(raw));
      if (inspection.data_origin !== 'user_reported' || key !== INSPECTION_PREFIX + inspection.id) {
        throw new Error('Origem ou identidade inválida');
      }
      records.push(inspection);
    } catch {
      unreadable++;
    }
  }
  return { records, unreadable };
}

function persistInspection(storage: Storage, input: unknown, revises?: string): Inspection {
  const fields = inspectionInput.parse(input);
  const { records } = readInspections(storage);
  const previous = records.find((record) => record.id === revises);
  if (revises && (!previous || previous.zone !== fields.zone || records.some((record) => record.revises === revises))) {
    throw new Error('A vistoria já foi corrigida ou está indisponível. Abra a versão atual.');
  }
  function sameFields(record: Inspection) {
    return record.zone === fields.zone && record.observedOn === fields.observedOn
      && record.sample === fields.sample && record.coverage === fields.coverage
      && record.inspected === fields.inspected && record.alive === fields.alive
      && record.inspector === fields.inspector && record.note === fields.note;
  }
  const superseded = new Set(records.map((record) => record.revises));
  if (records.some((record) => (!revises || !superseded.has(record.id)) && sameFields(record))) {
    throw new Error('Já existe uma vistoria idêntica.');
  }
  const id = crypto.randomUUID();
  const key = INSPECTION_PREFIX + id;
  if (storage.getItem(key) !== null) throw new Error('Registro já existe');
  const record = { ...fields, id, data_origin: 'user_reported' as const, recordedAt: new Date().toISOString(), revises };
  storage.setItem(key, JSON.stringify(record));
  return record;
}

export function appendInspection(storage: Storage, input: unknown) {
  return persistInspection(storage, input);
}

export function reviseInspection(storage: Storage, id: string, input: unknown) {
  return persistInspection(storage, input, id);
}

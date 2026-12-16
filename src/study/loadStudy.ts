import { parseStudyEvaluation, parseStudySnapshot } from './studySchema';
import { parseStudyYear, type StudyYear } from './yearSchema';
import { currentYearUrl } from '../app/runtime';
import type { StudyEvaluation, StudySnapshot } from './studySchema';

export async function loadStudy(fetchImpl: typeof fetch = fetch): Promise<{ snapshot: StudySnapshot; evaluation: StudyEvaluation }> {
  async function document(path: string): Promise<unknown> {
    const response = await fetchImpl(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Estudo MS: HTTP ${response.status} (${path})`);
    return response.json();
  }
  const [rawSnapshot, rawEvaluation] = await Promise.all([document('/study/ms-2025.json'), document('/study/evaluation-2025.json')]);
  const snapshot = parseStudySnapshot(rawSnapshot);
  const evaluation = parseStudyEvaluation(rawEvaluation);
  if (snapshot.build_id !== evaluation.build_id) throw new Error('Estudo MS: build_id divergente; recarregue o estudo.');
  for (const [id, sha] of Object.entries(evaluation.metadata.source_hashes)) {
    if (snapshot.sources.find((source) => source.id === id)?.sha256 !== sha) throw new Error('Estudo MS: proveniência divergente.');
  }
  if (snapshot.municipalities.map((m) => m.code).sort().join() !== [...evaluation.metadata.region_ids].sort().join()) throw new Error('Estudo MS: região divergente.');
  return { snapshot, evaluation };
}

/** The current year so far lives in public/runtime (collector output, ignored by Git). */
export const CURRENT_YEAR = 2026;
export class YearNotPublished extends Error {}

/** A year other than 2025: its own points and files, on the 2025 study geometry. */
export async function loadYear(year: number, fetchImpl: typeof fetch = fetch): Promise<StudyYear> {
  const path = year === CURRENT_YEAR ? currentYearUrl(year) : `/study/years/ms-${year}.json`;
  const response = await fetchImpl(path, { cache: 'no-cache' });
  if (response.status === 404 && year === CURRENT_YEAR) throw new YearNotPublished(String(year));
  if (!response.ok) throw new Error(`Ano ${year}: HTTP ${response.status}`);
  const doc = parseStudyYear(await response.json());
  if (doc.year !== year) throw new Error(`Ano ${year}: arquivo de outro ano`);
  return doc;
}

import { parseStudyEvaluation, parseStudySnapshot } from './studySchema';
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

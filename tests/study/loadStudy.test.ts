import { describe, expect, it } from 'vitest';
import snapshot from '../../public/study/ms-2025.json';
import evaluation from '../../public/study/evaluation-2025.json';
import { loadStudy } from '../../src/study/loadStudy';

function responder(report: unknown = evaluation, status = 200): typeof fetch {
  return async (url) => {
    if (url === '/study/ms-2025.json') return new Response(JSON.stringify(snapshot));
    if (url === '/study/evaluation-2025.json') return new Response(JSON.stringify(report), { status });
    throw new Error('Unexpected URL');
  };
}
describe('paired study loading', () => {
  it('loads and validates both real public documents', async () => {
    expect((await loadStudy(responder())).snapshot.municipalities).toHaveLength(5);
  });
  it('rejects an HTTP failure without a fictional fallback', async () => {
    await expect(loadStudy(responder({}, 503))).rejects.toThrow(/HTTP 503/);
  });
  it('rejects a mixed publication build', async () => {
    await expect(loadStudy(responder({ ...evaluation, build_id: 'a'.repeat(64) }))).rejects.toThrow(/build_id/);
  });
  it('validates the evaluation before returning any snapshot', async () => {
    await expect(loadStudy(responder({}))).rejects.toThrow();
  });
});

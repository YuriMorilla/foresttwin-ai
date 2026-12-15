import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSnapshot, RUNTIME, SnapshotMissing } from '../../src/app/runtime';

afterEach(() => vi.unstubAllGlobals());

function serve(response: Response) {
  const fetch = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('fetchSnapshot', () => {
  it('returns parsed JSON and never caches collector snapshots', async () => {
    const fetch = serve(Response.json({ ok: true }));
    await expect(fetchSnapshot(RUNTIME.inpe)).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith('/runtime/inpe.json', expect.objectContaining({ cache: 'no-store' }));
  });

  it('treats 404 as a snapshot that was never published', async () => {
    serve(new Response('not found', { status: 404 }));
    await expect(fetchSnapshot(RUNTIME.forecast)).rejects.toBeInstanceOf(SnapshotMissing);
  });

  it('treats an HTML SPA fallback for a JSON path as not published', async () => {
    serve(new Response('<!doctype html><html></html>', { headers: { 'content-type': 'text/html' } }));
    await expect(fetchSnapshot(RUNTIME.weather)).rejects.toBeInstanceOf(SnapshotMissing);
  });

  it('keeps server errors and invalid JSON as failures, not as absence', async () => {
    serve(new Response('boom', { status: 503 }));
    const failure = fetchSnapshot(RUNTIME.inpe);
    await expect(failure).rejects.toThrow('HTTP 503');
    await expect(failure).rejects.not.toBeInstanceOf(SnapshotMissing);
    serve(new Response('{oops', { headers: { 'content-type': 'application/json' } }));
    await expect(fetchSnapshot(RUNTIME.inpe)).rejects.not.toBeInstanceOf(SnapshotMissing);
  });

  it('keeps every runtime path under /runtime/', () => {
    expect(Object.values(RUNTIME).every((url) => url.startsWith('/runtime/'))).toBe(true);
  });
});

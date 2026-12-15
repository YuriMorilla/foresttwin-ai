// Collector snapshots are served from /runtime/ and are not versioned (ADR0008).
// A snapshot that was never published is a normal state: the UI explains how to
// start the collector instead of reporting a failure. Server errors and invalid
// content remain failures.

export const RUNTIME = {
  inpe: '/runtime/inpe.json',
  inpeRecent: '/runtime/inpe-30d.json',
  weather: '/runtime/weather.json',
  forecast: '/runtime/forecast-live.json',
  detectionWeather: '/runtime/detection-weather.json',
  cellRisk: '/runtime/cell-risk.json',
  collectionStatus: '/runtime/collection-status.json',
  firmsViirs: '/runtime/firms-viirs.json',
} as const;

/** The current year so far (ADR0014); the closed years are versioned in /study/years/. */
export const currentYearUrl = (year: number) => `/runtime/inpe-${year}.json`;

export class SnapshotMissing extends Error {
  constructor(readonly url: string) {
    super(`Snapshot ainda não publicado: ${url}`);
    this.name = 'SnapshotMissing';
  }
}

export async function fetchSnapshot(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', signal });
  // Static servers answer a missing file with 404; dev servers and SPA hosts
  // answer with the HTML shell. Neither is a published snapshot.
  const type = response.headers.get('content-type') ?? '';
  if (response.status === 404 || (response.ok && type.includes('text/html'))) {
    throw new SnapshotMissing(url);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

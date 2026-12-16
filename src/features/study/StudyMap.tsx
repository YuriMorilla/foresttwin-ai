import './map.css';
import { lazy, Suspense } from 'react';
import type { StudyMapProps } from './StudyMapCanvas';

// MapLibre (~1 MB) stays out of the render-blocking initial chunks. The fetch
// starts when this module is evaluated, in parallel with the first render, so
// the map does not wait for a render → request → MapLibre → worker waterfall.
const loadCanvas = () => import('./StudyMapCanvas');
let early: ReturnType<typeof loadCanvas> | null = loadCanvas();
early.catch(() => undefined); // a failed early fetch is retried below, not reported twice
const StudyMapCanvas = lazy(async () => {
  const pending = early ?? loadCanvas();
  early = null;
  const module = await pending.catch(() => loadCanvas());
  return { default: module.StudyMapCanvas };
});

export function StudyMap(props: StudyMapProps) {
  return (
    <Suspense
      fallback={
        <div className="study-map-shell">
          <div className="map-loading" role="status" aria-label="Carregando mapa regional…">
            <span className="visually-hidden">Carregando mapa regional…</span>
          </div>
        </div>
      }
    >
      <StudyMapCanvas {...props} />
    </Suspense>
  );
}

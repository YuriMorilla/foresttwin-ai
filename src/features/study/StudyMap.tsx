import { lazy, Suspense } from 'react';
import type { StudyMapProps } from './StudyMapCanvas';

// MapLibre (~800 kB) is loaded on demand so it never sits in an initial chunk.
const StudyMapCanvas = lazy(() =>
  import('./StudyMapCanvas').then(({ StudyMapCanvas }) => ({ default: StudyMapCanvas })),
);

export function StudyMap(props: StudyMapProps) {
  return (
    <Suspense
      fallback={
        <div className="study-map-shell">
          <div className="map-loading" role="status">
            Carregando mapa regional…
          </div>
        </div>
      }
    >
      <StudyMapCanvas {...props} />
    </Suspense>
  );
}

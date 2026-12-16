import { Skeleton } from '@mui/material';

/** Loading placeholder shaped like the page; the label stays available to assistive tech. */
export function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="page-skeleton" role="status" aria-label={label}>
      <span className="visually-hidden">{label}</span>
      <Skeleton variant="rounded" height={40} width="40%" />
      <div className="page-skeleton-body">
        <Skeleton variant="rounded" className="page-skeleton-map" />
        <div className="page-skeleton-panel">
          <Skeleton variant="rounded" height={28} />
          <Skeleton variant="rounded" height={88} />
          <Skeleton variant="rounded" height={88} />
          <Skeleton variant="rounded" height={88} />
        </div>
      </div>
    </div>
  );
}

/** Inline skeleton rows for panels and cards. */
export function PanelSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div className="panel-skeleton" role="status" aria-label={label}>
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} variant="rounded" height={index === 0 ? 24 : 56} />
      ))}
    </div>
  );
}

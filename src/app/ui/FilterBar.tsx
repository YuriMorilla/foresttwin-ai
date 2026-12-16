import { useId, useState, type ReactNode } from 'react';
import { Badge, Button } from '@mui/material';
import TuneOutlined from '@mui/icons-material/TuneOutlined';

/** Compact filter row above the map; below 768 px it hides behind a "Filtros" button. */
export function FilterBar({ label, active = 0, children, actions }: {
  label: string;
  active?: number;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="filter-bar" data-open={open}>
      <Button className="filter-bar-toggle" variant="outlined" color="inherit" size="small" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        startIcon={<Badge color="primary" variant="dot" invisible={!active}><TuneOutlined sx={{ fontSize: 20 }} /></Badge>}>
        Filtros{active ? ` (${active})` : ''}
      </Button>
      <div className="filter-bar-fields" id={id} role="group" aria-label={label}>
        {children}
      </div>
      {actions && <div className="filter-bar-actions">{actions}</div>}
    </div>
  );
}

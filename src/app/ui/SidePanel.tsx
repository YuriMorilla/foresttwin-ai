import { useEffect, useId, useState, type ReactNode } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUp from '@mui/icons-material/KeyboardArrowUp';
import LastPage from '@mui/icons-material/LastPage';
import FirstPage from '@mui/icons-material/FirstPage';

/**
 * Right-hand detail panel. On wide screens it collapses to a rail; below
 * 768 px the same element becomes a bottom sheet (CSS) that can be expanded
 * or lowered to its header.
 */
const SHEET_QUERY = '(max-width: 767px)';
const isSheet = () => typeof window.matchMedia === 'function' && window.matchMedia(SHEET_QUERY).matches;

export function SidePanel({ label, title, children, className = '', revealKey = null, openOnPhone = false }: {
  label: string;
  title: string;
  children: ReactNode;
  className?: string;
  /** When this changes to a non-null value (a new selection), the panel opens. */
  revealKey?: string | null;
  /** Start raised as a sheet on phones when the panel is the page's main content. */
  openOnPhone?: boolean;
}) {
  // Open beside the map on wide screens; start lowered as a sheet on phones so the map stays visible.
  const [open, setOpen] = useState(() => openOnPhone || !isSheet());
  useEffect(() => {
    if (revealKey) setOpen(true);
  }, [revealKey]);
  const id = useId();
  const action = open ? `Recolher ${title}` : `Expandir ${title}`;
  return (
    <aside className={`side-panel ${className}`.trim()} aria-label={label} data-open={open}>
      <div className="side-panel-head">
        <button type="button" className="side-panel-handle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <span aria-hidden="true" className="side-panel-grip" />
          <span className="side-panel-title">{title}</span>
          <span className="side-panel-sheet-icon" aria-hidden="true">
            {open ? <KeyboardArrowDown sx={{ fontSize: 20 }} /> : <KeyboardArrowUp sx={{ fontSize: 20 }} />}
          </span>
        </button>
        <Tooltip title={action}>
          <IconButton className="side-panel-collapse" size="small" aria-label={action} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            {open ? <LastPage sx={{ fontSize: 20 }} /> : <FirstPage sx={{ fontSize: 20 }} />}
          </IconButton>
        </Tooltip>
      </div>
      <div className="side-panel-body" id={id}>
        {children}
      </div>
    </aside>
  );
}

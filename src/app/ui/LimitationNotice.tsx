import type { ReactNode } from 'react';
import InfoOutlined from '@mui/icons-material/InfoOutlined';

export const LIMITATIONS_URL = 'https://github.com/YuriMorilla/foresttwin-ai#limita%C3%A7%C3%B5es';

/** Discreet strip for a limitation that must stay visible next to the data it qualifies. */
export function LimitationNotice({ children, className = '', href = LIMITATIONS_URL }: {
  children: ReactNode;
  className?: string;
  href?: string;
}) {
  return (
    <div className={`limitation-notice ${className}`.trim()} role="note">
      <InfoOutlined sx={{ fontSize: 16 }} aria-hidden="true" />
      <p>
        {children}
        <a href={href} target="_blank" rel="noreferrer">
          Saiba mais<span className="visually-hidden"> sobre as limitações (abre em nova aba)</span>
        </a>
      </p>
    </div>
  );
}

import type { ReactNode } from 'react';

export function WorkspaceHeader({
  title,
  selector,
}: {
  title: string;
  selector?: ReactNode;
}) {
  return (
    <header className="product-header">
      <div className="product-brand">
        <span className="product-mark" aria-hidden="true">
          F<span>↗</span>
        </span>
        <div>
          <strong>
            ForestTwin<span> AI</span>
          </strong>
          <small>Inteligência para florestas plantadas</small>
        </div>
      </div>
      <div className="product-location">
        <span className="eyebrow">Workspace regional</span>
        <span>{title}</span>
      </div>
      <div className="product-navigation">
        <span className="eyebrow">Área de trabalho</span>
        {selector}
      </div>
    </header>
  );
}

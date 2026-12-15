export type DataKind = 'observation' | 'model' | 'simulated';
const TEXT: Record<DataKind, string> = {
  observation: 'Observação orbital',
  model: 'Estimativa de modelo',
  simulated: 'Dados simulados',
};

/** Provenance label: color plus text, never color alone. */
export function DataBadge({ kind, children }: { kind: DataKind; children?: string }) {
  return (
    <span className="data-badge" data-kind={kind}>
      <i aria-hidden="true" />
      {children ?? TEXT[kind]}
    </span>
  );
}

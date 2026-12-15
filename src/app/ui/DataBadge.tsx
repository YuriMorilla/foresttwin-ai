export type DataKind = 'observation' | 'model' | 'simulated' | 'field' | 'hypothesis';
const TEXT: Record<DataKind, string> = {
  observation: 'Observação orbital',
  model: 'Estimativa de modelo',
  simulated: 'Dados simulados',
  field: 'Relato de campo',
  hypothesis: 'Estimativa/hipótese',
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

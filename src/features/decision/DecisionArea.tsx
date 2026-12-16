import { lazy, Suspense } from 'react';
import { LimitationNotice } from '../../app/ui/LimitationNotice';
import { CellRiskSection } from './CellRiskSection';
import { OccurrenceRegister } from './OccurrenceRegister';
import { ValueSection } from './ValueSection';
import { ReportLauncher } from '../report/ReportLauncher';
import { PageSkeleton } from '../../app/Skeletons';
import './decision.css';

const TwinWorkspace = lazy(() => import('../twin/TwinWorkspace')
  .then(({ TwinWorkspace }) => ({ default: TwinWorkspace })));

/** "O que fazer com isso?" — risk per plantation cell, exposed value and budgeted prevention. */
export function DecisionArea() {
  return (
    <main className="decision-area">
      <header className="decision-head">
        <span className="eyebrow">Leste de Mato Grosso do Sul · apoio à decisão</span>
        <h1>Decisão</h1>
        <p>Onde o risco encontra o valor plantado, e o que um orçamento de prevenção cobre.</p>
      </header>
      <LimitationNotice>
        <strong>Prioridades aqui são apoio à decisão, não ordens operacionais.</strong>{' '}
        Toda ação depende de confirmação humana e do protocolo de cada empresa.
      </LimitationNotice>
      <section className="decision-section" aria-labelledby="decision-cells-title">
        <h2 id="decision-cells-title">Risco por célula de plantio</h2>
        <CellRiskSection />
      </section>
      <section className="decision-section" aria-labelledby="decision-value-title">
        <h2 id="decision-value-title">Valor exposto e ações sob orçamento</h2>
        <ValueSection />
      </section>
      <section className="decision-section" aria-labelledby="decision-occurrences-title">
        <h2 id="decision-occurrences-title">Registro de ocorrências de campo</h2>
        <OccurrenceRegister />
      </section>
      <section className="decision-section" aria-labelledby="decision-report-title">
        <h2 id="decision-report-title">Relatório em PDF</h2>
        <ReportLauncher />
      </section>
      <Suspense fallback={<PageSkeleton label="Carregando demonstração…" />}>
        <TwinWorkspace />
      </Suspense>
    </main>
  );
}

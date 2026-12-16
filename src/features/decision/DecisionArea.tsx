import { lazy, Suspense } from 'react';
import { LimitationNotice } from '../../app/ui/LimitationNotice';
import { EmptyIllustration } from '../../app/ui/EmptyIllustration';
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
        <div className="decision-empty" role="status">
          <EmptyIllustration />
          <div>
            <strong>Risco por célula ainda não publicado</strong>
            <p>
              Quando o estudo por célula de plantio for gerado, esta seção mostra o
              risco de cada célula, o valor exposto em R$ e a priorização de
              prevenção sob um orçamento — todos como estimativas.
            </p>
          </div>
        </div>
      </section>
      <Suspense fallback={<PageSkeleton label="Carregando demonstração…" />}>
        <TwinWorkspace />
      </Suspense>
    </main>
  );
}

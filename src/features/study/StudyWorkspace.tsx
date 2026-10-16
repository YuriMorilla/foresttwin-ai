import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { loadStudy } from '../../study/loadStudy';
import type { StudyEvaluation, StudySnapshot } from '../../study/studySchema';
import { StudyMap } from './StudyMap';
import './study.css';

type Bundle = { snapshot: StudySnapshot; evaluation: StudyEvaluation };
const number = (n: number | null) => n === null ? 'Indefinido (null)' : n.toLocaleString('pt-BR', { minimumFractionDigits: 6, maximumFractionDigits: 6 });
function ScientificResults({ evaluation }: { evaluation: StudyEvaluation }) {
  return <section className="study-results" aria-label="Método e resultados científicos">
    <h2>Método e resultados</h2>
    <p>Calendário e geografia melhoram a estimativa de ao menos uma detecção orbital INPE em um município nas próximas 72 horas?</p>
    <p>Alvo: <code>label_fire_detection_72h</code>, intervalo (t, t+72h]. Unidade: município × dia UTC. Detecção orbital não equivale a incêndio confirmado.</p>
    <p>Regressão logística regularizada versus baseline de prevalência mensal com suavização de Laplace. Features: calendário e geografia IBGE 2019. Treino: 2021–2022; ajuste: 2023; 2024 excluído; teste intocado: 2025. Três Lagoas e vizinhos ficam fora de todo ajuste.</p>
    <p className="study-conclusion"><strong>{evaluation.conclusion.g2_passed ? 'Comparação G2 atingida' : 'G2 não atingido'}</strong><br />Melhora temporal: {evaluation.conclusion.temporal_improvement === null ? 'indefinida' : evaluation.conclusion.temporal_improvement ? 'sim' : 'não'}. Melhora espacial: {evaluation.conclusion.spatial_improvement === null ? 'indefinida' : evaluation.conclusion.spatial_improvement ? 'sim' : 'não'}. Critério: AP maior e Brier menor nos dois testes. Sem validação operacional.</p>
    {(['temporal_test', 'spatial_test'] as const).map((split) => <section key={split}>
      <h3>{split === 'temporal_test' ? 'Teste temporal · MS fora da região' : 'Teste espacial e temporal · região reservada'}</h3>
      <div className="study-table-scroll"><table><caption>Métricas calculadas em 2025 · AP maior e Brier menor são melhores</caption><thead><tr><th>Métrica</th><th>Modelo</th><th>Baseline</th></tr></thead><tbody>
        {(['sample_count', 'positive_count', 'prevalence', 'pr_auc', 'brier', 'experimental_threshold', 'threshold_precision', 'threshold_recall', 'calibration_ece'] as const).map((key) => <tr key={key}><th>{{ sample_count: 'Amostras', positive_count: 'Positivos', prevalence: 'Prevalência', pr_auc: 'PR-AUC (AP)', brier: 'Brier', experimental_threshold: 'Limiar experimental', threshold_precision: 'Precisão no limiar', threshold_recall: 'Recall no limiar', calibration_ece: 'Erro de calibração (ECE)' }[key]}</th>{(['model', 'baseline'] as const).map((predictor) => <td key={predictor}>{key.endsWith('count') ? evaluation.metrics[split][predictor][key] : number(evaluation.metrics[split][predictor][key])}</td>)}</tr>)}
        <tr><th>Precisão orçamento top 5</th><td>{number(evaluation.metrics[split].model.budget.precision)}</td><td>{number(evaluation.metrics[split].baseline.budget.precision)}</td></tr>
        <tr><th>Recall orçamento top 5</th><td>{number(evaluation.metrics[split].model.budget.recall)}</td><td>{number(evaluation.metrics[split].baseline.budget.recall)}</td></tr>
        <tr><th>Seleções no orçamento</th><td>{evaluation.metrics[split].model.budget.selected_count}</td><td>{evaluation.metrics[split].baseline.budget.selected_count}</td></tr>
      </tbody></table></div>
      <details><summary>Incerteza, calibração e matriz de confusão</summary>{(['model', 'baseline'] as const).map((predictor) => {
        const metric = evaluation.metrics[split][predictor];
        return <div key={predictor}><h4>{predictor === 'model' ? 'Modelo' : 'Baseline'} · {metric.status}</h4>
          <p>AP IC95%: {metric.uncertainty.pr_auc_95?.map(number).join(' a ') ?? 'Indefinido (null)'}<br />Brier IC95%: {metric.uncertainty.brier_95?.map(number).join(' a ') ?? 'Indefinido (null)'}</p>
          <p>{metric.uncertainty.method} · {metric.uncertainty.valid_resamples}/{metric.uncertainty.resamples} reamostragens válidas. {metric.uncertainty.reason}</p>
          <p>Confusão no limiar: TN {metric.confusion_matrix.tn}, FP {metric.confusion_matrix.fp}, FN {metric.confusion_matrix.fn}, TP {metric.confusion_matrix.tp}.</p>
          <p>Confusão no orçamento: TN {metric.budget.confusion_matrix.tn}, FP {metric.budget.confusion_matrix.fp}, FN {metric.budget.confusion_matrix.fn}, TP {metric.budget.confusion_matrix.tp}.</p>
          <table><caption>Calibração</caption><thead><tr><th>Faixa</th><th>n</th><th>Prob.</th><th>Observado</th></tr></thead><tbody>{metric.calibration.map((bin) => <tr key={bin.lower}><td>{bin.lower}–{bin.upper}</td><td>{bin.sample_count}</td><td>{number(bin.mean_probability)}</td><td>{number(bin.observed_frequency)}</td></tr>)}</tbody></table>
        </div>;
      })}</details>
      <details><summary>Análise descritiva de erro por mês e município</summary>{(['model', 'baseline'] as const).map((predictor) => <div key={predictor}><h4>{predictor === 'model' ? 'Modelo' : 'Baseline'}</h4>{(['by_month', 'by_municipality'] as const).map((group) => <div className="study-table-scroll" key={group}><table><caption>{group === 'by_month' ? 'Por mês' : 'Por código municipal'} · descrição, sem inferência causal</caption><thead><tr><th>Grupo</th><th>n</th><th>Positivos</th><th>Brier</th><th>AP</th></tr></thead><tbody>{evaluation.errors[split][predictor][group].map((row) => <tr key={'month' in row ? row.month : row.municipality_code}><td>{'month' in row ? row.month : row.municipality_code}</td><td>{row.sample_count}</td><td>{row.positive_count}</td><td>{number(row.brier)}</td><td>{number(row.pr_auc)}</td></tr>)}</tbody></table></div>)}</div>)}</details>
    </section>)}
    <p>O orçamento seleciona os cinco municípios de maior estimativa por dia na população estadual de teste, antes de separar as regiões. O limiar é experimental e não cria alerta.</p>
    <p>Os labels se sobrepõem por 72 horas. Os intervalos usam blocos temporais de 14 dias com ajustes fixos; não demonstram significância pareada nem benefício operacional. A disponibilidade histórica de cada linha não é conhecida; não há replay em tempo real nem validação de campo.</p>
    <details><summary>Versões e limitações do artefato</summary><p>Modelo: {evaluation.metadata.model_version}<br />Dataset: {evaluation.metadata.dataset_version}<br />Política: {evaluation.metadata.policy_version}</p><p className="study-hash">SHA-256 modelo: {evaluation.metadata.model_sha256}<br />SHA-256 dataset: {evaluation.metadata.dataset_sha256}</p><ul>{evaluation.metadata.quality.limitations.map((item) => <li key={item}>{item}</li>)}</ul></details>
  </section>;
}
export function StudyWorkspace({ modeSelector }: { modeSelector?: ReactNode }) {
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [start, setStart] = useState('2025-01-01');
  const [end, setEnd] = useState('2025-12-31');
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<'observations' | 'method'>('observations');
  useEffect(() => {
    let active = true;
    loadStudy().then((value) => { if (active) { setBundle(value); setError(false); } }).catch(() => { if (active) { setBundle(null); setError(true); } });
    return () => { active = false; };
  }, [attempt]);
  const snapshot = bundle?.snapshot;
  const validPeriod = start >= '2025-01-01' && end <= '2025-12-31' && start <= end && !!start && !!end;
  const detections = snapshot?.detections.filter((d) => validPeriod && d.observed_at.slice(0, 10) >= start && d.observed_at.slice(0, 10) <= end) ?? [];
  const detectionCount = `${detections.length} ${detections.length === 1 ? 'detecção' : 'detecções'} no período`;
  const detection = detections.find((d) => d.id === selected);
  const municipality = snapshot?.municipalities.find((m) => m.code === selected);
  const selectedSource = snapshot?.sources.find((s) => s.id === (detection?.source_id ?? municipality?.source_id));
  function period(value: string, setter: (value: string) => void) { setter(value); setSelected(null); }
  return <main className="study-workspace">
    <header className="study-header"><div className="study-brand"><span className="brand-mark" aria-hidden="true">F</span><div><strong>ForestTwin <span>Estudo MS</span></strong><small>Três Lagoas e municípios vizinhos · 2025</small></div></div><div className="study-mode">{modeSelector}<span>Dados públicos reais · históricos · INPE / IBGE</span></div></header>
    {!bundle && <div className="study-state" role={error ? 'alert' : 'status'}><h1>{error ? 'Estudo indisponível' : 'Carregando Estudo MS…'}</h1><p>{error ? 'Não foi possível carregar e validar os dois artefatos da mesma versão.' : 'Validando observações, proveniência e avaliação científica.'}</p>{error && <button onClick={() => { setError(false); setAttempt((v) => v + 1); }}>Tentar novamente</button>}</div>}
    {bundle && snapshot && <div className="study-body">
      <section className="study-geography" aria-label="Geografia regional"><StudyMap snapshot={snapshot} detections={detections} selected={selected} onSelect={(id) => { setSelected(id); setTab('observations'); }} /><div className="study-map-caption"><strong>Histórico de 2025 · {detectionCount}</strong><span>{snapshot.caveats.pixel_center}</span></div></section>
      <aside className="study-panel" aria-label="Contexto regional">
        <div className="study-tabs"><button aria-pressed={tab === 'observations'} onClick={() => setTab('observations')}>Observações</button><button aria-pressed={tab === 'method'} onClick={() => setTab('method')}>Método e resultados</button></div>
        {tab === 'observations' ? <>
          <h1>Recorte regional</h1><p className="study-intro">5 municípios · limites IBGE 2023. Selecione no mapa ou na lista para inspecionar a fonte.</p>
          <div className="study-period"><label>De (UTC)<input type="date" min="2025-01-01" max="2025-12-31" value={start} onChange={(e) => period(e.target.value, setStart)} /></label><label>Até (UTC)<input type="date" min="2025-01-01" max="2025-12-31" value={end} onChange={(e) => period(e.target.value, setEnd)} /></label></div>
          {!validPeriod && <p role="alert">Escolha um intervalo válido dentro de 2025.</p>}
          <p className="study-count">{detectionCount}</p>
          {selected && (detection || municipality) && <section className="study-selection" aria-label="Seleção do estudo"><button className="study-close" aria-label="Fechar seleção" onClick={() => setSelected(null)}>×</button><h2>{municipality?.name ?? 'Detecção orbital não confirmada'}</h2>
            {detection && <><p>ID: <code>{detection.id}</code></p><p>Município IBGE: {snapshot.municipalities.find((m) => m.code === detection.municipality_code)?.name} ({detection.municipality_code})</p><p>Passagem / observação (UTC)<br /><time dateTime={detection.observed_at}>{detection.observed_at}</time></p><p>Obtenção / disponibilidade conservadora (UTC)<br /><time dateTime={detection.available_at}>{detection.available_at}</time></p><p>Longitude {detection.longitude}; latitude {detection.latitude}. Centro do pixel.</p><p>Município informado pelo INPE: {detection.source_municipality}. Divergência com a malha: {detection.source_disagreement ? 'sim' : 'não'}. Na borda: {detection.on_boundary ? 'sim' : 'não'}.</p></>}
            {municipality && <><p>IBGE · malha 2023</p><p>Código: {municipality.code} · {detections.filter((d) => d.municipality_code === municipality.code).length} detecções no período.</p><p>Área original calculada em EPSG:6933. Exibição simplificada a 100 m; atribuição pela geometria original.</p></>}
            {selectedSource && <><p>Origem: externa · <a href={selectedSource.url} target="_blank" rel="noreferrer">{selectedSource.attribution}</a></p><p className="study-hash">SHA-256: {selectedSource.sha256}</p></>}
          </section>}
          <div className="study-municipalities">{snapshot.municipalities.map((m) => <button key={m.code} aria-label={`Selecionar município ${m.name}`} aria-pressed={selected === m.code} onClick={() => setSelected(m.code)}><span>{m.name}<small>{m.code}</small></span><strong>{detections.filter((d) => d.municipality_code === m.code).length}</strong></button>)}</div>
          <details className="study-detection-list"><summary>Inspecionar {detections.length} detecções não confirmadas</summary>{detections.map((d) => <button key={d.id} aria-label={`Selecionar detecção ${d.id}`} onClick={() => setSelected(d.id)}>{d.observed_at.slice(0, 16).replace('T', ' ')} UTC · {snapshot.municipalities.find((m) => m.code === d.municipality_code)?.name}</button>)}</details>
          {detections.length === 0 && <p role="status">Sem detecções no período selecionado. Ausência de detecção não garante ausência de fogo.</p>}
          <section className="study-provenance"><h2>Proveniência e tempo</h2><p>Contexto da obtenção (as_of, UTC): <time dateTime={snapshot.as_of}>{snapshot.as_of}</time></p><p>A disponibilidade é a primeira obtenção completa do arquivo anual. A publicação histórica de cada registro é desconhecida. Estudo retrospectivo, sem replay operacional ou validação de campo.</p><details><summary>Fontes, hashes e versão</summary><p className="study-hash">Build: {snapshot.build_id}<br />Snapshot: {snapshot.artifact_version}</p>{snapshot.sources.map((s) => <p key={s.id}><a href={s.url} target="_blank" rel="noreferrer">{s.id} · {s.attribution}</a><br />Obtenção UTC: {s.retrieved_at}<br /><span className="study-hash">SHA-256: {s.sha256}</span></p>)}</details></section>
        </> : <ScientificResults evaluation={bundle.evaluation} />}
      </aside>
    </div>}
  </main>;
}

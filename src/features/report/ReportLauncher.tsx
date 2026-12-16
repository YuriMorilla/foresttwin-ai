import { useState } from 'react';
import { Button } from '@mui/material';
import { MUNICIPALITY_NAMES } from '../decision/useJson';
import { DEFAULT_REPORT, readReportParams, reportSearch } from './report';

/** Choose area and period, then open the printable report. */
export function ReportLauncher() {
  const [params, setParams] = useState(DEFAULT_REPORT);
  const href = reportSearch(readReportParams(reportSearch(params)));
  return (
    <div className="report-launcher">
      <p>
        Detecções orbitais, risco estimado por célula, ocorrências de campo e a limitação do modelo, numa página
        pronta para salvar como PDF.
      </p>
      <div className="report-launcher-fields">
        <label>Área
          <select value={params.area} onChange={(e) => setParams({ ...params, area: e.target.value })}>
            <option value="all">Região do estudo</option>
            {Object.entries(MUNICIPALITY_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label>De<input type="date" value={params.from} onChange={(e) => setParams({ ...params, from: e.target.value })} /></label>
        <label>Até<input type="date" value={params.to} onChange={(e) => setParams({ ...params, to: e.target.value })} /></label>
        <Button variant="contained" href={href}>Abrir relatório</Button>
      </div>
    </div>
  );
}

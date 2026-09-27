// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createDemoScenario } from '../../../src/demo/scenario';
import { PlotContextPanel } from '../../../src/features/operations/PlotContextPanel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const data = createDemoScenario();

describe('PlotContextPanel', () => {
  it('renders nothing when no plot is selected', () => {
    const { container } = render(<PlotContextPanel data={data} plotId={null} onClose={vi.fn()} />);
    expect(container.textContent).toBe('');
  });

  it('shows separate danger and priority, unconfirmed orbital evidence, provenance and human gate', () => {
    const withDetection = structuredClone(data);
    const priority = withDetection.priorities.find((item) => item.plot_id === 'plot-03');
    if (!priority) throw new Error('Missing test priority');
    priority.nearest_detection = { detection_id: 'detection-01', distance_m: 0, method: 'projected_utm', unit: 'm' };
    render(<PlotContextPanel data={withDetection} plotId="plot-03" onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: /Talhão 03/ })).toBeTruthy();
    expect(screen.getByText(/prioridade demonstrativa: alta/i)).toBeTruthy();
    expect(screen.getByText(/FireDanger: alto/i)).toBeTruthy();
    const detection = screen.getByRole('region', { name: /detecção orbital/i });
    expect(within(detection).getByText(/detecção orbital não confirmada/i)).toBeTruthy();
    expect(within(detection).getByText(/fonte: fictional-orbital-demo/i)).toBeTruthy();
    expect(within(detection).getByText(/observado em:/i)).toBeTruthy();
    expect(within(detection).getByText(/disponível em:/i)).toBeTruthy();
    expect(within(detection).getByText(/qualidade:/i)).toBeTruthy();
    expect(screen.getByText(/DEMO_HIGH_DANGER/)).toBeTruthy();
    expect(screen.getByText(/histórico demonstrativo/i)).toBeTruthy();
    expect(screen.getByText(/validação humana/i)).toBeTruthy();
    expect(screen.getByText(/Dados simulados — demonstração/i)).toBeTruthy();
    expect(screen.queryByText(/incêndio confirmado/i)).toBeNull();
  });

  it('shows metric detection distance only when supplied by the contract', () => {
    const withDistance = structuredClone(data);
    const priority = withDistance.priorities.find((item) => item.plot_id === 'plot-03');
    if (!priority) throw new Error('Missing test priority');
    priority.nearest_detection = { detection_id: 'detection-01', distance_m: 125, method: 'projected_utm', unit: 'm' };
    render(<PlotContextPanel data={withDistance} plotId="plot-03" onClose={vi.fn()} />);
    expect(screen.getByText(/125 m/)).toBeTruthy();
  });

  it('identifies farm weather as non-local context with station, coordinates, source and quality', () => {
    render(<PlotContextPanel data={data} plotId="plot-01" onClose={vi.fn()} />);
    const weather = screen.getByRole('region', { name: /meteorologia da fazenda/i });
    expect(within(weather).getByText(/não representa medição local do talhão/i)).toBeTruthy();
    expect(within(weather).getByText(/sensor-01/)).toBeTruthy();
    expect(within(weather).getByText(/longitude -47,098.*latitude -22,107/i)).toBeTruthy();
    expect(within(weather).getByText(/fonte: fictional-demo/i)).toBeTruthy();
    expect(within(weather).getByText(/qualidade: boa/i)).toBeTruthy();
  });

  it('abstains from a priority or danger claim when data is insufficient', () => {
    render(<PlotContextPanel data={data} plotId="plot-06" onClose={vi.fn()} />);
    expect(screen.getAllByText(/dados insuficientes/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/FireDanger: alto/i)).toBeNull();
  });

  it('allows closing the contextual panel', async () => {
    const onClose = vi.fn();
    render(<PlotContextPanel data={data} plotId="plot-03" onClose={onClose} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /fechar contexto/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('anchors the context as a bottom sheet on a narrow screen', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 900px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    render(<PlotContextPanel data={data} plotId="plot-03" onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: /Talhão 03/ }).closest('.MuiDrawer-anchorBottom')).not.toBeNull();
  });
});

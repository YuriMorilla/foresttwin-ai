// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createDemoScenario } from '../../../src/demo/scenario';
import { OperationsHud } from '../../../src/features/operations/OperationsHud';
import type { VisibleLayers, DetectionMode } from '../../../src/domain/mapView';

afterEach(cleanup);

const data = createDemoScenario();
const layers: VisibleLayers = { plots: true, detections: true, sensors: false };

function renderHud(overrides: Partial<React.ComponentProps<typeof OperationsHud>> = {}) {
  const onSelectPlot = vi.fn();
  const onVisibleLayersChange = vi.fn();
  const onDetectionModeChange = vi.fn();
  render(<OperationsHud
    data={data}
    selectedPlotId={null}
    onSelectPlot={onSelectPlot}
    visibleLayers={layers}
    onVisibleLayersChange={onVisibleLayersChange}
    detectionMode={'points' as DetectionMode}
    onDetectionModeChange={onDetectionModeChange}
    {...overrides}
  />);
  return { onSelectPlot, onVisibleLayersChange, onDetectionModeChange };
}

describe('OperationsHud', () => {
  it('searches by plot name or identifier and selects the matching plot', async () => {
    const user = userEvent.setup();
    const { onSelectPlot } = renderHud();
    const search = screen.getByRole('textbox', { name: /pesquisar talhão/i });

    await user.type(search, 'Talhão 03');
    await user.click(screen.getByRole('button', { name: /Talhão 03/ }));
    expect(onSelectPlot).toHaveBeenLastCalledWith('plot-03');

    await user.clear(search);
    await user.type(search, 'plot-04');
    await user.click(screen.getByRole('button', { name: /Talhão 04/ }));
    expect(onSelectPlot).toHaveBeenLastCalledWith('plot-04');
  });

  it('shows priority as demonstrative and FireDanger as a separate value', () => {
    renderHud();
    const item = screen.getByRole('button', { name: /Talhão 03/ });
    expect(within(item).getByText(/prioridade demonstrativa: alta/i)).toBeTruthy();
    expect(within(item).getByText(/FireDanger: alto/i)).toBeTruthy();
    expect(screen.getByText(/Dados simulados — demonstração/i)).toBeTruthy();
  });

  it('ranks a priority with insufficient quality alongside insufficient-data plots', () => {
    const withInsufficientPriority = structuredClone(data);
    const priority = withInsufficientPriority.priorities.find((item) => item.plot_id === 'plot-01');
    if (!priority) throw new Error('Missing test priority');
    priority.level = 'high';
    priority.quality.status = 'insufficient';
    renderHud({ data: withInsufficientPriority });

    const items = screen.getAllByRole('button', { name: /Talhão 0/ });
    expect(items.at(-2)?.textContent).toContain('Talhão 01');
    expect(items.at(-1)?.textContent).toContain('Talhão 06');
    expect(within(items.at(-2)!).getByText(/prioridade demonstrativa: dados insuficientes/i)).toBeTruthy();
  });

  it('toggles each layer without changing the other layer values', async () => {
    const user = userEvent.setup();
    const { onVisibleLayersChange } = renderHud();
    await user.click(screen.getByRole('checkbox', { name: /talhões/i }));
    expect(onVisibleLayersChange).toHaveBeenLastCalledWith({ plots: false, detections: true, sensors: false });
    await user.click(screen.getByRole('checkbox', { name: /detecções orbitais/i }));
    expect(onVisibleLayersChange).toHaveBeenLastCalledWith({ plots: true, detections: false, sensors: false });
    await user.click(screen.getByRole('checkbox', { name: /sensores/i }));
    expect(onVisibleLayersChange).toHaveBeenLastCalledWith({ plots: true, detections: true, sensors: true });
  });

  it('switches detection representation without toggling the detection layer', async () => {
    const user = userEvent.setup();
    const { onVisibleLayersChange, onDetectionModeChange } = renderHud();
    await user.click(screen.getByRole('radio', { name: /heatmap/i }));
    expect(onDetectionModeChange).toHaveBeenCalledWith('heatmap');
    expect(onVisibleLayersChange).not.toHaveBeenCalled();
  });
});

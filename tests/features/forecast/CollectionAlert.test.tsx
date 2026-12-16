// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollectionAlert, RESUME_COMMAND } from '../../../src/features/forecast/CollectionAlert';
import type { SourceStatus } from '../../../src/app/useSourceStatus';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const source = (over: Partial<SourceStatus>): SourceStatus => ({
  id: 'inpe', label: 'INPE', short: 'INPE', state: 'ok', text: '', detail: '', age: null, error: null, ...over,
});

it('names each stopped source, how long ago, and its last error', () => {
  render(
    <CollectionAlert
      state="expired"
      lastIssuedAge="há 14 dias"
      sources={[
        source({ state: 'stale', age: 'há 13 dias' }),
        source({ id: 'forecast', label: 'Previsão', state: 'failed', age: 'há 14 dias', error: 'GFS_UNUSABLE: timeout' }),
        source({ id: 'gfs', label: 'Meteorologia', state: 'ok', age: 'há 2 min' }),
      ]}
    />,
  );
  const card = screen.getByRole('region', { name: 'Coleta parada' });
  expect(card.textContent).toContain('A última previsão foi emitida há 14 dias e já venceu');
  expect(card.textContent).toContain('INPE: dados de há 13 dias');
  expect(card.textContent).toContain('Previsão: a última coleta falhou; dados de há 14 dias. Último erro: GFS_UNUSABLE: timeout');
  expect(card.textContent).not.toContain('Meteorologia');
  expect(card.textContent).toContain(RESUME_COMMAND);
});

it('explains a computer that never collected', () => {
  render(<CollectionAlert state="missing" lastIssuedAge={null} sources={[source({ state: 'missing' })]} />);
  const card = screen.getByRole('region', { name: 'Coleta parada' });
  expect(card.textContent).toContain('Nenhuma previsão foi publicada neste computador');
  expect(card.textContent).toContain('INPE: não publicado');
});

it('copies the resume command and says so next to the button', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  render(<CollectionAlert state="expired" lastIssuedAge="há 2 dias" sources={[]} />);
  fireEvent.click(screen.getByRole('button', { name: `Copiar o comando ${RESUME_COMMAND}` }));
  expect(writeText).toHaveBeenCalledWith(RESUME_COMMAND);
  expect(await screen.findByText('Copiado')).toBeTruthy();
});

it('tells the user to copy by hand when the clipboard refuses', async () => {
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
  render(<CollectionAlert state="expired" lastIssuedAge="há 2 dias" sources={[]} />);
  fireEvent.click(screen.getByRole('button', { name: `Copiar o comando ${RESUME_COMMAND}` }));
  expect(await screen.findByText('Selecione e copie o comando')).toBeTruthy();
});

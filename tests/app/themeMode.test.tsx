// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readChoice, THEME_STORAGE_KEY, useThemeChoice } from '../../src/app/themeMode';

function Probe() {
  const { choice, choose } = useThemeChoice();
  return (
    <>
      <output>{choice}</output>
      <button onClick={() => choose('dark')}>dark</button>
      <button onClick={() => choose('system')}>system</button>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});

it('persists a manual choice and paints it on <html>', () => {
  render(<Probe />);
  act(() => fireEvent.click(screen.getByText('dark')));
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  act(() => fireEvent.click(screen.getByText('system')));
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  expect(document.documentElement.dataset.theme).toBe('light');
});

it('keeps working when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(readChoice()).toBe('system');
  render(<Probe />);
  act(() => fireEvent.click(screen.getByText('dark')));
  expect(document.querySelector('output')?.textContent).toBe('dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
});

it('ignores unknown stored values', () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'neon');
  expect(readChoice()).toBe('system');
});

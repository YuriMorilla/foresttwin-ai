import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'foresttwin.theme';
const THEME_EVENT = 'foresttwin:theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function readChoice(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

function systemTheme(): ResolvedTheme {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
    ? 'dark'
    : 'light';
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  return choice === 'system' ? systemTheme() : choice;
}

export function applyTheme(choice: ThemeChoice) {
  const resolved = resolveTheme(choice);
  if (document.documentElement.dataset.theme !== resolved) {
    document.documentElement.dataset.theme = resolved;
  }
  window.dispatchEvent(new Event(THEME_EVENT));
  return resolved;
}

function subscribe(callback: () => void) {
  window.addEventListener(THEME_EVENT, callback);
  return () => window.removeEventListener(THEME_EVENT, callback);
}

/** The theme currently painted on <html>, updated on every change. */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'),
    () => 'light',
  );
}

/** Saved choice (light, dark or following the system), persisted when possible. */
export function useThemeChoice() {
  const [choice, setChoice] = useState<ThemeChoice>(readChoice);
  useEffect(() => {
    applyTheme(choice);
    if (choice !== 'system' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(DARK_QUERY);
    const follow = () => applyTheme('system');
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  }, [choice]);
  const choose = useCallback((next: ThemeChoice) => {
    try {
      if (next === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
      else window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* Private mode or blocked storage: the choice lasts for this page only. */
    }
    setChoice(next);
  }, []);
  return { choice, choose };
}

let probe: CanvasRenderingContext2D | null | undefined;
/** Resolve a CSS custom property (including color-mix) to a color MapLibre can parse. */
export function tokenColor(name: string, fallback = 'transparent'): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!raw) return fallback;
  const element = document.createElement('span');
  element.style.color = raw;
  element.style.display = 'none';
  document.body.appendChild(element);
  const computed = getComputedStyle(element).color;
  element.remove();
  if (probe === undefined) {
    try {
      probe = document.createElement('canvas').getContext('2d');
    } catch {
      probe = null;
    }
  }
  if (!probe) return computed || fallback;
  probe.fillStyle = fallback;
  probe.fillStyle = computed;
  return String(probe.fillStyle);
}

export const MAP_TOKENS = [
  '--map-bg',
  '--map-land',
  '--map-land-selected',
  '--map-line',
  '--map-line-selected',
  '--map-forest',
  '--map-point',
  '--map-point-ring',
  '--map-abstain',
  '--data-model',
  '--risk-1',
  '--risk-2',
  '--risk-3',
  '--risk-4',
  '--risk-5',
] as const;
export type MapPalette = Record<(typeof MAP_TOKENS)[number], string>;

export function mapPalette(): MapPalette {
  return Object.fromEntries(MAP_TOKENS.map((name) => [name, tokenColor(name)])) as MapPalette;
}

/** Map colors for the painted theme; recomputed whenever the theme changes. */
export function useMapPalette(): MapPalette {
  const theme = useResolvedTheme();
  // The palette is read from the CSS painted for `theme`, so the theme is the dependency.
  return useMemo(() => mapPalette(), [theme]);
}

import type { MouseEvent } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import DarkModeOutlined from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlined from '@mui/icons-material/LightModeOutlined';
import SettingsBrightnessOutlined from '@mui/icons-material/SettingsBrightnessOutlined';
import { useThemeChoice, type ThemeChoice } from './themeMode';
import { STATE_TEXT, useSourceStatus } from './useSourceStatus';

import type { Area } from './routes';
export type { Area } from './routes';
export const AREAS: { id: Area; label: string; question: string }[] = [
  { id: 'map', label: 'Mapa', question: 'O que aconteceu e o que está acontecendo?' },
  { id: 'forecast', label: 'Previsão', question: 'O que pode acontecer nas próximas 72 h?' },
  { id: 'decision', label: 'Decisão', question: 'O que fazer com isso?' },
];

const NEXT: Record<ThemeChoice, ThemeChoice> = { light: 'dark', dark: 'system', system: 'light' };
const THEME_LABEL: Record<ThemeChoice, string> = { light: 'claro', dark: 'escuro', system: 'do sistema' };

function ThemeToggle() {
  const { choice, choose } = useThemeChoice();
  const Icon = choice === 'light' ? LightModeOutlined : choice === 'dark' ? DarkModeOutlined : SettingsBrightnessOutlined;
  const label = `Tema ${THEME_LABEL[choice]}. Mudar para ${THEME_LABEL[NEXT[choice]]}`;
  return (
    <Tooltip title={label}>
      <IconButton className="theme-toggle" size="small" aria-label={label} onClick={() => choose(NEXT[choice])}>
        <Icon sx={{ fontSize: 20 }} />
      </IconButton>
    </Tooltip>
  );
}

function SourceStatus() {
  const sources = useSourceStatus();
  return (
    <ul className="source-status" aria-label="Estado das fontes publicadas">
      {sources.map((source) => (
        <li key={source.id} data-state={source.state}>
          <Tooltip title={source.detail}>
            <span tabIndex={0} aria-label={source.detail}>
              <i aria-hidden="true" />
              <span className="source-status-label">{source.label}</span>
              <span className="source-status-short" aria-hidden="true">{source.short}</span>
              <span className="source-status-text">{STATE_TEXT[source.state]}</span>
            </span>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

export function AppHeader({ area, onNavigate }: { area: Area; onNavigate: (area: Area) => void }) {
  function follow(event: MouseEvent<HTMLAnchorElement>, destination: Area) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (destination !== area) onNavigate(destination);
  }
  return (
    <header className="app-header">
      <a className="app-brand" href="?view=map" onClick={(event) => follow(event, 'map')} aria-label="ForestTwin AI, início">
        <span className="app-mark" aria-hidden="true">F</span>
        <strong>
          ForestTwin<span> AI</span>
        </strong>
      </a>
      <nav className="app-nav" aria-label="Áreas da apresentação">
        {AREAS.map(({ id, label, question }) => (
          <Tooltip key={id} title={question} describeChild>
            <a href={`?view=${id}`} aria-current={area === id ? 'page' : undefined} onClick={(event) => follow(event, id)}>
              {label}
            </a>
          </Tooltip>
        ))}
      </nav>
      <div className="app-header-tools">
        <SourceStatus />
        <ThemeToggle />
      </div>
    </header>
  );
}

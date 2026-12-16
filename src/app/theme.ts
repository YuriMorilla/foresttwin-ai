import { createTheme } from '@mui/material/styles';

/**
 * MUI mirror of tokens.css. Palette values are the CSS variables themselves
 * (nativeColor uses CSS relative colors), so tokens.css stays the single
 * source of literal colors and dark mode follows data-theme automatically.
 */
const v = (name: string) => `var(${name})`;

export const theme = createTheme({
  cssVariables: { nativeColor: true },
  palette: {
    primary: { main: v('--primary'), dark: v('--primary-strong'), light: v('--primary-soft'), contrastText: v('--on-primary') },
    secondary: { main: v('--accent'), contrastText: v('--on-primary') },
    error: { main: v('--danger-500') },
    warning: { main: v('--warning-500') },
    info: { main: v('--info-500') },
    success: { main: v('--success-500') },
    background: { default: v('--app-bg'), paper: v('--surface') },
    text: { primary: v('--text'), secondary: v('--text-muted') },
    divider: v('--border'),
  },
  typography: {
    fontFamily: v('--font-sans'),
    fontSize: 14,
    htmlFontSize: 16,
    h1: { fontSize: v('--text-2xl'), fontWeight: 650, letterSpacing: '-0.02em' },
    h2: { fontSize: v('--text-xl'), fontWeight: 650, letterSpacing: '-0.01em' },
    h3: { fontSize: v('--text-lg'), fontWeight: 600 },
    h6: { fontSize: v('--text-md'), fontWeight: 600 },
    body1: { fontSize: v('--text-sm') },
    body2: { fontSize: v('--text-sm') },
    caption: { fontSize: v('--text-xs') },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  shape: { borderRadius: 6 },
  transitions: { duration: { shortest: 150, shorter: 150, short: 200, standard: 200 } },
  components: {
    MuiButtonBase: { defaultProps: { disableRipple: true } },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { minHeight: 36, borderRadius: v('--radius-control') } },
    },
    MuiPaper: { styleOverrides: { rounded: { borderRadius: v('--radius-card') } } },
    MuiChip: { styleOverrides: { root: { borderRadius: v('--radius-pill'), fontWeight: 600 } } },
    MuiTooltip: {
      defaultProps: { arrow: true },
      styleOverrides: { tooltip: { fontSize: v('--text-xs'), background: v('--neutral-800') } },
    },
    MuiSkeleton: { defaultProps: { animation: 'wave' } },
  },
});

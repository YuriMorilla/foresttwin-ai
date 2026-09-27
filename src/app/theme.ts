import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: { primary: { main: '#235849' }, secondary: { main: '#c87729' }, background: { default: '#172d28', paper: '#f8faf6' }, text: { primary: '#17332c', secondary: '#51635c' } },
  typography: { fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif', fontSize: 13, h6: { fontWeight: 700 }, button: { textTransform: 'none' } },
  shape: { borderRadius: 10 },
  components: { MuiButton: { styleOverrides: { root: { minHeight: 40 } } } },
});

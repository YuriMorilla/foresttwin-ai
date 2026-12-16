import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Vendor groups get stable, cacheable chunks. MapLibre is only reached through
// dynamic import() (StudyMap, TwinWorkspace), so it is never an initial chunk;
// scripts/check-bundle.mjs enforces the 500 kB budget on initial chunks.
const vendorGroups: Array<[string, RegExp]> = [
  ['maplibre', /[\\/]node_modules[\\/]maplibre-gl[\\/]/],
  ['mui', /[\\/]node_modules[\\/](@mui|@emotion)[\\/]/],
  ['react', /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/],
  ['zod', /[\\/]node_modules[\\/]zod[\\/]/],
];

export default defineConfig({
  plugins: [react()],
  // Pre-bundle the MUI subpaths the lazy screens reach, so the dev server does
  // not discover them on first navigation and reload the page mid-test.
  // Keep the icon list in step with the @mui/icons-material imports in src/.
  optimizeDeps: {
    include: [
      '@mui/material',
      'maplibre-gl',
      '@mui/icons-material/ChevronRight',
      '@mui/icons-material/CloseOutlined',
      '@mui/icons-material/ContentCopyOutlined',
      '@mui/icons-material/DarkModeOutlined',
      '@mui/icons-material/FileDownloadOutlined',
      '@mui/icons-material/FileUploadOutlined',
      '@mui/icons-material/FirstPage',
      '@mui/icons-material/InfoOutlined',
      '@mui/icons-material/KeyboardArrowDown',
      '@mui/icons-material/KeyboardArrowUp',
      '@mui/icons-material/LastPage',
      '@mui/icons-material/LightModeOutlined',
      '@mui/icons-material/PlaceOutlined',
      '@mui/icons-material/PrintOutlined',
      '@mui/icons-material/RefreshOutlined',
      '@mui/icons-material/ReportProblemOutlined',
      '@mui/icons-material/SettingsBrightnessOutlined',
      '@mui/icons-material/TuneOutlined',
      '@mui/icons-material/ZoomOutMapOutlined',
    ],
  },
  // Transform the lazy screens at startup so the first visit (and parallel e2e
  // workers on a cold server) does not wait on on-demand compilation.
  server: {
    warmup: {
      clientFiles: [
        './src/features/live/LiveMonitor.tsx',
        './src/features/study/StudyMapCanvas.tsx',
        './src/features/twin/TwinWorkspace.tsx',
      ],
    },
  },
  build: {
    manifest: true,
    // Only the lazy MapLibre chunk and its worker exceed 500 kB; see check-bundle.
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks(id) {
          return vendorGroups.find(([, pattern]) => pattern.test(id))?.[0];
        },
      },
    },
  },
  test: { environment: 'node', exclude: [...configDefaults.exclude, 'e2e/**'] },
});

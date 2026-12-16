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

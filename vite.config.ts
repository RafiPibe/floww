import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// FLOWW_FIXTURES=1 builds the fixture tables at /__fixture into a separate output folder, for the layout
// checks in tests/layout. Without it the fixture code is not in the build at all.
const fixtures = process.env.FLOWW_FIXTURES === '1';

export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: ['.'] } },
  define: { __FLOWW_FIXTURES__: JSON.stringify(fixtures) },
  build: {
    ...(fixtures ? { outDir: 'dist-fixtures' } : {}),
    rolldownOptions: {
      output: {
        // Vendor code goes into its own chunks so the app chunk stays small and the vendor chunks cache
        // across deploys. framer-motion is left out on purpose: it stays in the lazy motionFeatures chunk.
        codeSplitting: {
          groups: [
            { name: 'supabase', test: /node_modules[\\/](@supabase|iceberg-js)[\\/]/, priority: 20 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
});

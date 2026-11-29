import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// FLOWW_FIXTURES=1 builds the fixture tables at /__fixture into a separate output folder, for the layout
// checks in tests/layout. Without it the fixture code is not in the build at all.
const fixtures = process.env.FLOWW_FIXTURES === '1';

export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: ['.'] } },
  define: { __FLOWW_FIXTURES__: JSON.stringify(fixtures) },
  build: fixtures ? { outDir: 'dist-fixtures' } : {},
});

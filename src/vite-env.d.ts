/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** True only in a build made with FLOWW_FIXTURES=1 (vite.config.ts). */
declare const __FLOWW_FIXTURES__: boolean;

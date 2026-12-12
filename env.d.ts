/// <reference types="vite/client" />

interface ImportMeta {
  readonly env: Record<string, string>;
} 
/** NORAD IDs with a pre-generated /satellite/<id>/ page (injected by vite.config.ts). */
declare const __SATELLITE_PAGE_IDS__: string[];

/// <reference types="vite/client" />

interface ImportMeta {
  readonly env: Record<string, string>;
} 
/** NORAD ID → slug of its pre-generated /satellite/<id>/<slug>.html page (injected by vite.config.ts). */
declare const __SATELLITE_PAGES__: Record<string, string>;

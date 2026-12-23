// True only on a running Vite dev server (`vite serve`, i.e. npm run dev).
//
// import.meta.env.DEV alone is not enough: `vite build --mode development`
// (or a build run with NODE_ENV=development) embeds DEV=true into a static
// bundle. import.meta.hot, by contrast, exists only when the dev server
// serves the module with HMR; every `vite build` replaces it with undefined.
// Use this for URL overrides that must never reach a deployed build.

export function isDevServer(): boolean {
  return import.meta.env.DEV && import.meta.hot !== undefined;
}

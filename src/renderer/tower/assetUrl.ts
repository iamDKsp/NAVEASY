/**
 * Resolves TelTech Tower static runtime assets and sprite sheets relative to
 * `window.location.href` so they work identically in Vite dev (`http://`) and
 * packaged Electron ASAR builds (`file:///.../out/renderer/index.html`).
 */
export function resolveTowerAsset(filename: string): string {
  const clean = filename.replace(/^\/+/, '');
  if (typeof window === 'undefined') {
    return `./tower-assets/${clean}`;
  }
  return new URL(`./tower-assets/${clean}`, window.location.href).href;
}

export function resolveTowerSprite(filename: string): string {
  const clean = filename.replace(/^\/+/, '');
  if (typeof window === 'undefined') {
    return `./tower-sprites/${clean}`;
  }
  return new URL(`./tower-sprites/${clean}`, window.location.href).href;
}

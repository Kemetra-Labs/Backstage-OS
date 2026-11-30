// BACK-123 (VIE-05): reversible renderer switch for the Code Review Room. The 2D/list DOM renderer (reviewDomRenderer) stays the
// default; the WebGL2 scene is opt-in via ?scene=webgl2 or the room's view switch. Any other value, or none, means the default.
export type SceneMode = 'dom' | 'webgl2';

export const DEFAULT_SCENE_MODE: SceneMode = 'dom';

/** Reads the scene mode from a URL search string. Pure: callers pass `window.location.search`. */
export function sceneModeFrom(search: string): SceneMode {
  return new URLSearchParams(search).get('scene') === 'webgl2' ? 'webgl2' : DEFAULT_SCENE_MODE;
}

/** Returns an updated URL search string (with leading `?`, or empty string) preserving every other parameter. */
export function withSceneMode(search: string, mode: SceneMode): string {
  const q = new URLSearchParams(search);
  if (mode === 'webgl2') q.set('scene', 'webgl2');
  else q.delete('scene');
  const next = q.toString();
  return next ? `?${next}` : '';
}

/**
 * SIM-02: Opt-in Software Factory simulation walkthrough flag (`?sim=factory`).
 * Hard provenance firewall: when `live === true`, simulation mode is ALWAYS disabled regardless of URL.
 */
export function simModeFrom(search: string, live = false): boolean {
  if (live) return false;
  return new URLSearchParams(search).get('sim') === 'factory';
}

/** Toggles `?sim=factory` while preserving all other query parameters (`scene`, `persona`, `lang`, etc.). */
export function withSimMode(search: string, active: boolean): string {
  const q = new URLSearchParams(search);
  if (active) q.set('sim', 'factory');
  else q.delete('sim');
  const next = q.toString();
  return next ? `?${next}` : '';
}

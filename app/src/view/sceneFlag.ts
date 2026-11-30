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

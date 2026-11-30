import { describe, expect, it } from 'vitest';
import { DEFAULT_SCENE_MODE, sceneModeFrom, simModeFrom, withSceneMode, withSimMode } from './sceneFlag';

describe('sceneFlag (BACK-123 reversible scene switch)', () => {
  it('defaults to dom for empty, absent, or unknown values', () => {
    expect(DEFAULT_SCENE_MODE).toBe('dom');
    expect(sceneModeFrom('')).toBe('dom');
    expect(sceneModeFrom('?persona=owner&lang=en')).toBe('dom');
    expect(sceneModeFrom('?scene=dom')).toBe('dom');
    expect(sceneModeFrom('?scene=3d')).toBe('dom');
    expect(sceneModeFrom('?scene=WEBGL2')).toBe('dom');
  });

  it('enables webgl2 only for exact ?scene=webgl2', () => {
    expect(sceneModeFrom('?scene=webgl2')).toBe('webgl2');
    expect(sceneModeFrom('?persona=technical&lang=ar&scene=webgl2')).toBe('webgl2');
  });

  it('withSceneMode toggles scene while preserving all other query parameters', () => {
    expect(withSceneMode('?persona=owner&lang=ar&github=stale', 'webgl2')).toBe('?persona=owner&lang=ar&github=stale&scene=webgl2');
    expect(withSceneMode('?persona=owner&scene=webgl2&lang=en', 'dom')).toBe('?persona=owner&lang=en');
    expect(withSceneMode('?scene=webgl2', 'dom')).toBe('');
    expect(withSceneMode('', 'webgl2')).toBe('?scene=webgl2');
  });

  it('SIM-02 simModeFrom enables only on ?sim=factory and forces false in live mode', () => {
    expect(simModeFrom('')).toBe(false);
    expect(simModeFrom('?sim=other')).toBe(false);
    expect(simModeFrom('?sim=factory')).toBe(true);
    expect(simModeFrom('?sim=factory&scene=webgl2', false)).toBe(true);
    expect(simModeFrom('?sim=factory&scene=webgl2', true)).toBe(false);
    expect(withSimMode('?scene=webgl2', true)).toBe('?scene=webgl2&sim=factory');
    expect(withSimMode('?sim=factory&scene=webgl2', false)).toBe('?scene=webgl2');
    expect(withSimMode('?sim=factory', false)).toBe('');
  });
});

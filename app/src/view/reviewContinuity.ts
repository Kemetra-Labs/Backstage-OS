// BACK-124 (VIE-06): pure visual continuity helpers for the Code Review Room.
// Session/revocation gating ensures a locked, ended or signed-out session collapses the room view to null (and thus
// reviewScene(null, persona) -> availability: 'unavailable') immediately, unmounting any WebGL2 canvas and disposing GPU memory.
// Keyboard stepping handles RTL-aware roving focus across PR chips without touching DOM or React.
import type { ReviewRoomView } from './githubReadView';

export interface SessionGate {
  readonly locked: boolean;
  readonly status: string;
}

/** True when a live session has been locked, ended or signed out. False in fixture mode (session === null). */
export function isSessionRevoked(session: SessionGate | null): boolean {
  if (session === null) return false;
  return session.locked || session.status === 'signedOut' || session.status === 'ended';
}

/** Gates the Code Review Room view on live mode and active session state. */
export function sceneViewFor(
  live: boolean,
  session: SessionGate | null,
  view: ReviewRoomView | null,
): ReviewRoomView | null {
  if (live || isSessionRevoked(session)) return null;
  return view;
}

/**
 * Computes the next chip index for horizontal arrow/Home/End keyboard navigation, mirroring ArrowLeft/ArrowRight in RTL.
 * Returns null when the key does not navigate or the list is empty.
 */
export function nextSelectionIndex(current: number, key: string, count: number, rtl: boolean): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null;

  const forward = rtl ? key === 'ArrowLeft' : key === 'ArrowRight';
  if (current < 0 || current >= count) return forward ? 0 : count - 1;
  return forward ? (current + 1) % count : (current - 1 + count) % count;
}

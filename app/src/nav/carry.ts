// BACK-124 (LI-B05): how the host gives every link the current view context (nav/context.ts hrefCarrying). Render-time links read
// `carry` from the app context (App.tsx builds it from useHash, so a link is rebuilt whenever the hash changes); code that
// navigates from an event handler or outside React calls carryNow, which reads the hash as it is at that moment.
import { useSyncExternalStore } from 'react';
import { carriedContextFor } from '../view/contextPolicy';
import { carryContext } from './context';
import { parseHash, type Route } from './routes';

const subscribe = (notify: () => void): (() => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

/** The location hash, read again on every hashchange (a link, Back and Forward, and the host's own replaceState all fire one). */
export const useHash = (): string => useSyncExternalStore(subscribe, () => window.location.hash, () => '');

/** The href for the next screen, carrying the view context of the hash as it is now. Without a context it is exactly hrefFor(next). */
export const carryNow = (next: Route): string => {
  const hash = window.location.hash;
  return carryContext(carriedContextFor(hash, parseHash(hash)), next);
};

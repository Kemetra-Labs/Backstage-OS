// The host's one way to go somewhere for a lens: a hash change, which the host router (nav/useRoute) already listens to.
// BACK-124 (LI-B05): both carry the view context of the current hash to the next route (nav/carry.ts).
import { carryNow } from '../nav/carry';
import type { Route } from '../nav/routes';

export const navigate = (r: Route): void => { window.location.hash = carryNow(r); };

/** Replaces the current history entry. replaceState raises no hashchange, so the host router is told explicitly. */
export const replace = (r: Route): void => {
  window.history.replaceState(null, '', `${window.location.search}${carryNow(r)}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};

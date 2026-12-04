// BACK-49: which kind of screen a route is, in live mode (VITE_KAWALYS_LIVE=1), so no fixture-driven value can read as real.
//   banner: all fixture. One note under the session bar says so, and its panels do not repeat it.
//   mixed:  fixture panels beside real ones. Every panel says which it is: a demo marker (the default) or, for a real panel,
//           the "read from the server" mark that panel passes itself (Panel's `live` prop).
//   live:   the screen reads the server (or shows nothing but a state in words): no demo marker at all.
// Deny by default: a route that is not listed as live or mixed is a banner screen, so a screen added later is marked until someone
// proves it reads the server. Pure. The default (fixture) build calls it too, but every marker it selects draws nothing unless LIVE.
import type { Route } from '../nav/routes';

export type DemoScope = 'banner' | 'mixed' | 'live';

const LIVE_SCREENS: ReadonlySet<Route['name']> = new Set(['access', 'shadow', 'review', 'city', 'anatomy', 'notFound']);

/**
 * `roomId` is the id of the one case that has the full Investigation Room (its live server-records panel sits beside the fixture
 * room). The room's replay view and the summary rooms of the other cases are fixture only, so they are banner screens.
 */
export function demoScopeFor(route: Route, roomId: string): DemoScope {
  if (LIVE_SCREENS.has(route.name)) return 'live';
  if (route.name === 'portfolio') return 'mixed';
  if (route.name === 'investigation' && route.view === undefined && route.id === roomId) return 'mixed';
  return 'banner';
}

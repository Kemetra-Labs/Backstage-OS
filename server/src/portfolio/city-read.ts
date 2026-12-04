// BACK-230 item 2a: what GET /portfolio/city says. One answer per reader, built from the reader's own scoped identity view
// (PortfolioRepository.identity) and the pure city profile (LI-A03). It adds no scoping and no rule of its own.
//
// - ok: the whole city of what this reader may see. `limit` is the portfolio's project limit, so the screen can say what "all" means.
// - capped: more visible projects exist than the view holds. A city of only some of them would read as the whole city, so no city is
//   sent at all, only the limit (the same number the portfolio list already shows).
// - unavailable: the identity records do not hold together with what the reader can see (another workspace's map, a clash). Nothing
//   is shown rather than a partial or guessed city, and one answer covers every reason, so it cannot tell them apart.
// Hidden equals missing: nothing here counts, names or orders anything outside the reader's scope.
import { cityProfile, type CityProfile } from './city-profile';
import type { VisibleMap } from './product-map';

export type CityRead =
  | (Extract<CityProfile, { state: 'ok' }> & { readonly limit: number })
  | { readonly state: 'capped'; readonly limit: number }
  | { readonly state: 'unavailable' };

export function cityRead(view: VisibleMap, capped: boolean, limit: number): CityRead {
  const profile = cityProfile(view);
  if (profile.state !== 'ok') return { state: 'unavailable' };
  if (capped) return { state: 'capped', limit };
  return { ...profile, limit };
}

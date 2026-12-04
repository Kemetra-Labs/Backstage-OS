// BACK-124 (LI-B05): which parts of the requested view context this viewer can be shown, and which the host must say it did not
// show. The check is made against the persona-projected world, so a record the viewer may not see and one that does not exist
// give the same answer ('unavailable'); the notice never tells a viewer that a hidden record exists.
import type { World } from '../contract/world';
import { readContext, resolveContext, type ContextFallback, type ContextKey, type ContextPolicy, type ContextRead, type ViewContext } from '../nav/context';
import type { Route } from '../nav/routes';
import { componentById, evidenceById, investigationById, projectById } from './world';

/**
 * What may be applied: ids the viewer's world holds. No screen applies a point in history or a filter yet, and a check that is
 * not given permits nothing (nav/context.ts ContextPolicy), so `at` and `filter` are always reported rather than dropped.
 */
export function policyFor(world: World): ContextPolicy {
  return {
    product: (id) => projectById(world, id) !== undefined,
    component: (product, id) => {
      const p = projectById(world, product);
      return p !== undefined && componentById(p, id) !== undefined;
    },
    case: (id) => investigationById(world, id) !== undefined,
    evidence: (id) => evidenceById(world, id) !== undefined,
  };
}

/** The context fields a route's own path names, with the value it names. The path wins over the same field in the search part. */
function pathNames(route: Route): Partial<Record<ContextKey, string>> {
  switch (route.name) {
    case 'project': return { product: route.projectId, ...(route.componentId ? { component: route.componentId } : {}) };
    case 'investigation': return { case: route.id };
    case 'evidence': return { evidence: route.id, ...(route.from ? { case: route.from } : {}) };
    default: return {};
  }
}

/**
 * The well-formed parts of a read, minus the parts the route's own path contradicts (the path wins). The removed parts come back as
 * `invalid` fallbacks. A product the path contradicts takes its component with it.
 */
function withoutContradictions(read: ContextRead, route: Route): { readonly kept: ViewContext; readonly contradicted: readonly ContextFallback[] } {
  const kept: { -readonly [K in ContextKey]?: ContextRead['context'][K] } = { ...read.context };
  const contradicted: ContextFallback[] = [];
  const named = pathNames(route);
  for (const [key, value] of Object.entries(named) as Array<[ContextKey, string]>) {
    const asked = kept[key];
    if (asked === undefined || asked === value) continue;
    delete kept[key];
    contradicted.push({ key, reason: 'invalid' });
    if (key === 'product' && kept.component !== undefined) {
      delete kept.component;
      contradicted.push({ key: 'component', reason: 'invalid' });
    }
  }
  return { kept, contradicted };
}

/**
 * The context in effect on a screen: the well-formed parts of the hash that the route does not contradict and the viewer may see.
 * Everything else is a fallback: malformed or repeated parts and parts the path contradicts are `invalid`, parts the viewer's world
 * does not hold are `unavailable`. A product the path contradicts takes its component with it.
 */
export function viewContextFor(hash: string, route: Route, world: World): ContextRead {
  const read = readContext(hash);
  const { kept, contradicted } = withoutContradictions(read, route);
  const resolved = resolveContext({ context: kept, fallbacks: read.fallbacks }, policyFor(world));
  return { context: resolved.context, fallbacks: [...resolved.fallbacks, ...contradicted] };
}

/**
 * The context a link on this screen carries to the next one (BACK-124, LI-B05 review). It is what the notice leaves standing: a part
 * the notice reports as ignored because the path contradicts it is not carried, so the next screen never applies what this one said
 * it did not show. `unavailable` parts still travel: the next screen judges them again, for its own viewer and its own world.
 */
export function carriedContextFor(hash: string, route: Route): ViewContext {
  return withoutContradictions(readContext(hash), route).kept;
}

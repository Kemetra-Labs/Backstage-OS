import { useApp } from '../app/AppContext';
import { LIVE } from '../live/reads';
import type { NavGroup, NavKey } from '../i18n/shell';
import { hrefFor, sectionOf, type Route } from '../nav/routes';

/**
 * The main navigation in headed groups, one per ratified experience each entry moves into (Master Pack R1 §1: Mission Map in the
 * Workspace's Anatomy, the Code Review Room in its Delivery, deployments in the Observatory's Operations, Access beside Sources).
 * Grouping only: every existing entry and route is kept (LI-B04, ported from the accessibility and navigation part of GitHub #284).
 */
const GROUPS: ReadonlyArray<{ group: NavGroup; items: ReadonlyArray<{ key: NavKey; route: Route }> }> = [
  { group: 'overview', items: [
    { key: 'home', route: { name: 'home' } },
    { key: 'portfolio', route: { name: 'portfolio' } },
  ] },
  { group: 'workspace', items: [
    { key: 'project', route: { name: 'project', projectId: 'RT' } },
    { key: 'map', route: { name: 'map' } },
    { key: 'review', route: { name: 'review' } },
  ] },
  { group: 'mission', items: [
    { key: 'investigation', route: { name: 'investigation', id: 'INV-DEMO-7' } },
    { key: 'decisions', route: { name: 'decisions' } },
    { key: 'agents', route: { name: 'agents' } },
  ] },
  { group: 'observatory', items: [
    { key: 'sources', route: { name: 'sources' } },
    { key: 'deployments', route: { name: 'deployments' } },
    { key: 'access', route: { name: 'access' } },
  ] },
];

/** Main navigation. On wide screens a fixed column; on narrow screens a panel opened from the top bar's menu. */
export function Sidebar({ open }: { readonly open: boolean }) {
  const { route, shell, world } = useApp();
  // The Code Review Room has its own entry, so it no longer marks Portfolio as the current page. sectionOf (app/src/nav, owned by
  // the view-context slice) still returns 'portfolio' for it; fold this case into sectionOf once that slice has landed.
  const section: NavKey | null = route.name === 'review' ? 'review' : sectionOf(route);
  // BACK-49: the project list is the fixture world, so a live build labels it (the label is also the list's accessible name).
  const projectsLabel = LIVE ? shell.live.demo.projects : shell.projectsLabel;
  const projectId = route.name === 'project' ? route.projectId : null;

  const link = (key: NavKey, r: Route) => (
    <li key={key}>
      <a href={hrefFor(r)} aria-current={section === key && !(key === 'project' && projectId && projectId !== 'RT') ? 'page' : undefined} data-nav={key}>
        {shell.nav[key]}
      </a>
    </li>
  );

  return (
    <nav id="sidenav" className={`side${open ? ' open' : ''}`} aria-label={shell.navLabel}>
      {GROUPS.map(({ group, items }) => (
        <div key={group} className="side-section">
          {/* A visible heading that also names its list, so a screen reader announces the group with each list. */}
          <p className="side-group" id={`nav-group-${group}`}>{shell.navGroups[group]}</p>
          <ul className="side-list" aria-labelledby={`nav-group-${group}`} data-nav-group={group}>{items.map((m) => link(m.key, m.route))}</ul>
        </div>
      ))}
      <div className="side-section side-projects">
        <p className="side-group" aria-hidden="true">{projectsLabel}</p>
        <ul className="side-list" aria-label={projectsLabel}>
          {world.projects.map((p) => (
            <li key={p.id}>
              <a href={hrefFor({ name: 'project', projectId: p.id })} aria-current={projectId === p.id ? 'page' : undefined} data-nav-project={p.id}>
                <bdi dir="ltr">{p.name}</bdi>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

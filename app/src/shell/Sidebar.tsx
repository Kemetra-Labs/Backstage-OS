import { useApp } from '../app/AppContext';
import { LIVE } from '../live/reads';
import type { NavGroup, NavKey } from '../i18n/shell';
import { hrefFor, sectionOf, type Route } from '../nav/routes';

/** The main navigation in headed groups, in the order a person works: see, engineer, decide, then check the sources. */
const GROUPS: ReadonlyArray<{ group: NavGroup; items: ReadonlyArray<{ key: NavKey; route: Route }> }> = [
  { group: 'overview', items: [
    { key: 'home', route: { name: 'home' } },
    { key: 'portfolio', route: { name: 'portfolio' } },
    { key: 'map', route: { name: 'map' } },
  ] },
  { group: 'engineering', items: [
    { key: 'project', route: { name: 'project', projectId: 'RT' } },
    { key: 'investigation', route: { name: 'investigation', id: 'INV-DEMO-7' } },
    { key: 'review', route: { name: 'review' } },
    { key: 'deployments', route: { name: 'deployments' } },
  ] },
  { group: 'decide', items: [
    { key: 'decisions', route: { name: 'decisions' } },
    { key: 'agents', route: { name: 'agents' } },
  ] },
  { group: 'sources', items: [
    { key: 'sources', route: { name: 'sources' } },
    { key: 'access', route: { name: 'access' } },
  ] },
];

/** Main navigation. On wide screens a fixed column; on narrow screens a panel opened from the top bar's menu. */
export function Sidebar({ open }: { readonly open: boolean }) {
  const { route, shell, world } = useApp();
  const section = sectionOf(route);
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
          <p className="side-group" id={`nav-group-${group}`}>{shell.navGroups[group]}</p>
          <ul className="side-list" aria-labelledby={`nav-group-${group}`}>{items.map((m) => link(m.key, m.route))}</ul>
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

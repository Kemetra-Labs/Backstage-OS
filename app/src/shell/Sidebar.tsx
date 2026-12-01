import { useApp } from '../app/AppContext';
import { LIVE } from '../live/reads';
import type { NavKey } from '../i18n/shell';
import { hrefFor, sectionOf, type Route } from '../nav/routes';

const MAIN: ReadonlyArray<{ key: NavKey; route: Route }> = [
  { key: 'home', route: { name: 'home' } },
  { key: 'portfolio', route: { name: 'portfolio' } },
  { key: 'map', route: { name: 'map' } },
  { key: 'project', route: { name: 'project', projectId: 'RT' } },
  { key: 'investigation', route: { name: 'investigation', id: 'INV-DEMO-7' } },
  { key: 'decisions', route: { name: 'decisions' } },
  { key: 'access', route: { name: 'access' } },
  { key: 'deployments', route: { name: 'deployments' } },
];
const DEMO: ReadonlyArray<{ key: NavKey; route: Route }> = [
  { key: 'agents', route: { name: 'agents' } },
  { key: 'sources', route: { name: 'sources' } },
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
      <ul className="side-list">{MAIN.map((m) => link(m.key, m.route))}</ul>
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
      <ul className="side-list side-demo">{DEMO.map((m) => link(m.key, m.route))}</ul>
    </nav>
  );
}

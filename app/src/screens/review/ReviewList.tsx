import { useApp } from '../../app/AppContext';
import { Panel } from '../../components/Panel';
import { StateBlock } from '../../components/StateBlock';
import { Text } from '../../components/Text';
import type { CountView } from '../../contract/rules';
import { hostCopy } from '../../i18n/host';
import { hrefFor } from '../../nav/routes';
import { prsOf, sourcesOf, type PrEntity, type Scene, type SourceEntity } from '../../view/scene';

interface Props {
  readonly scene: Scene;
  readonly selected: PrEntity | undefined;
}

/**
 * The room's list (BACK-121): each repository with its read state and whether its pull request list is whole, a lower bound or not
 * read, then one row per pull request: draft or not, and time without an update. Read states only, never a health word.
 */
export function ReviewList({ scene, selected }: Props) {
  const { lang } = useApp();
  const pc = hostCopy('PORTFOLIO_COPY', lang);
  const g = pc.github;
  const r = pc.review;

  const complete = (c: CountView) =>
    c.kind === 'notRead' ? r.complete.notRead : c.kind === 'atLeast' ? r.complete.atLeast(c.value) : r.complete.exact(c.value);

  const source = (row: SourceEntity) => {
    const prs = prsOf(scene, row.id);
    return (
      <section key={row.id} className="rv-source" aria-labelledby={`rv-src-${row.sourceId}`} data-testid="review-source" data-source={row.sourceId} data-read={row.status}>
        <h3 id={`rv-src-${row.sourceId}`}><bdi dir="ltr">{row.externalRef}</bdi></h3>
        <p className="rv-src-state">
          <span className="pf-gh-status" data-read={row.status}>{g.status[row.status]}</span>
          {row.failure && <span className="pf-gh-failure"> · <Text s={g.failure[row.failure]} /></span>}
          {row.ageMinutes !== null && <span className="pf-gh-age"> · <Text s={g.age(row.ageMinutes)} /></span>}
        </p>
        <p className="rv-complete" data-complete={row.pullRequests.kind}><Text s={complete(row.pullRequests)} /></p>
        {prs.length === 0 && row.pullRequests.kind !== 'notRead' && <p className="rv-none">{r.noPullRequests}</p>}
        {prs.length > 0 && (
          <ul className="rows rv-prs">
            {prs.map((p) => (
              <li key={p.id} data-testid="review-pr" data-draft={p.draft} data-idle={p.idleMinutes ?? 'unknown'}>
                <a href={hrefFor({ name: 'review', sourceId: p.sourceId, number: p.number })} aria-current={selected?.id === p.id ? 'true' : undefined}>
                  <bdi dir="ltr" className="rv-no">#{p.number}</bdi> <bdi>{p.title}</bdi>
                </a>
                <span className="rv-pr-meta">
                  {p.open !== true && <><span data-state={p.open === null ? 'unknown' : 'closed'}>{r.state[p.open === null ? 'unknown' : 'closed']}</span> · </>}
                  <span data-draft={p.draft}>{r.draft[p.draft]}</span> · <Text s={r.idle(p.idleMinutes)} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <Panel id="rv-list" title={r.listTitle} tone="raised" testId="review-list">
      {scene.panel === 'unreadable' && <StateBlock kind="error" title={g.unreadable.title} body={g.unreadable.body} />}
      {scene.panel === 'empty' && <StateBlock kind="empty" title={g.empty.title} body={g.empty.body} />}
      {scene.panel === 'ok' && scene.incomplete && <p className="pf-gh-incomplete" role="status">{g.incomplete}</p>}
      {scene.project && <p className="rv-project"><bdi dir="ltr">{scene.project.name}</bdi></p>}
      {sourcesOf(scene).map(source)}
    </Panel>
  );
}

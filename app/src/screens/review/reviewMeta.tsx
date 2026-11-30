// BACK-124 (VIE-06): shared metadata line components for the Code Review Room 2D list and 3D WebGL2 scene.
// Using one shared rendering path guarantees 3D and 2D always surface identical read states, failure reasons and completeness.
import { Text } from '../../components/Text';
import type { CountView } from '../../contract/rules';
import type { PortfolioCopy, ReviewCopy } from '../../i18n/screens/portfolio';
import type { PrEntity, SourceEntity } from '../../view/scene';

export function SourceStatusLine({ row, github }: { readonly row: SourceEntity; readonly github: PortfolioCopy['github'] }) {
  return (
    <>
      <span className="pf-gh-status" data-read={row.status}>{github.status[row.status]}</span>
      {row.failure && <span className="pf-gh-failure"> · <Text s={github.failure[row.failure]} /></span>}
      {row.ageMinutes !== null && <span className="pf-gh-age"> · <Text s={github.age(row.ageMinutes)} /></span>}
    </>
  );
}

export function SourceCompleteLine({ count, review }: { readonly count: CountView; readonly review: ReviewCopy }) {
  const label =
    count.kind === 'notRead' ? review.complete.notRead
      : count.kind === 'atLeast' ? review.complete.atLeast(count.value)
      : review.complete.exact(count.value);
  return <p className="rv-complete" data-complete={count.kind}><Text s={label} /></p>;
}

export function PrMetaLine({ pr, review }: { readonly pr: PrEntity; readonly review: ReviewCopy }) {
  return (
    <span className="rv-pr-meta">
      {pr.open !== true && <><span data-state={pr.open === null ? 'unknown' : 'closed'}>{review.state[pr.open === null ? 'unknown' : 'closed']}</span> · </>}
      <span data-draft={pr.draft}>{review.draft[pr.draft]}</span> · <Text s={review.idle(pr.idleMinutes)} />
    </span>
  );
}

import { useApp } from '../../app/AppContext';
import { HealthTriad } from '../../components/HealthTriad';
import { Panel } from '../../components/Panel';
import { StateBlock } from '../../components/StateBlock';
import { Text } from '../../components/Text';
import { TruthChip } from '../../components/TruthChip';
import { hostCopy } from '../../i18n/host';
import type { PrEntity } from '../../view/scene';
import type { ChecksView, ReviewsView } from '../../view/githubReadView';

interface Props {
  readonly pr: PrEntity | undefined;
  /** True when the address named a pull request; false when nothing is selected yet. */
  readonly asked: boolean;
}

const UNOBSERVED = ['diff', 'commits', 'author'] as const;

/**
 * The room's inspector (BACK-121): the selected pull request's read facts, its review verdict inside the one BACK-181 evidence
 * presentation (HealthTriad; always unknown: counts are read facts, not a health verdict), the head commit's check runs and the
 * reviews (BACK-143, counts as the read gave them, "not read" when there is none), and the fields the evidence does not hold.
 */
export function ReviewInspector({ pr, asked }: Props) {
  const { lang, persona, copy } = useApp();
  const pc = hostCopy('PORTFOLIO_COPY', lang);
  const r = pc.review;
  const notRead = pc.fields.notRead;
  const d = r.detail;
  const why = (reason: keyof typeof d.notRead | null) => (reason === null ? notRead : d.notRead[reason]);

  const checks = (c: ChecksView) => {
    if (!c.read) return <dd data-checks="not_read">{why(c.reason)}</dd>;
    return (
      <dd data-checks="read" data-complete={c.complete}>
        <Text s={c.returned === 0 ? d.checks.none : d.checks.summary(c.passed, c.failed, c.pending, c.skipped, c.cancelled, c.other)} />
        {!c.complete && <><br /><Text s={d.checks.lowerBound(c.returned, c.total)} /></>}
        {c.commit && <><br /><Text s={d.commit(c.commit)} /></>}
        <br /><span className="note">{d.checks.scope}</span>
      </dd>
    );
  };
  const reviews = (v: ReviewsView) => {
    if (!v.read) return <dd data-reviews="not_read">{why(v.reason)}</dd>;
    const none = v.approved + v.changesRequested + v.dismissed + v.commented === 0;
    return (
      <dd data-reviews="read" data-complete={v.complete}>
        <Text s={none ? d.reviews.none : d.reviews.summary(v.approved, v.changesRequested, v.dismissed, v.commented)} />
        {v.approved + v.changesRequested > 0 && <><br /><Text s={d.reviews.outdated(v.outdated)} /></>}
        {!v.complete && <><br /><Text s={d.reviews.lowerBound(v.returned)} /></>}
        <br /><span className="note">{d.reviews.scope}</span>
      </dd>
    );
  };

  return (
    <Panel id="rv-inspector" title={r.inspectorTitle} testId="review-inspector">
      {!pr && !asked && <StateBlock kind="empty" title={r.pick.title} body={r.pick.body} />}
      {!pr && asked && <StateBlock kind="unknown" title={r.notInRead.title} body={r.notInRead.body} />}
      {pr && (
        <div className="rv-pr">
          <h3><bdi dir="ltr">#{pr.number}</bdi> <bdi>{pr.title}</bdi></h3>
          <dl className="kv">
            <dt>{r.fields.state}</dt>
            <dd>{r.state[pr.open === null ? 'unknown' : pr.open ? 'open' : 'closed']}</dd>
            <dt>{r.fields.draft}</dt>
            <dd data-draft={pr.draft}>{r.draft[pr.draft]}</dd>
            <dt>{r.fields.idle}</dt>
            <dd><Text s={r.idle(pr.idleMinutes)} /></dd>
            <dt>{r.fields.record}</dt>
            <dd data-record={pr.record}><TruthChip label={pr.record} style={persona === 'nontechnical' ? 'plain' : 'standard'} copy={copy} /></dd>
            <dt>{r.fields.link}</dt>
            <dd>{pr.link ? <a href={pr.link} rel="noreferrer noopener" target="_blank"><Text s={r.viewOnGitHub} /></a> : r.noLink}</dd>
          </dl>
          <h4>{r.verdictTitle}</h4>
          <HealthTriad triad={pr.triad} compact />
          <p className="note">{r.verdictNote}</p>
          <h4>{r.unobservedTitle}</h4>
          <dl className="kv rv-unobserved">
            <div data-detail="reviews"><dt>{r.unobserved.review}</dt>{reviews(pr.reviews)}</div>
            <div data-detail="checks"><dt>{r.unobserved.checks}</dt>{checks(pr.checks)}</div>
            {UNOBSERVED.map((k) => (
              <div key={k} data-unobserved={k}>
                <dt>{r.unobserved[k]}</dt>
                <dd>{notRead}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Panel>
  );
}

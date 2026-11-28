import { useApp } from '../../app/AppContext';
import { HealthTriad } from '../../components/HealthTriad';
import { Panel } from '../../components/Panel';
import { StateBlock } from '../../components/StateBlock';
import { Text } from '../../components/Text';
import { TruthChip } from '../../components/TruthChip';
import { hostCopy } from '../../i18n/host';
import type { ReviewPr } from '../../view/githubReadView';

interface Props {
  readonly pr: ReviewPr | undefined;
  /** True when the address named a pull request; false when nothing is selected yet. */
  readonly asked: boolean;
}

const UNOBSERVED = ['review', 'checks', 'diff', 'commits', 'author'] as const;

/**
 * The room's inspector (BACK-121): the selected pull request's read facts, its review verdict inside the one BACK-181 evidence
 * presentation (HealthTriad; unknown, since no review or check was read), and the fields the evidence does not hold, each "not read".
 */
export function ReviewInspector({ pr, asked }: Props) {
  const { lang, persona, copy } = useApp();
  const pc = hostCopy('PORTFOLIO_COPY', lang);
  const r = pc.review;
  const notRead = pc.fields.notRead;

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

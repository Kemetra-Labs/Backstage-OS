import { useApp } from '../../app/AppContext';
import { Panel } from '../../components/Panel';
import { Text } from '../../components/Text';
import { TruthChip } from '../../components/TruthChip';
import { effectiveFreshness } from '../../contract/rules';
import type { EvidenceReference } from '../../contract/types';
import { CORRELATION_CASES } from '../../fixture/correlation';
import { formatAge } from '../../i18n/format';
import { hostCopy } from '../../i18n/host';
import { correlationView, type LinkView } from '../../view/correlation';

const VIEWS = CORRELATION_CASES.map(correlationView);

/**
 * BACK-182 (DIFF-02): one fixture scenario, a deploy, then an error spike, then a ticket, linked across GitHub, Sentry and Jira, in
 * three cases. Each step and link carries the evidence presentation the room already uses (truth label shape and words, source,
 * freshness, connectivity). The state of every link comes from view/correlation.ts; this panel only renders it. It has no health
 * verdict and no control: a link is not a health reading, and the three cases are shown side by side rather than switched.
 */
export function CorrelationPanel() {
  const { persona, lang, copy } = useApp();
  const k = hostCopy('INVESTIGATION', lang).correlation;
  const style = persona === 'nontechnical' ? 'plain' : 'standard';

  const stepStatus = (e: EvidenceReference): string => {
    if (!e.observation) return copy.notRead[e.notReadReason ?? 'unavailable'];
    const src = e.observation.source;
    const f = effectiveFreshness(e);
    return [
      `{${copy.provider[src.provider]}}`,
      ...(src.connectivity === 'reachable' ? [] : [copy.connectivity[src.connectivity]]),
      f === 'current' ? copy.freshness[f] : `${copy.freshness[f]} · ${formatAge(src.ageMinutes, lang)}`,
    ].join(' · ');
  };

  const linkBasis = (l: LinkView): string => {
    if (l.state === 'unknown') return k.notClaimed;
    if (!l.evidence.rule?.trim()) return k.noRule[l.key];
    if (l.state === 'hypothesis') return k.notCurrent;
    return `${k.ruleLabel}: ${k.rules[l.key]}`;
  };

  return (
    <Panel
      id="correlation-title"
      title={k.title}
      testId="correlation"
      aside={<span className="note" data-testid="correlation-fixture">{k.fixture}</span>}
    >
      <p className="note">{k.lede}</p>
      <div className="corr-cases">
        {VIEWS.map((v) => (
          <section key={v.key} className="corr-case" data-case={v.key} aria-labelledby={`corr-${v.key}`}>
            <h3 id={`corr-${v.key}`}><Text s={k.cases[v.key]} /></h3>
            <ol className="corr-chain">
              {v.steps.map((s) => {
                // The link that leaves this step, looked up by its endpoint rather than by position.
                const l = v.links.find((x) => x.from === s.key);
                return (
                  <li key={s.key} className="corr-item">
                    <div className="corr-step" data-step={s.key} data-label={s.label}>
                      <TruthChip label={s.label} style={style} copy={copy} />
                      <span className="corr-step-name"><Text s={k.steps[s.key]} /></span>
                      <span className="corr-status note"><Text s={stepStatus(s.evidence)} /></span>
                    </div>
                    {l && (
                      <div className={`corr-link corr-link-${l.state}`} data-link={l.key} data-link-state={l.state}>
                        <TruthChip label={l.state} style={style} copy={copy} />
                        <strong className="corr-link-state">{k.linkState[l.state]}</strong>
                        <span className="corr-basis note"><Text s={linkBasis(l)} /></span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            <p className="corr-chain-state" data-chain-state={v.chain}>
              <strong>{k.chainLabel}:</strong> <TruthChip label={v.chain} style={style} copy={copy} /> {k.chain[v.chain]}
            </p>
          </section>
        ))}
      </div>
    </Panel>
  );
}

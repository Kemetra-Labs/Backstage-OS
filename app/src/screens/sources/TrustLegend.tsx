import { Fragment } from 'react';
import { Panel } from '../../components/Panel';
import type { SourcesCopy } from '../../i18n/screens/sources';
import type { Copy } from '../../i18n/strings';
import { SOURCE_TRUST_STATES } from '../../view/sourceView';
import { TRUST_CLASS } from './trustClass';

interface Props {
  readonly copy: SourcesCopy;
  readonly shared: Copy;
}

/** LI-A04: the eight trust states, each with its meaning, so none of them is read as another. */
export function TrustLegend({ copy, shared }: Props) {
  return (
    <Panel id="sources-trust" title={copy.trustLegend.title} testId="trust-legend">
      <p>{copy.trustLegend.intro}</p>
      <dl className="kv">
        {SOURCE_TRUST_STATES.map((s) => (
          <Fragment key={s}>
            <dt data-trust={s}><span className={TRUST_CLASS[s]}>{shared.trust[s]}</span></dt>
            <dd data-trust-meaning={s}>{copy.trustLegend.meaning[s]}</dd>
          </Fragment>
        ))}
      </dl>
    </Panel>
  );
}

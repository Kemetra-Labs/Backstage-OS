import { useApp } from '../app/AppContext';
import { formatAge } from '../i18n/format';
import type { Triad } from '../view/world';
import { TruthChip } from './TruthChip';

interface Props {
  readonly triad: Triad;
  /** `panel` (default): labelled marks. `node`: one tight block for map nodes and list rows. */
  readonly variant?: 'panel' | 'node';
  /** Panel only: smaller marks. */
  readonly compact?: boolean;
  /** Node only: an extra class on the health mark, for hosts that style it in place (map and path nodes). */
  readonly healthClass?: string;
}

/**
 * The one evidence presentation for a health verdict (BACK-181, Blueprint v4 §1). Every verdict is shown with its evidence:
 * where it was read from, how fresh that read is, the source's connectivity, and the confidence (truth label) behind it.
 * Health is already resolved by the contract (triadOf), so unknown can never render as healthy, and "not read" is said in words.
 * Contract for tests and later screens: the root carries `data-verdict`, each dimension `data-dim`, the health mark `data-health`.
 */
export function HealthTriad({ triad, variant = 'panel', compact = false, healthClass }: Props) {
  const { copy, shell, lang, persona } = useApp();
  const age = triad.freshness === 'stale' && triad.ageMinutes !== null ? ` · ${formatAge(triad.ageMinutes, lang)}` : '';
  const freshness = `${copy.freshness[triad.freshness]}${age}`;
  const source = triad.sources.length > 0
    ? <bdi dir="ltr">{triad.sources.map((p) => copy.provider[p]).join(', ')}</bdi>
    : shell.triad.notRead;
  const basis = <TruthChip label={triad.basis} style={persona === 'nontechnical' ? 'plain' : 'standard'} copy={copy} />;
  const health = copy.health[triad.health];

  if (variant === 'node') {
    const healthCls = healthClass ? `verdict-health ${healthClass}` : 'verdict-health';
    // The node form has no visible labels; screen readers get the panel form's labels (outside each data-dim value).
    const sr = (label: string) => <span className="verdict-sr">{label}: </span>;
    return (
      <span className="verdict-node" data-verdict="">
        <span className={healthCls} data-dim="health" data-health={triad.health}>{health}</span>
        <span className="verdict-evidence">
          <span className={`fresh-${triad.freshness}`} data-dim="freshness">{freshness}</span>
          {triad.connectivity !== 'reachable' && (
            <> · <span className={`conn-${triad.connectivity}`} data-dim="connectivity">{copy.connectivity[triad.connectivity]}</span></>
          )}
          {' · '}{sr(shell.triad.source)}<span data-dim="source">{source}</span>
          {' · '}{sr(shell.triad.basis)}<span data-dim="basis">{basis}</span>
        </span>
      </span>
    );
  }

  return (
    <dl className={`triad${compact ? ' triad-compact' : ''}`} data-verdict="">
      <div className={`triad-item conn-${triad.connectivity}`} data-dim="connectivity">
        <dt>{shell.triad.connectivity}</dt>
        <dd>{copy.connectivity[triad.connectivity]}</dd>
      </div>
      <div className={`triad-item fresh-${triad.freshness}`} data-dim="freshness">
        <dt>{shell.triad.freshness}</dt>
        <dd>{freshness}</dd>
      </div>
      <div className={`triad-item health-${triad.health}`} data-dim="health">
        <dt>{shell.triad.health}</dt>
        <dd data-health={triad.health}>{health}</dd>
      </div>
      <div className={`triad-item${triad.sources.length === 0 ? ' src-none' : ''}`} data-dim="source">
        <dt>{shell.triad.source}</dt>
        <dd>{source}</dd>
      </div>
      <div className="triad-item" data-dim="basis">
        <dt>{shell.triad.basis}</dt>
        <dd>{basis}</dd>
      </div>
    </dl>
  );
}

// SIM-02: Shared Delivery Bay item/agent/dependency inspector used by both 2D and 3D renderers.
import { useApp } from '../../app/AppContext';
import { HealthTriad } from '../../components/HealthTriad';
import { Panel } from '../../components/Panel';
import { StateBlock } from '../../components/StateBlock';
import { hostCopy } from '../../i18n/host';
import type { FactoryScene } from '../../sim/factoryScene';
import type { Triad } from '../../view/world';

interface Props {
  readonly scene: FactoryScene;
  readonly selectedItemId: string | null;
}

function simTriadFor(scene: FactoryScene, health: 'healthy' | 'degraded' | 'down' | 'unknown'): Triad {
  const conn = scene.sourceState === 'down' ? 'unavailable' : 'reachable';
  const fresh = scene.sourceState === 'current' ? 'current' : scene.sourceState === 'stale' ? 'stale' : 'unknown';
  return {
    connectivity: conn,
    freshness: fresh,
    ageMinutes: fresh === 'stale' ? 24 : null,
    sources: ['github'],
    health,
    basis: health === 'unknown' ? 'unknown' : 'observed',
  };
}

export function SimInspectorPanel({ scene, selectedItemId }: Props) {
  const { lang } = useApp();
  const pc = hostCopy('PORTFOLIO_COPY', lang);
  const r = pc.review;
  const sim = r.sim;
  const item = scene.items.find((i) => i.id === selectedItemId) ?? scene.items[0];

  return (
    <Panel id="rv-sim-inspector" title={r.inspectorTitle} testId="sim-inspector">
      {!item ? (
        <StateBlock kind="empty" title={r.pick.title} body={r.pick.body} />
      ) : (
        <div className="rv-pr">
          <h3><bdi dir="ltr">#{item.number}</bdi> <bdi>{item.title}</bdi></h3>
          <dl className="kv">
            <dt>{r.fields.draft}</dt>
            <dd data-draft={item.draft}>{r.draft[item.draft]}</dd>
            <dt>{sim.taskStateLabel}</dt>
            <dd data-task-state={item.taskState}>{sim.taskStates[item.taskState]}</dd>
            <dt>{r.unobserved.checks}</dt>
            <dd data-checks={item.checks}>{sim.checks[item.checks]}</dd>
            <dt>{r.unobserved.review}</dt>
            <dd data-review={item.review}>{sim.reviewState[item.review]}</dd>
            <dt>{sim.verificationLabel}</dt>
            <dd data-verification={item.verification}>{sim.verification[item.verification]}</dd>
          </dl>

          <h4>{r.verdictTitle}</h4>
          <HealthTriad triad={simTriadFor(scene, item.health)} compact />

          {item.station === 'gate' && (
            <p className="note rv-sim-gate-note" data-testid="sim-gate-note">{sim.gateNote}</p>
          )}

          {scene.dependencies.length > 0 && (
            <>
              <h4>{sim.depsTitle}</h4>
              <ul className="plain-list rv-sim-deps">
                {scene.dependencies.map((d) => (
                  <li key={`${d.itemId}-${d.blockerKey}`} data-outcome={d.outcome}>
                    <bdi dir="ltr">{d.blockerKey}</bdi> · <span>{sim.depOutcomes[d.outcome]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {scene.agents.length > 0 && (
            <>
              <h4>{sim.agentsTitle}</h4>
              <ul className="plain-list rv-sim-agents">
                {scene.agents.map((a) => (
                  <li key={a.id} data-station={a.station} data-status={a.status}>
                    <strong><bdi dir="ltr">{a.name}</bdi></strong> ·{' '}
                    <span>{sim.stations[a.station]}</span> ·{' '}
                    <span>{sim.agentOutcomes[a.outcomeVerification]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}

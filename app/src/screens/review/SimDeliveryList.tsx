// SIM-02: Accessible 2D Delivery Bay parity board alongside the shared SimInspectorPanel.
import { useApp } from '../../app/AppContext';
import { Panel } from '../../components/Panel';
import { hostCopy } from '../../i18n/host';
import type { FactoryScene } from '../../sim/factoryScene';
import { SimInspectorPanel } from './SimInspectorPanel';

interface Props {
  readonly scene: FactoryScene;
  readonly selectedItemId: string | null;
  readonly onSelectItem: (id: string) => void;
}

export function SimDeliveryList({ scene, selectedItemId, onSelectItem }: Props) {
  const { lang } = useApp();
  const sim = hostCopy('PORTFOLIO_COPY', lang).review.sim;

  return (
    <div className="grid-main-side rv-main" data-testid="sim-room" data-renderer="dom">
      <Panel id="rv-sim-board" title={sim.boardTitle} testId="sim-board">
        <div className="rv-sim-stations">
          {scene.stations.map((station) => {
            const items = scene.items.filter((i) => i.station === station);
            const agents = scene.agents.filter((a) => a.station === station);
            return (
              <section
                key={station}
                className="rv-sim-station"
                data-testid={`sim-station-${station}`}
                aria-label={sim.stations[station]}
              >
                <header className="rv-sim-station-head">
                  <h3>{sim.stations[station]}</h3>
                  <span className="rv-sim-count" dir="ltr">{items.length}</span>
                </header>

                {agents.length > 0 && (
                  <ul className="rv-sim-agent-chips">
                    {agents.map((a) => (
                      <li key={a.id} className="rv-sim-agent-chip" data-testid="sim-agent-chip">
                        <bdi dir="ltr">{a.name}</bdi>
                      </li>
                    ))}
                  </ul>
                )}

                {items.length === 0 ? (
                  <p className="note">{sim.emptyStation}</p>
                ) : (
                  <ul className="plain-list rv-sim-items">
                    {items.map((item) => {
                      const active = (selectedItemId ?? scene.items[0]?.id) === item.id;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            className="rv-sim-item-btn"
                            aria-pressed={active}
                            data-testid="sim-item-btn"
                            data-station={station}
                            data-health={item.health}
                            onClick={() => onSelectItem(item.id)}
                          >
                            <span className="rv-no" dir="ltr">#{item.number}</span>
                            <span className="rv-sim-item-title"><bdi>{item.title}</bdi></span>
                            <span className="rv-sim-item-meta">
                              {sim.checks[item.checks]} · {sim.taskStates[item.taskState]}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </Panel>
      <SimInspectorPanel scene={scene} selectedItemId={selectedItemId} />
    </div>
  );
}

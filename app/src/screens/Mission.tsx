import { Fragment, useMemo } from 'react';
import { useApp } from '../app/AppContext';
import { LP } from '../components/L';
import { Panel } from '../components/Panel';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { Text } from '../components/Text';
import { hostCopy } from '../i18n/host';
import { missionViewFor } from '../view/missionView';
import { SOURCE_TRUST_STATES } from '../view/sourceView';
import { TRUST_CLASS } from './sources/trustClass';
import '../styles/screens/home.css';
import '../styles/screens/mission.css';

/**
 * Mission Control, first slice: the front page of the experience that holds cases, decisions, governance and the Flight Deck
 * (Master Pack R1: existing authorized case and decision path, limited integration, no live agent execution). It groups what the
 * existing screens already show, from the same World, and each section links to the screen that owns the item. Every item carries
 * `data-fact`, the string missionFacts() gives for it, so a test proves the page says what the data holds and nothing else.
 * Nothing here decides, approves or runs anything, and nothing encodes health.
 */
export function Mission() {
  const { lang, shell, copy: shared, world, carry } = useApp();
  const m = hostCopy('MISSION_COPY', lang);
  const h = hostCopy('HOME_COPY', lang);
  const a = hostCopy('AGENTS_COPY', lang);
  const views = hostCopy('AGENTS_VIEW_COPY', lang);
  const v = useMemo(() => missionViewFor(world), [world]);

  return (
    <>
      <ScreenHeader title={shell.navGroups.mission} lede={<Text s={m.lede} />} />
      <div className="mission" data-testid="mission">
        <Panel id="mission-cases" title={m.cases.title} testId="mission-cases">
          <p className="note">{m.cases.note}</p>
          {v.cases.length === 0 ? (
            <StateBlock kind="empty" body={m.cases.none} />
          ) : (
            <ul className="rows">
              {v.cases.map((c) => (
                <li key={c.id} className="row-item" data-fact={`case:${c.id}:${c.status}:${c.projectId}:${c.evidenceCount}`}>
                  <p className="home-row-title"><LP t={c.title} /></p>
                  <p className="note">
                    <span className="mission-status">{m.cases.status[c.status]}</span> · <bdi dir="ltr">{c.projectName}</bdi> · {h.investigations.evidenceCount(c.evidenceCount)}
                  </p>
                  <div className="home-links">
                    <a className="btn btn-quiet btn-link" href={carry({ name: 'investigation', id: c.id })}><Text s={h.openCase(c.id)} /></a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel id="mission-decisions" title={m.decisions.title} testId="mission-decisions">
          <p className="note">{m.decisions.note}</p>
          {v.decisions.length === 0 ? (
            <StateBlock kind="empty" body={m.decisions.none} />
          ) : (
            <ul className="rows">
              {v.decisions.map((d) => (
                <li key={d.id} className="row-item" data-fact={`decision:${d.id}:${d.classification}:${d.priority}:${d.projectId}`}>
                  <p className="home-row-title"><LP t={d.title} /></p>
                  <p className="note">
                    <span className="mission-status">{m.decisions.classification[d.classification]}</span> · <bdi dir="ltr">{d.projectName}</bdi> · {h.proposals.priority}: {shell.severity[d.priority]}
                  </p>
                  <div className="home-links">
                    <a className="btn btn-quiet btn-link" href={carry({ name: 'decision', id: d.id })}><Text s={m.decisions.open(d.id)} /></a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel id="mission-governance" title={m.governance.title} testId="mission-governance">
          <p className="note"><Text s={m.governance.lede} /></p>
          <dl className="kv" data-fact={`governance:${v.governance.proposed}:${v.governance.approved}`}>
            <dt>{m.governance.proposed}</dt><dd data-count="proposed"><bdi dir="ltr">{v.governance.proposed}</bdi></dd>
            <dt>{m.governance.approved}</dt><dd data-count="approved"><bdi dir="ltr">{v.governance.approved}</bdi></dd>
          </dl>
          <div className="home-links">
            <a className="btn btn-quiet btn-link" href={carry({ name: 'access' })} data-testid="mission-access">{m.governance.access}</a>
          </div>
        </Panel>

        <Panel id="mission-sources" title={m.sources.title} testId="mission-sources">
          <p className="note">{m.sources.lede}</p>
          {v.sources.total === 0 ? (
            <StateBlock kind="empty" body={m.sources.none} />
          ) : (
            <>
              <p className="note">{m.sources.total(v.sources.total)}</p>
              <dl className="kv" data-fact={`sources:${v.sources.total}:${SOURCE_TRUST_STATES.map((t) => v.sources.byTrust[t]).join(':')}`}>
                {SOURCE_TRUST_STATES.map((t) => (
                  <Fragment key={t}>
                    <dt data-trust={t}><span className={TRUST_CLASS[t]}>{shared.trust[t]}</span></dt>
                    <dd data-trust-count={t}><bdi dir="ltr">{v.sources.byTrust[t]}</bdi></dd>
                  </Fragment>
                ))}
              </dl>
            </>
          )}
          <div className="home-links">
            <a className="btn btn-quiet btn-link" href={carry({ name: 'sources' })} data-testid="mission-sources-table">{m.sources.table}</a>
            <a className="btn btn-quiet btn-link" href={carry({ name: 'sources', view: 'observatory' })} data-testid="mission-sources-observatory">{m.sources.observatory}</a>
          </div>
        </Panel>

        <Panel id="mission-deck" title={m.flightDeck.title} testId="mission-deck">
          <p className="note">{m.flightDeck.lede}</p>
          <p
            data-fact={`agents:${v.agents.total}:${v.agents.byState.watching}:${v.agents.byState.idle}:${v.agents.byState.paused}:${v.agents.byState.not_enabled}`}
            data-testid="mission-agents"
          >
            <Text s={a.roster.summary(v.agents.byState)} />
          </p>
          <div className="home-links">
            <a className="btn btn-quiet btn-link" href={carry({ name: 'agents' })} data-testid="mission-roster">{views.roster}</a>
            <a className="btn btn-quiet btn-link" href={carry({ name: 'agents', view: 'deck' })} data-testid="mission-flightdeck">{views.deck}</a>
          </div>
        </Panel>
      </div>
    </>
  );
}

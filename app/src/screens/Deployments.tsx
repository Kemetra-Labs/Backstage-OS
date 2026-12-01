import { useApp } from '../app/AppContext';
import { Panel } from '../components/Panel';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { Text } from '../components/Text';
import fixture from '../fixture/deployments-registry.json';
import { hostCopy } from '../i18n/host';
import type { DeploymentsCopy } from '../i18n/screens/deployments';
import { FIXTURE_NOW } from '../view/githubReadView';
import { readDeployments, type DeploymentRow } from '../view/deploymentsView';
import '../styles/screens/deployments.css';

const VIEW = readDeployments(fixture, FIXTURE_NOW);

/** A data value (a sha, a digest, a time or a code) shown as is: isolated, so it never reorders inside Arabic text. */
const Val = ({ v }: { readonly v: string }) => <bdi dir="ltr">{v}</bdi>;
const When = ({ at }: { readonly at: string }) => <time dateTime={at}><Val v={`${at.slice(0, 10)} ${at.slice(11, 16)} UTC`} /></time>;
/** First 12 hex characters of a commit or a digest, enough to recognise it; the full value stays in the title. */
const short = (v: string): string => v.replace('sha256:', '').slice(0, 12);

function Summary({ c, env, last }: { readonly c: DeploymentsCopy; readonly env: string; readonly last: DeploymentRow | null }) {
  return (
    <Panel id="deployments-summary" title={c.summary.title} testId="deployments-summary">
      <dl className="deploy-facts">
        <div data-dim="environment"><dt>{c.summary.environment}</dt><dd><Val v={env} /></dd></div>
        <div data-dim="last-deployed" data-found={last ? 'yes' : 'no'}>
          <dt>{c.summary.lastDeployed}</dt>
          <dd>
            {last && last.liveAt ? <><Val v={short(last.releaseSha)} /> · <When at={last.liveAt} /></> : c.summary.noneRecorded}
            <span className="note"> {c.summary.lastDeployedNote}</span>
          </dd>
        </div>
        <div data-dim="host-now" data-host="not_read">
          <dt>{c.summary.hostNow}</dt>
          <dd><Text s={c.summary.hostNowNote} /></dd>
        </div>
      </dl>
    </Panel>
  );
}

function ReleaseRow({ c, r }: { readonly c: DeploymentsCopy; readonly r: DeploymentRow }) {
  const l = c.ledger;
  return (
    <tr data-release={r.releaseSha} data-state={r.state} data-host={r.host}>
      <th scope="row">
        <Val v={short(r.releaseSha)} /> <span className="note">{l.pr} <Val v={`#${r.pr}`} /></span>
      </th>
      <td data-dim="state">
        <strong>{c.states[r.state]}</strong>
        <span className="note"> {c.stateNotes[r.state]}</span>
        {r.liveAt && <span className="note"> <When at={r.liveAt} /></span>}
      </td>
      <td data-dim="images">
        {r.images ? (
          <ul className="plain-list">
            <li>{l.bff}: <span title={r.images.bff}><Val v={short(r.images.bff)} /></span></li>
            <li>{l.web}: <span title={r.images.web}><Val v={short(r.images.web)} /></span></li>
          </ul>
        ) : l.noImages}
      </td>
      <td data-dim="migrations">
        {r.migrationClass === null ? l.planNotRead : c.classes[r.migrationClass]}
        {r.migratedCount !== null && <span className="note"> · {l.migrated(r.migratedCount)}</span>}
      </td>
      <td data-dim="restore-point">
        {r.restorePoint ? <><When at={r.restorePoint.time} /> <span className="note"><Val v="LSN" /> <Val v={r.restorePoint.lsn} /></span></> : l.noRestorePoint}
      </td>
      <td data-dim="gate">
        {r.plan ? <>{c.modes[r.plan.mode]} · {c.gates[r.plan.environmentGate]}</> : l.noPlanned}
      </td>
      <td data-dim="host">
        {c.hostChecks[r.host]}
        {r.hostReadAt && <span className="note"> · {l.readAt} <When at={r.hostReadAt} /></span>}
      </td>
      <td data-dim="basis">{l.basisValue}</td>
    </tr>
  );
}

/**
 * BACK-204 H0: the deployment registry over the release ledgers the deploy workflow writes. Synthetic fixture only, read-only, no
 * controls and no request. A release is "deployed" only on a live ledger; whether the host runs it is a separate, usually unread, fact.
 */
export function Deployments() {
  const { lang } = useApp();
  const c = hostCopy('DEPLOYMENTS_COPY', lang);
  return (
    <>
      <ScreenHeader title={c.title} lede={<Text s={c.lede} />} />
      <p className="note" role="note" data-testid="deployments-marker"><Text s={c.marker} /></p>
      {VIEW.kind === 'invalid' ? (
        <StateBlock kind="unknown" title={c.invalid.title} body={c.invalid.body} />
      ) : (
        <>
          <Summary c={c} env={VIEW.environment} last={VIEW.lastDeployed} />
          <Panel id="deployments-ledger" title={c.ledger.title} testId="deployments-ledger">
            <p className="note"><Text s={c.ledger.lede} /></p>
            <div className="table-scroll">
              <table className="data-table">
                <caption>{c.ledger.caption}</caption>
                <thead>
                  <tr>
                    <th scope="col">{c.ledger.release}</th>
                    <th scope="col">{c.ledger.state}</th>
                    <th scope="col">{c.ledger.images}</th>
                    <th scope="col">{c.ledger.migrations}</th>
                    <th scope="col">{c.ledger.restorePoint}</th>
                    <th scope="col">{c.ledger.gate}</th>
                    <th scope="col">{c.ledger.host}</th>
                    <th scope="col">{c.ledger.basis}</th>
                  </tr>
                </thead>
                <tbody>
                  {VIEW.rows.map((r) => <ReleaseRow key={r.releaseSha} c={c} r={r} />)}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}

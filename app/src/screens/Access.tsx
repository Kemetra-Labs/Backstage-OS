import { useApp } from '../app/AppContext';
import { useLiveRead } from '../app/useLiveRead';
import { HealthTriad } from '../components/HealthTriad';
import { LiveMark, LiveState } from '../components/LiveState';
import { Panel } from '../components/Panel';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { Text } from '../components/Text';
import LOG from '../fixture/access-log-response.json';
import SCOPE from '../fixture/read-scope-response.json';
import type { AccessCopy } from '../i18n/screens/access';
import { hostCopy } from '../i18n/host';
import { LIVE, readAccess } from '../live/reads';
import { accessViewFor, scopeTrust, type AccessLogView, type AccessView, type ReadScopeView, type ScopeRow } from '../view/accessView';
import { FIXTURE_NOW } from '../view/githubReadView';
import '../styles/screens/access.css';

/** A data value (a reference, a key, a code) shown as is: isolated, so it never reorders inside Arabic text. */
const Val = ({ v }: { readonly v: string }) => <bdi dir="ltr">{v}</bdi>;

/** A database time, in UTC with Latin digits in both languages. */
const When = ({ at }: { readonly at: string }) => (
  <time dateTime={at}><bdi dir="ltr">{`${at.slice(0, 10)} ${at.slice(11, 16)} UTC`}</bdi></time>
);

function Permissions({ c, scope }: { readonly c: AccessCopy; readonly scope: Extract<ReadScopeView, { kind: 'ok' }> }) {
  return (
    <Panel id="access-permissions" title={c.permissions.title} testId="access-permissions">
      <p className="note">{c.permissions.lede}</p>
      <ul className="plain-list">
        {scope.capabilities.map((code) => (
          <li key={code} data-capability={code}>
            {c.capability[code]} <span className="note"><Val v={code} /></span>
          </li>
        ))}
      </ul>
      <p className="note" data-testid="access-read-only"><Text s={c.permissions.readOnly} /></p>
    </Panel>
  );
}

/**
 * The latest read's word. Live GitHub rows (LI-A06, BACK-132): the trust state the live strip gives the same read. Otherwise the
 * server's own read states, as before (the fixture, and providers the strip does not read).
 */
function ReadWord({ c, s }: { readonly c: AccessCopy; readonly s: ScopeRow }) {
  const { copy } = useApp();
  const trust = LIVE ? scopeTrust(s) : null;
  if (trust) return <span data-dim="state" data-trust={trust}>{copy.trust[trust]}</span>;
  return <span data-dim="state">{s.state === 'unknown' && s.lastReadAt !== null ? c.readUnknown : c.state[s.state ?? 'unknown']}</span>;
}

function Sources({ c, scope }: { readonly c: AccessCopy; readonly scope: Extract<ReadScopeView, { kind: 'ok' }> }) {
  return (
    <Panel id="access-sources" title={c.sources.title} testId="access-sources">
      <p className="note"><Text s={c.sources.lede} /></p>
      {scope.sources.length === 0 ? (
        <StateBlock kind="not_configured" body={c.sources.none} />
      ) : (
        <div className="table-scroll access-scroll">
          <table className="data-table">
            <caption>{c.sources.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{c.sources.project}</th>
                <th scope="col">{c.sources.source}</th>
                <th scope="col">{c.sources.grant}</th>
                <th scope="col">{c.sources.config}</th>
                <th scope="col">{c.sources.read}</th>
              </tr>
            </thead>
            <tbody>
              {scope.sources.map((s) => (
                <tr key={s.sourceId} data-source={s.externalRef} data-grant={s.grant} data-read-state={s.state ?? 'none'}>
                  <td>{s.projectName === null ? <span className="note">{c.sources.projectHidden}</span> : <bdi>{s.projectName}</bdi>}</td>
                  <th scope="row">
                    <Val v={`${s.provider}:${s.externalRef}`} />
                    {s.classification === 'restricted' && <> <span className="note">{c.sources.restrictedClass}</span></>}
                  </th>
                  <td data-dim="grant">
                    {s.grant === 'active' ? c.grant.active : <>{c.grant.revoked} <When at={s.revokedAt!} /></>}
                  </td>
                  <td data-dim="approved">{s.approved ? c.approved.yes : c.approved.no}</td>
                  <td data-dim="read">
                    {s.triad === null || s.state === null ? (
                      <span className="note">{c.grant.revokedNote}</span>
                    ) : (
                      <>
                        <ReadWord c={c} s={s} />
                        {' · '}
                        <HealthTriad triad={s.triad} variant="node" />
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {scope.capped && <p className="note" data-testid="access-sources-capped">{c.sources.capped}</p>}
    </Panel>
  );
}

function Log({ c, log }: { readonly c: AccessCopy; readonly log: AccessLogView | null }) {
  return (
    <Panel id="access-log" title={c.log.title} testId="access-log">
      <p className="note">{c.log.lede}</p>
      {log === null ? (
        <StateBlock kind="unknown" title={c.log.unread.title} body={c.log.unread.body} />
      ) : log.kind === 'invalid' ? (
        <StateBlock kind="unknown" title={c.invalid.title} body={c.invalid.body} />
      ) : log.entries.length === 0 ? (
        <p className="note" data-testid="access-log-none">{c.log.none}</p>
      ) : (
        <div className="table-scroll access-scroll">
          <table className="data-table">
            <caption>{c.log.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{c.log.when}</th>
                <th scope="col">{c.log.who}</th>
                <th scope="col">{c.log.what}</th>
                <th scope="col">{c.log.how}</th>
                <th scope="col">{c.log.request}</th>
              </tr>
            </thead>
            <tbody>
              {log.entries.map((e) => (
                <tr key={e.id} data-entry={e.id} data-via={e.via}>
                  <th scope="row"><When at={e.occurredAt} /></th>
                  <td>{e.byYou ? c.log.you : c.log.someoneElse}</td>
                  <td><Val v={e.sourceRef} /></td>
                  <td>{c.via[e.via]}</td>
                  <td>{e.requestId === null ? '—' : <Val v={e.requestId} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {log?.kind === 'ok' && log.capped && <p className="note" data-testid="access-log-capped">{c.log.capped}</p>}
    </Panel>
  );
}

function Body({ c, view }: { readonly c: AccessCopy; readonly view: AccessView }) {
  if (view.kind === 'restricted') {
    return <div data-testid="access-restricted"><StateBlock kind="restricted" title={c.ownerOnly.title} body={c.ownerOnly.body} /></div>;
  }
  if (view.scope.kind === 'invalid') return <StateBlock kind="unknown" title={c.invalid.title} body={c.invalid.body} />;
  return (
    <>
      <Permissions c={c} scope={view.scope} />
      <Sources c={c} scope={view.scope} />
      <Log c={c} log={view.log} />
    </>
  );
}

/** Fixture mode: the committed server bodies (pinned to real server output), labelled as demo data. No request. */
function FixtureAccess({ c }: { readonly c: AccessCopy }) {
  const { persona } = useApp();
  return (
    <>
      <ScreenHeader title={c.title} lede={<Text s={c.lede} />} />
      <p className="note" role="note" data-testid="access-marker"><Text s={c.marker} /></p>
      <Body c={c} view={accessViewFor(persona, LOG, SCOPE, FIXTURE_NOW)} />
    </>
  );
}

/** Live mode: the owner's session reads both governance routes. Another persona makes no request and sees the restricted note. */
function LiveAccess({ c }: { readonly c: AccessCopy }) {
  const { persona } = useApp();
  const owner = persona === 'owner';
  const read = useLiveRead(owner ? (signal) => readAccess(signal) : null, 'access');
  return (
    <>
      <ScreenHeader title={c.title} lede={<Text s={c.live.lede} />} />
      <p className="note" data-testid="access-marker"><LiveMark testId="access-live-mark" /></p>
      {!owner ? (
        <Body c={c} view={{ kind: 'restricted' }} />
      ) : !read || read.status === 'loading' ? (
        <LiveState state="loading" />
      ) : read.status === 'failed' ? (
        <LiveState state={read.failure} />
      ) : (
        <Body c={c} view={accessViewFor('owner', read.body.log, read.body.scope, new Date())} />
      )}
    </>
  );
}

/**
 * BACK-183 (DIFF-03): what Kawalys can read and the evidence access log. Read-only, no controls. Owner only: the server routes
 * need `audit.read`, and every other persona is shown the same restricted note with no number in it.
 */
export function Access() {
  const { lang } = useApp();
  const c = hostCopy('ACCESS_COPY', lang);
  return LIVE ? <LiveAccess c={c} /> : <FixtureAccess c={c} />;
}

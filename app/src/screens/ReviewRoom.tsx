import { useMemo } from 'react';
import { useApp } from '../app/AppContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { hostCopy } from '../i18n/host';
import { LIVE } from '../live/reads';
import { hrefFor } from '../nav/routes';
import { reviewRoomViewIn } from '../view/githubReadView';
import { prEntityId, reviewScene } from '../view/scene';
import '../styles/screens/review.css';
import { reviewDomRenderer } from './review/reviewDomRenderer';

interface Props {
  readonly sourceId?: string;
  readonly number?: number;
}

/**
 * Code Review Room (BACK-121, VIE-03): a read-only list and inspector of one project's pull requests, evidence first. Fixture-only
 * slice (owner decision 2026-11-28): the synthetic `GET /portfolio/:projectId` body, marked as demo data, or a review-seed form of it
 * (?github=stale|error|…). Live mode has no read for it yet (BACK-120), so it shows nothing from the server and says so. Selection
 * lives in the address (#/review/<source>/<number>), so links, keyboard and back navigation need no extra state.
 * BACK-122 (VIE-04): the view is scoped to the persona and projected into the authorized scene model, and drawn through the
 * renderer port by the DOM renderer. A persona switch rebuilds the scene.
 */
export function ReviewRoom({ sourceId, number }: Props) {
  const { lang, shell, persona } = useApp();
  const r = hostCopy('PORTFOLIO_COPY', lang).review;
  const v = useMemo(() => reviewRoomViewIn(LIVE, window.location.search), []);
  const scene = useMemo(() => reviewScene(v, persona), [v, persona]);
  const asked = sourceId !== undefined && number !== undefined;
  const entityId = asked ? prEntityId(sourceId, number) : null;

  return (
    <>
      <ScreenHeader
        title={r.title}
        crumbs={[{ label: shell.nav.portfolio, href: hrefFor({ name: 'portfolio' }) }, { label: r.title }]}
        lede={r.lede}
        meta={scene.demo ? <li><span className="demo" data-testid="review-demo">{r.demo}</span></li> : undefined}
      />
      {scene.availability === 'unavailable' && <StateBlock kind="unavailable" title={r.liveUnavailable.title} body={r.liveUnavailable.body} />}
      {scene.availability === 'available' && reviewDomRenderer.render(scene, { entityId, asked })}
    </>
  );
}

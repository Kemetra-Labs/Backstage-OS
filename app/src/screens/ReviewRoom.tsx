import { useMemo } from 'react';
import { useApp } from '../app/AppContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { hostCopy } from '../i18n/host';
import { LIVE } from '../live/reads';
import { hrefFor } from '../nav/routes';
import { findPr, reviewRoomViewFor } from '../view/githubReadView';
import '../styles/screens/review.css';
import { ReviewInspector } from './review/ReviewInspector';
import { ReviewList } from './review/ReviewList';

interface Props {
  readonly sourceId?: string;
  readonly number?: number;
}

/**
 * Code Review Room (BACK-121, VIE-03): a read-only list and inspector of one project's pull requests, evidence first. Fixture-only
 * slice (owner decision 2026-11-28): the synthetic `GET /portfolio/:projectId` body, marked as demo data, or a review-seed form of it
 * (?github=stale|error|…). Live mode has no read for it yet (BACK-120), so it shows nothing from the server and says so. Selection
 * lives in the address (#/review/<source>/<number>), so links, keyboard and back navigation need no extra state.
 */
export function ReviewRoom({ sourceId, number }: Props) {
  const { lang, shell } = useApp();
  const r = hostCopy('PORTFOLIO_COPY', lang).review;
  const v = useMemo(() => (LIVE ? null : reviewRoomViewFor(window.location.search)), []);
  const selected = v && sourceId !== undefined && number !== undefined ? findPr(v, sourceId, number) : undefined;
  const asked = sourceId !== undefined && number !== undefined;

  return (
    <>
      <ScreenHeader
        title={r.title}
        crumbs={[{ label: shell.nav.portfolio, href: hrefFor({ name: 'portfolio' }) }, { label: r.title }]}
        lede={r.lede}
        meta={v?.demo ? <li><span className="demo" data-testid="review-demo">{r.demo}</span></li> : undefined}
      />
      {!v && <StateBlock kind="unavailable" title={r.liveUnavailable.title} body={r.liveUnavailable.body} />}
      {v && (
        <div className="grid-main-side rv-main" data-testid="review-room">
          <ReviewList view={v} selected={selected} />
          <ReviewInspector pr={selected} asked={asked} />
        </div>
      )}
    </>
  );
}

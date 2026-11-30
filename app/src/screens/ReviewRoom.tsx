import { useCallback, useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useSession } from '../app/SessionContext';
import { useLiveRead } from '../app/useLiveRead';
import { LiveMark, LiveState } from '../components/LiveState';
import { ScreenHeader } from '../components/ScreenHeader';
import { Segmented } from '../components/Segmented';
import { StateBlock } from '../components/StateBlock';
import { hostCopy } from '../i18n/host';
import { plain } from '../i18n/format';
import { LIVE, projectIdFrom, readPortfolioProject } from '../live/reads';
import { hrefFor } from '../nav/routes';
import { reviewRoomViewIn } from '../view/githubReadView';
import { liveReviewViewFor, sceneViewFor } from '../view/reviewContinuity';
import { prEntityId, reviewScene } from '../view/scene';
import { sceneModeFrom, withSceneMode, type SceneMode } from '../view/sceneFlag';
import '../styles/screens/review.css';
import { reviewDomRenderer } from './review/reviewDomRenderer';
import { reviewWebglRenderer } from './review/reviewWebglRenderer';

interface Props {
  readonly sourceId?: string;
  readonly number?: number;
}

/**
 * Code Review Room (BACK-121, VIE-03; BACK-120 live read seam): a read-only list and inspector of one project's pull requests,
 * evidence first. In fixture mode, draws the synthetic `GET /portfolio/:projectId` body marked as demo data. In live mode
 * (`VITE_KAWALYS_LIVE=1`), reads `GET /api/portfolio/:projectId` via `useLiveRead` and marks the header as server-read.
 * BACK-122/123/124: projects through `reviewScene()`, switches reversibly between 2D list and lazy WebGL2 scene, and clears on lock.
 */
export function ReviewRoom({ sourceId, number }: Props) {
  const { lang, shell, persona } = useApp();
  const session = useSession();
  const r = hostCopy('PORTFOLIO_COPY', lang).review;
  const projectId = useMemo(() => (LIVE ? projectIdFrom(window.location.search) : null), []);
  const live = useLiveRead(LIVE ? (signal) => readPortfolioProject(projectId, signal) : null, `review:${projectId ?? 'first'}`);
  const raw = useMemo(() => (LIVE ? null : reviewRoomViewIn(false, window.location.search)), []);
  const v = useMemo(
    () => (LIVE ? liveReviewViewFor(session, live) : sceneViewFor(false, session, raw)),
    [session, live, raw],
  );
  const scene = useMemo(() => reviewScene(v, persona), [v, persona]);
  const [sceneMode, setSceneMode] = useState<SceneMode>(() => sceneModeFrom(window.location.search));
  const asked = sourceId !== undefined && number !== undefined;
  const entityId = asked ? prEntityId(sourceId, number) : null;

  const onModeChange = useCallback((next: SceneMode) => {
    setSceneMode(next);
    const search = withSceneMode(window.location.search, next);
    window.history.replaceState(null, '', `${search}${window.location.hash}`);
  }, []);

  const renderer = sceneMode === 'webgl2' ? reviewWebglRenderer : reviewDomRenderer;
  const meta = LIVE
    ? <li><LiveMark testId="review-live" /></li>
    : scene.demo
      ? <li><span className="demo" data-testid="review-demo">{r.demo}</span></li>
      : undefined;

  return (
    <>
      <ScreenHeader
        title={r.title}
        crumbs={[{ label: shell.nav.portfolio, href: hrefFor({ name: 'portfolio' }) }, { label: r.title }]}
        lede={r.lede}
        meta={meta}
      />
      {LIVE && live && live.status !== 'ok' && <LiveState state={live.status === 'loading' ? 'loading' : live.failure} />}
      {scene.availability === 'available' && (
        <div className="rv-toolbar" data-testid="review-mode-switch">
          <Segmented
            label={r.scene.switchLabel}
            value={sceneMode}
            options={[
              { value: 'dom', label: plain(r.scene.modeDom) },
              { value: 'webgl2', label: plain(r.scene.modeWebgl2) },
            ]}
            onChange={onModeChange}
          />
        </div>
      )}
      {!LIVE && scene.availability === 'unavailable' && <StateBlock kind="unavailable" title={r.liveUnavailable.title} body={r.liveUnavailable.body} />}
      {scene.availability === 'available' && renderer.render(scene, { entityId, asked })}
    </>
  );
}

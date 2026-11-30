import { useCallback, useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useSession } from '../app/SessionContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { Segmented } from '../components/Segmented';
import { StateBlock } from '../components/StateBlock';
import { hostCopy } from '../i18n/host';
import { plain } from '../i18n/format';
import { LIVE } from '../live/reads';
import { hrefFor } from '../nav/routes';
import { reviewRoomViewIn } from '../view/githubReadView';
import { sceneViewFor } from '../view/reviewContinuity';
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
 * Code Review Room (BACK-121, VIE-03): a read-only list and inspector of one project's pull requests, evidence first. Fixture-only
 * slice (owner decision 2026-11-28): the synthetic `GET /portfolio/:projectId` body, marked as demo data, or a review-seed form of it
 * (?github=stale|error|…). Live mode has no read for it yet (BACK-120), so it shows nothing from the server and says so. Selection
 * lives in the address (#/review/<source>/<number>), so links, keyboard and back navigation need no extra state.
 * BACK-122 (VIE-04): the view is scoped to the persona and projected into the authorized scene model, and drawn through the
 * renderer port by the DOM renderer. A persona switch rebuilds the scene.
 * BACK-123 (VIE-05): opt-in reversible WebGL2 scene (?scene=webgl2 or view toggle), lazy-loaded with automatic 2D/list fallback.
 * BACK-124 (VIE-06): session revocation/lock clears the view immediately and keeps 3D/2D/Inspector evidence continuous.
 */
export function ReviewRoom({ sourceId, number }: Props) {
  const { lang, shell, persona } = useApp();
  const session = useSession();
  const r = hostCopy('PORTFOLIO_COPY', lang).review;
  const raw = useMemo(() => reviewRoomViewIn(LIVE, window.location.search), []);
  const v = useMemo(() => sceneViewFor(LIVE, session, raw), [session, raw]);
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

  return (
    <>
      <ScreenHeader
        title={r.title}
        crumbs={[{ label: shell.nav.portfolio, href: hrefFor({ name: 'portfolio' }) }, { label: r.title }]}
        lede={r.lede}
        meta={scene.demo ? <li><span className="demo" data-testid="review-demo">{r.demo}</span></li> : undefined}
      />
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
      {scene.availability === 'unavailable' && <StateBlock kind="unavailable" title={r.liveUnavailable.title} body={r.liveUnavailable.body} />}
      {scene.availability === 'available' && renderer.render(scene, { entityId, asked })}
    </>
  );
}

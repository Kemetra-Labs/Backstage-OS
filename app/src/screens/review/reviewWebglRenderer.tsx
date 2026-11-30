// BACK-123 (VIE-05): opt-in WebGL2 implementation of the BACK-122 SceneRenderer port.
// Lazy-loads Three.js / R3F only when selected, and falls back to reviewDomRenderer (2D/list) with a localized status notice when
// WebGL2 is unavailable, prefers-reduced-motion is active, the GPU context is lost, or the lazy chunk throws.
import { Component, lazy, Suspense, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { useApp } from '../../app/AppContext';
import { Text } from '../../components/Text';
import { hostCopy } from '../../i18n/host';
import { hrefFor } from '../../nav/routes';
import { prById, type Scene } from '../../view/scene';
import type { SceneRenderer, SceneSelection } from '../../view/scenePort';
import { ReviewInspector } from './ReviewInspector';
import { reviewDomRenderer } from './reviewDomRenderer';
import { hasWebGL2, prefersReducedMotion, subscribeReducedMotion } from './webgl/capabilities';

const ReviewWebglCanvas = lazy(() => import('./webgl/ReviewWebglCanvas'));

type FallbackReason = 'reduced-motion' | 'unsupported' | 'context-lost' | 'error';

interface BoundaryProps {
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

class SceneBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn('WebGL2 scene failed, showing the 2D list instead.', error.message, info.componentStack ?? '');
  }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function ReviewWebglHost({ scene, selection }: { readonly scene: Scene; readonly selection: SceneSelection }) {
  const { lang } = useApp();
  const sc = hostCopy('PORTFOLIO_COPY', lang).review.scene;
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [supported, setSupported] = useState(hasWebGL2);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => subscribeReducedMotion(setReduced), []);

  const onSelect = useCallback((sourceId: string, number: number) => {
    window.location.hash = hrefFor({ name: 'review', sourceId, number });
  }, []);
  const onContextLost = useCallback(() => setContextLost(true), []);
  const onRetry = useCallback(() => {
    setSupported(hasWebGL2());
    setContextLost(false);
  }, []);
  const onUnsupported = useCallback(() => setSupported(false), []);

  const fallbackWith = (reason: FallbackReason) => (
    <>
      <div className="note rv-scene-note" role="status" data-testid="review-webgl-fallback" data-reason={reason}>
        <span><Text s={sc.fallback[reason]} /></span>
        {reason === 'context-lost' && (
          <button type="button" className="rv-retry-btn" data-testid="review-webgl-retry" onClick={onRetry}>
            <Text s={sc.returnTo3d} />
          </button>
        )}
      </div>
      {reviewDomRenderer.render(scene, selection)}
    </>
  );

  if (reduced) return fallbackWith('reduced-motion');
  if (!supported) return fallbackWith('unsupported');
  if (contextLost) return fallbackWith('context-lost');

  const selected = prById(scene, selection.entityId);
  return (
    <SceneBoundary fallback={fallbackWith('error')}>
      <div className="grid-main-side rv-main" data-testid="review-room" data-renderer="webgl2">
        <Suspense fallback={<p className="note rv-scene-note" role="status" data-testid="review-webgl-loading"><Text s={sc.loading} /></p>}>
          <ReviewWebglCanvas
            scene={scene}
            selectedEntityId={selection.entityId}
            onSelect={onSelect}
            onContextLost={onContextLost}
            onUnsupported={onUnsupported}
          />
        </Suspense>
        <ReviewInspector pr={selected} asked={selection.asked} />
      </div>
    </SceneBoundary>
  );
}

export const reviewWebglRenderer: SceneRenderer<ReactNode> = {
  render: (scene, selection) => <ReviewWebglHost scene={scene} selection={selection} />,
};

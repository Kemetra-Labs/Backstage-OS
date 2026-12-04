// Shared WebGL2 gate, ErrorBoundary, reduced-motion, and webglcontextlost fallback host (BACK-123/124 + SIM-03).
// Contains NO Three.js or R3F imports so default 2D routes never load the WebGL chunk.
import { Component, Suspense, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { useApp } from '../../app/AppContext';
import { Text } from '../../components/Text';
import { hostCopy } from '../../i18n/host';
import { hasWebGL2, prefersReducedMotion, subscribeReducedMotion } from './webgl/capabilities';

export type FallbackReason = 'reduced-motion' | 'unsupported' | 'context-lost' | 'error';

interface BoundaryProps {
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

export class SceneBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn('WebGL2 scene failed, showing the 2D list instead.', error.message, info.componentStack ?? '');
  }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export interface WebglHostCallbacks {
  readonly onContextLost: () => void;
  readonly onUnsupported: () => void;
}

interface Props {
  readonly testId: string;
  readonly fallback2d: ReactNode;
  readonly inspector: ReactNode;
  readonly renderCanvas: (callbacks: WebglHostCallbacks) => ReactNode;
}

export function WebglHostShell({ testId, fallback2d, inspector, renderCanvas }: Props) {
  const { lang } = useApp();
  const sc = hostCopy('PORTFOLIO_COPY', lang).review.scene;
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [supported, setSupported] = useState(hasWebGL2);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => subscribeReducedMotion(setReduced), []);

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
      {fallback2d}
    </>
  );

  if (reduced) return fallbackWith('reduced-motion');
  if (!supported) return fallbackWith('unsupported');
  if (contextLost) return fallbackWith('context-lost');

  return (
    <SceneBoundary fallback={fallbackWith('error')}>
      <div className="grid-main-side rv-main" data-testid={testId} data-renderer="webgl2">
        <Suspense fallback={<p className="note rv-scene-note" role="status" data-testid="review-webgl-loading"><Text s={sc.loading} /></p>}>
          {renderCanvas({ onContextLost, onUnsupported })}
        </Suspense>
        {inspector}
      </div>
    </SceneBoundary>
  );
}

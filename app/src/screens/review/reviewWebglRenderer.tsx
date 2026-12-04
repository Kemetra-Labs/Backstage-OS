// BACK-123 (VIE-05): opt-in WebGL2 implementation of the BACK-122 SceneRenderer port using shared WebglHostShell.
import { lazy, useCallback, type ReactNode } from 'react';
import { carryNow } from '../../nav/carry';
import { prById, type Scene } from '../../view/scene';
import type { SceneRenderer, SceneSelection } from '../../view/scenePort';
import { ReviewInspector } from './ReviewInspector';
import { WebglHostShell } from './WebglHostShell';
import { reviewDomRenderer } from './reviewDomRenderer';

const ReviewWebglCanvas = lazy(() => import('./webgl/ReviewWebglCanvas'));

function ReviewWebglHost({ scene, selection }: { readonly scene: Scene; readonly selection: SceneSelection }) {
  const onSelect = useCallback((sourceId: string, number: number) => {
    window.location.hash = carryNow({ name: 'review', sourceId, number });
  }, []);
  const selected = prById(scene, selection.entityId);

  return (
    <WebglHostShell
      testId="review-room"
      fallback2d={reviewDomRenderer.render(scene, selection)}
      inspector={<ReviewInspector pr={selected} asked={selection.asked} />}
      renderCanvas={({ onContextLost, onUnsupported }) => (
        <ReviewWebglCanvas
          scene={scene}
          selectedEntityId={selection.entityId}
          onSelect={onSelect}
          onContextLost={onContextLost}
          onUnsupported={onUnsupported}
        />
      )}
    />
  );
}

export const reviewWebglRenderer: SceneRenderer<ReactNode> = {
  render: (scene, selection) => <ReviewWebglHost scene={scene} selection={selection} />,
};

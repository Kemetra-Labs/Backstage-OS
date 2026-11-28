import type { ReactNode } from 'react';
import { prById } from '../../view/scene';
import type { SceneRenderer } from '../../view/scenePort';
import { ReviewInspector } from './ReviewInspector';
import { ReviewList } from './ReviewList';

/**
 * BACK-122: the Code Review Room's DOM renderer, the one implementation of the scene port today. It draws only what the authorized
 * scene holds: the list and the inspector of BACK-121, unchanged. A selection the scene does not hold (never read, or withheld)
 * reads as "not in the latest read", the same in both cases.
 */
export const reviewDomRenderer: SceneRenderer<ReactNode> = {
  render: (scene, { entityId, asked }) => {
    const selected = prById(scene, entityId);
    return (
      <div className="grid-main-side rv-main" data-testid="review-room">
        <ReviewList scene={scene} selected={selected} />
        <ReviewInspector pr={selected} asked={asked} />
      </div>
    );
  },
};

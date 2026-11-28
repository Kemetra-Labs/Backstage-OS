// BACK-122 (VIE-04): the renderer port. An interface only. A renderer draws a Scene, which only reviewScene() can build, so a
// renderer is never handed evidence that was not scoped to the persona first. The Code Review Room's DOM renderer
// (screens/review/reviewDomRenderer.tsx) is the one implementation today; a WebGL renderer (BACK-123) is gated on owner review.
import type { Scene } from './scene';

/** What is selected, by stable entity id. `asked`: the address named one, even if the scene does not hold it. */
export interface SceneSelection {
  readonly entityId: string | null;
  readonly asked: boolean;
}

export interface SceneRenderer<Out> {
  readonly render: (scene: Scene, selection: SceneSelection) => Out;
}

// SIM-04: Fit a detached prop so it stands on the station pad and stays inside the pad footprint.
import { Box3, Vector3, type Object3D } from 'three';

const FOOTPRINT = 0.62;
const MAX_HEIGHT = 1.05;

export function fitPropToPad(root: Object3D, padSize: readonly [number, number, number]): void {
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  root.scale.set(1, 1, 1);
  root.updateMatrixWorld(true);
  const measured = new Box3().setFromObject(root);
  if (measured.isEmpty()) return;
  const size = measured.getSize(new Vector3());
  const sx = size.x > 1e-6 ? (padSize[0] * FOOTPRINT) / size.x : 1;
  const sy = size.y > 1e-6 ? MAX_HEIGHT / size.y : 1;
  const sz = size.z > 1e-6 ? (padSize[2] * FOOTPRINT) / size.z : 1;
  root.scale.setScalar(Math.min(sx, sy, sz));
  root.updateMatrixWorld(true);
  const fitted = new Box3().setFromObject(root);
  const center = fitted.getCenter(new Vector3());
  root.position.set(-center.x, padSize[1] / 2 - fitted.min.y, -center.z);
}

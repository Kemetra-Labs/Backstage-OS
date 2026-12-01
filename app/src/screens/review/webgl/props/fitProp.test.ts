import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { fitPropToPad } from './fitProp';

describe('SIM-04 prop fit', () => {
  it('stands the model on the pad, inside the footprint, and a second fit does not compound', () => {
    const root = new Group();
    const mesh = new Mesh(new BoxGeometry(10, 4, 8), new MeshBasicMaterial());
    mesh.position.set(0, 2, 0);
    root.add(mesh);
    const pad: readonly [number, number, number] = [2.2, 0.16, 2.4];

    fitPropToPad(root, pad);
    fitPropToPad(root, pad);
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root);

    expect(box.min.y).toBeCloseTo(pad[1] / 2, 3);
    expect(box.max.x - box.min.x).toBeLessThanOrEqual(pad[0] * 0.62 + 0.001);
    expect(box.max.z - box.min.z).toBeLessThanOrEqual(pad[2] * 0.62 + 0.001);
    expect(box.max.y - box.min.y).toBeLessThanOrEqual(1.05 + 0.001);
  });
});

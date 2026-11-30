// SIM-03: Lazy WebGL2 host for the simulated Delivery Bay using the shared WebglHostShell.
import { lazy } from 'react';
import type { FactoryScene } from '../../sim/factoryScene';
import { SimDeliveryList } from './SimDeliveryList';
import { SimInspectorPanel } from './SimInspectorPanel';
import { WebglHostShell } from './WebglHostShell';

const FactoryDeliveryCanvas = lazy(() => import('./webgl/FactoryDeliveryCanvas'));

interface Props {
  readonly scene: FactoryScene;
  readonly selectedItemId: string | null;
  readonly onSelectItem: (id: string | null) => void;
}

export function SimWebglHost({ scene, selectedItemId, onSelectItem }: Props) {
  return (
    <WebglHostShell
      testId="sim-room"
      fallback2d={<SimDeliveryList scene={scene} selectedItemId={selectedItemId} onSelectItem={onSelectItem} />}
      inspector={<SimInspectorPanel scene={scene} selectedItemId={selectedItemId} />}
      renderCanvas={({ onContextLost, onUnsupported }) => (
        <FactoryDeliveryCanvas
          scene={scene}
          selectedItemId={selectedItemId}
          onSelectItem={onSelectItem}
          onContextLost={onContextLost}
          onUnsupported={onUnsupported}
        />
      )}
    />
  );
}

// Shared browser WebGL2 canvas lifecycle listener for webglcontextlost + cursor cleanup.
import { useEffect, useState } from 'react';

export function useWebglContextGuard(onContextLost: () => void) {
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!canvasEl) return undefined;
    const onLost = (e: Event) => {
      e.preventDefault();
      onContextLost();
    };
    canvasEl.addEventListener('webglcontextlost', onLost, false);
    return () => {
      canvasEl.removeEventListener('webglcontextlost', onLost, false);
      document.body.style.cursor = '';
    };
  }, [canvasEl, onContextLost]);

  return { canvasEl, setCanvasEl };
}

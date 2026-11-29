import { createContext } from 'react';
import { useApp } from '../app/AppContext';
import { LIVE } from '../live/reads';
import type { DemoScope } from '../view/demoScope';
import { Text } from './Text';

/**
 * BACK-49: in live mode, how the screen being drawn marks its fixture content (view/demoScope.ts). The default is "mixed", the
 * strictest for panels: a panel drawn outside the shell's provider is marked as demo data unless it says it is live.
 */
export const DemoScopeContext = createContext<DemoScope>('mixed');

/** The one demo marker (the product's existing "Demo data · not live" copy, EN and AR). Live mode only: the default build draws nothing. */
export function DemoMark() {
  const { copy } = useApp();
  if (!LIVE) return null;
  return <span className="demo-mark" data-testid="demo-mark">{copy.demo}</span>;
}

/** The marker with one sentence beside it, for a whole screen (`screen`) or the Investigation Room's fixture part (`room`). */
export function DemoNote({ kind }: { readonly kind: 'screen' | 'room' }) {
  const { shell } = useApp();
  if (!LIVE) return null;
  return (
    <p className="demo-note" role="note" data-testid="demo-note">
      <DemoMark />
      <span><Text s={shell.live.demo[kind]} /></span>
    </p>
  );
}

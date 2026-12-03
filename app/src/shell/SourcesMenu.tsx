import { useEffect, useRef, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { Text } from '../components/Text';

interface Props {
  /** Sources that are reachable and current. Anything else (unknown, stale, unavailable, not set up) counts against it. */
  readonly current: number;
  readonly total: number;
  /** The sources that are not current, by state word (stale, unavailable, not set up, unknown). Shown in words on every screen. */
  readonly gaps: ReadonlyArray<{ readonly label: string; readonly n: number }>;
  readonly children: ReactNode;
}

/**
 * The top-bar sources button: one line that is always visible ("Sources 2 of 5 current · 1 stale · 1 unavailable · 1 not set up"),
 * so every not-current state stays readable on every screen, and opening the full per-source readings.
 * Keeps every source state one click away on every screen while the top bar stays a single row. Escape and a click
 * outside close it; Escape returns focus to the button.
 */
export function SourcesMenu({ current, total, gaps, children }: Props) {
  const { shell } = useApp();
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !el.open) return;
      el.open = false;
      el.querySelector('summary')?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (el.open && e.target instanceof Node && !el.contains(e.target)) el.open = false;
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, []);

  // An empty list is never "all current".
  const allCurrent = total > 0 && current === total;
  return (
    <details ref={ref} className={`sources-menu${allCurrent ? ' all-current' : ' has-gaps'}`} data-testid="sources-menu">
      <summary>
        <span className="sources-menu-dot" aria-hidden="true" />
        <span className="sources-menu-label">{shell.sourcesMenu.label}</span>
        <span className="sources-menu-count"><Text s={shell.sourcesMenu.summary(current, total)} /></span>
        {gaps.filter((g) => g.n > 0).map((g) => (
          <span key={g.label} className="sources-menu-gap" data-gap={g.label}><bdi dir="ltr">{g.n}</bdi> {g.label}</span>
        ))}
      </summary>
      <div className="sources-menu-panel">{children}</div>
    </details>
  );
}

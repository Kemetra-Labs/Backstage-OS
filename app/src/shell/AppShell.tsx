import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { ContextNotice } from '../components/ContextNotice';
import { Text } from '../components/Text';
import { DemoNote, DemoScopeContext } from '../components/DemoMark';
import { LIVE } from '../live/reads';
import { demoScopeFor } from '../view/demoScope';
import { SessionBar } from './SessionBar';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
// LI-B04: the semantic role layer, for the W03 candidate roles the shell reads. It sets custom properties only, so loading it
// restyles nothing by itself (styles/isolation.test.ts); lens screens import the same sheet (screens/lensStyles.ts).
import '../styles/semantic.css';

/** Skip link, top bar, navigation, the one <main> landmark and the footer. Screens render inside <main>. */
export function AppShell({ children }: { readonly children: ReactNode }) {
  const { copy, shell, route, investigation } = useApp();
  const scope = demoScopeFor(route, investigation.id);
  const [menuOpen, setMenuOpen] = useState(false);

  // Close the narrow-screen menu after any navigation.
  useEffect(() => { setMenuOpen(false); }, [route]);

  // Escape closes the open narrow-screen menu and returns focus to its button, so keyboard focus is never left on a hidden link.
  // A handler that already used the key (a dialog, the evidence drawer) keeps it.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setMenuOpen(false);
      document.querySelector<HTMLButtonElement>('button[aria-controls="sidenav"]')?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <>
      {/* A plain "#main" href would change the hash route, so the skip link moves focus itself. */}
      <a
        className="skip"
        href="#main"
        onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}
      >
        {copy.skip}
      </a>
      <TopBar menuOpen={menuOpen} onMenu={() => setMenuOpen((o) => !o)} />
      <div className="layout">
        <Sidebar open={menuOpen} />
        <main id="main" tabIndex={-1} data-route={route.name}>
          {LIVE && <SessionBar />}
          {LIVE && scope === 'banner' && <DemoNote kind="screen" />}
          <ContextNotice />
          <DemoScopeContext.Provider value={scope}>{children}</DemoScopeContext.Provider>
        </main>
      </div>
      <footer className="foot"><p className="note"><Text s={LIVE ? shell.live.footer : shell.footer} /></p></footer>
    </>
  );
}

import { createContext, useContext } from 'react';
import type { InvestigationData, Lang, Persona } from '../contract/types';
import type { World } from '../contract/world';
import type { Copy } from '../i18n/strings';
import type { ShellCopy } from '../i18n/shell';
import type { ContextRead } from '../nav/context';
import type { Route } from '../nav/routes';

/** App-wide demo state. Persona is a presentation switch only, never authorization (ADR-03). */
export interface AppState {
  readonly persona: Persona;
  readonly lang: Lang;
  /** S1 copy (truth labels, provider names, health words): shared by every screen. */
  readonly copy: Copy;
  readonly shell: ShellCopy;
  readonly route: Route;
  /** The href for the next screen, carrying the view context of the current hash (BACK-124). Every screen link is built with this. */
  readonly carry: (next: Route) => string;
  /** The requested view context as this screen can show it: the parts in effect and the parts it must say are not shown. */
  readonly viewContext: ContextRead;
  /** Persona-projected demo data: a display switch, not authorization. Screens read these, never the fixtures. */
  readonly world: World;
  readonly investigation: InvestigationData;
  readonly setPersona: (p: Persona) => void;
  readonly setLang: (l: Lang) => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp() outside <AppContext.Provider>');
  return ctx;
}

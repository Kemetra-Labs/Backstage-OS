import { useApp } from '../app/AppContext';
import type { ContextKey } from '../nav/context';

/** One line per field, in the order a link names them. */
const ORDER: readonly ContextKey[] = ['product', 'component', 'case', 'evidence', 'at', 'filter'];

/**
 * BACK-124 (LI-B05): says so when part of the requested view (the context in the link) is not shown, instead of dropping it
 * silently. The line for a missing record and for one the viewer may not see is the same, so it never confirms a hidden record.
 * The status region stays mounted and empty when there is nothing to say: a live region that is inserted already filled is often not
 * announced by screen readers, so only its lines come and go.
 */
export function ContextNotice() {
  const { shell, viewContext } = useApp();
  const lines = ORDER.flatMap((key) => {
    const f = viewContext.fallbacks.find((x) => x.key === key);
    return f ? [{ key, text: shell.contextNotice[f.reason][key] }] : [];
  });
  return (
    <div role="status" className="ctx-region" data-testid="context-notice-region">
      {lines.length > 0 && (
        <div className="ctx-notice note" data-testid="context-notice">
          <p><strong>{shell.contextNotice.title}</strong></p>
          <ul>
            {lines.map((l) => <li key={l.key} data-context-key={l.key}>{l.text}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

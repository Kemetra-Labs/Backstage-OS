import { useContext, type ReactNode } from 'react';
import { LIVE } from '../live/reads';
import { DemoMark, DemoScopeContext } from './DemoMark';

interface Props {
  /** Unique id for aria-labelledby. */
  readonly id: string;
  readonly title: ReactNode;
  readonly children: ReactNode;
  readonly level?: 2 | 3;
  readonly tone?: 'default' | 'raised' | 'stage';
  /** Optional quiet controls or a count next to the heading. */
  readonly aside?: ReactNode;
  readonly className?: string;
  readonly testId?: string;
  /** BACK-49: this panel shows what the server read (it carries its own live mark), so live mode does not mark it as demo data. */
  readonly live?: boolean;
}

/** A titled section. One level of surface: panels never nest other panels. */
export function Panel({ id, title, children, level = 2, tone = 'default', aside, className, testId, live = false }: Props) {
  const H = level === 2 ? 'h2' : 'h3';
  // BACK-49: on a screen that mixes fixture and server panels, every panel not marked live says it is demo data (live mode only).
  const scope = useContext(DemoScopeContext);
  const demo = LIVE && !live && scope === 'mixed';
  return (
    <section className={`panel panel-${tone}${className ? ` ${className}` : ''}`} aria-labelledby={id} data-testid={testId}>
      <div className="panel-head">
        <H id={id}>{title}</H>
        {(aside || demo) && <div className="panel-aside">{aside}{demo && <DemoMark />}</div>}
      </div>
      {children}
    </section>
  );
}

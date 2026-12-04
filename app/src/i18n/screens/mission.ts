// Mission Control, first slice: the front page of the experience that holds cases, decisions, governance and the Flight Deck. English
// first, Arabic with the same keys (copy-rules.test.ts). Shared words (open a case, evidence count, agent states, the roster and deck
// view names) come from HOME_COPY and AGENTS_COPY, so a case or an agent is said the same way here as on its own screen. {braces} mark
// a left-to-right isolate. Nothing here is a health claim, and no agent runs anything.
import type { Lang } from '../../contract/types';

export interface MissionCopy {
  readonly lede: string;
  readonly cases: { readonly title: string; readonly note: string; readonly none: string; readonly status: Readonly<Record<'open' | 'monitoring', string>> };
  readonly decisions: {
    readonly title: string;
    readonly note: string;
    readonly none: string;
    readonly classification: Readonly<Record<'proposed' | 'approved', string>>;
    readonly open: (id: string) => string;
  };
  readonly governance: {
    readonly title: string;
    readonly lede: string;
    readonly proposed: string;
    readonly approved: string;
    readonly access: string;
  };
  readonly sources: {
    readonly title: string;
    readonly lede: string;
    readonly total: (n: number) => string;
    readonly none: string;
    readonly table: string;
    readonly observatory: string;
  };
  readonly flightDeck: { readonly title: string; readonly lede: string };
}

const en: MissionCopy = {
  lede: 'Cases, decisions, governance and the Flight Deck in one place. This page groups what those screens already show, from the same data, and adds nothing. Kawalys never decides: a human decides in the external record.',
  cases: { title: 'Cases', note: 'Investigations you can see, in the order of their ids.', none: 'No case is in your view.', status: { open: 'Open', monitoring: 'Monitoring' } },
  decisions: {
    title: 'Decisions',
    note: 'Proposals wait for a human decision in the external record. Kawalys does not make or record it.',
    none: 'No decision is in your view.',
    classification: { proposed: 'Proposed', approved: 'Approved (recorded elsewhere)' },
    open: (id) => `Open decision {${id}}`,
  },
  governance: {
    title: 'Governance',
    lede: 'Kawalys proposes and shows evidence. It does not approve, decide or change anything.',
    proposed: 'Proposed',
    approved: 'Approved, recorded elsewhere',
    access: 'What Kawalys can read, and the access log',
  },
  sources: {
    title: 'Sources and trust',
    lede: 'How far the sources behind these views can be trusted, one word per reading. Each product and source is counted once, in one word, and no word is merged into another. Demo readings are marked as demo and never counted as verified. This is not live telemetry.',
    total: (n) => `Readings counted: {${n}}`,
    none: 'No source reading is in your view.',
    table: 'Open the source tables',
    observatory: 'Open the Source Observatory',
  },
  flightDeck: { title: 'Flight Deck', lede: 'Simulated agents and their oversight records. No live agent execution exists in this version.' },
};

const ar: MissionCopy = {
  lede: 'الحالات والقرارات والحوكمة ولوحة القيادة في مكان واحد. تجمع هذه الصفحة ما تعرضه تلك الشاشات أصلًا، من البيانات نفسها، ولا تضيف شيئًا. {Kawalys} لا يقرر: القرار يتخذه إنسان في السجل الخارجي.',
  cases: { title: 'الحالات', note: 'التحقيقات التي يمكنك رؤيتها، بترتيب معرّفاتها.', none: 'لا توجد حالة ضمن نطاق رؤيتك.', status: { open: 'مفتوحة', monitoring: 'قيد المراقبة' } },
  decisions: {
    title: 'القرارات',
    note: 'المقترحات تنتظر قرارًا بشريًا في السجل الخارجي. {Kawalys} لا يتخذه ولا يسجله.',
    none: 'لا يوجد قرار ضمن نطاق رؤيتك.',
    classification: { proposed: 'مقترح', approved: 'موافَق عليه (مسجّل في مكان آخر)' },
    open: (id) => `فتح القرار {${id}}`,
  },
  governance: {
    title: 'الحوكمة',
    lede: '{Kawalys} يقترح ويعرض الأدلة. لا يوافق ولا يقرر ولا يغيّر أي شيء.',
    proposed: 'مقترحة',
    approved: 'موافَق عليها ومسجّلة في مكان آخر',
    access: 'ما يقرؤه {Kawalys} وسجل الوصول',
  },
  sources: {
    title: 'المصادر والثقة',
    lede: 'إلى أي مدى يمكن الوثوق بالمصادر التي تقف خلف هذه العروض، بكلمة واحدة لكل قراءة. تُحتسب كل قراءة لمنتج ومصدر مرة واحدة، بكلمة واحدة، ولا تُدمج أي كلمة في أخرى. القراءات التجريبية موسومة بأنها تجريبية ولا تُحتسب أبدًا على أنها متحقَّق منها. هذه ليست قياسات حية.',
    total: (n) => `القراءات المحتسبة: {${n}}`,
    none: 'لا توجد قراءة لمصدر ضمن نطاق رؤيتك.',
    table: 'فتح جداول المصادر',
    observatory: 'فتح مرصد المصادر',
  },
  flightDeck: { title: 'لوحة القيادة', lede: 'وكلاء محاكاة وسجلات الإشراف عليهم. لا يوجد تنفيذ حي للوكلاء في هذا الإصدار.' },
};

export const MISSION_COPY: Readonly<Record<Lang, MissionCopy>> = { en, ar };

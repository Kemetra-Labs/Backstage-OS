// BACK-183 (DIFF-03) "What Kawalys can read" copy. {braces} isolate left-to-right tokens; Latin digits in both languages.
// The page is read-only: no control here has an action label. Each string is one [English, Arabic] pair, so the two
// languages cannot drift apart in shape; ACCESS_COPY picks one side per language.
import type { Lang } from '../../contract/types';
import type { CapabilityCode, ReadState, ReadVia } from '../../view/accessView';

export interface AccessCopy {
  readonly title: string;
  readonly lede: string;
  readonly marker: string;
  readonly live: { readonly lede: string };
  readonly restricted: { readonly title: string; readonly body: string };
  readonly invalid: { readonly title: string; readonly body: string };
  readonly permissions: {
    readonly title: string;
    readonly lede: string;
    readonly readOnly: string;
  };
  readonly capability: Readonly<Record<CapabilityCode, string>>;
  readonly sources: {
    readonly title: string;
    readonly lede: string;
    readonly caption: string;
    readonly project: string;
    readonly source: string;
    readonly grant: string;
    readonly config: string;
    readonly read: string;
    readonly none: string;
    readonly capped: string;
    readonly restrictedClass: string;
    readonly projectHidden: string;
  };
  readonly grant: { readonly active: string; readonly revoked: string; readonly revokedNote: string };
  readonly approved: { readonly yes: string; readonly no: string };
  readonly state: Readonly<Record<ReadState, string>>;
  /** The latest read happened and its result is unknown (state unknown with a read time): not the same as never read. */
  readonly readUnknown: string;
  readonly log: {
    readonly title: string;
    readonly lede: string;
    readonly caption: string;
    readonly when: string;
    readonly who: string;
    readonly what: string;
    readonly how: string;
    readonly request: string;
    readonly you: string;
    readonly someoneElse: string;
    readonly none: string;
    readonly capped: string;
    readonly unread: { readonly title: string; readonly body: string };
  };
  readonly via: Readonly<Record<ReadVia, string>>;
}

type Pair = readonly [en: string, ar: string];
type Pairs<T> = { readonly [K in keyof T]: T[K] extends string ? Pair : Pairs<T[K]> };

const PAIRS: Pairs<AccessCopy> = {
  title: ['What {Kawalys} can read', 'ما يستطيع {Kawalys} قراءته'],
  lede: [
    'Every source {Kawalys} holds a read-only grant for, what your role allows, and who opened which evidence and when. Generated from the configuration, not written by hand.',
    'كل مصدر يملك {Kawalys} إذن قراءة فقط له، وما يسمح به دورك، ومن فتح أي دليل ومتى. مولَّد من الإعدادات، وليس مكتوبًا يدويًا.',
  ],
  marker: [
    'Demo data: a synthetic server answer, not live telemetry. Read from a committed file; nothing is requested.',
    'بيانات تجريبية: إجابة خادم اصطناعية، وليست قياسًا حيًا. تُقرأ من ملف محفوظ في المستودع، ولا يُرسل أي طلب.',
  ],
  live: {
    lede: [
      'Read from the {Kawalys} server for your session: your grants, your role, and the reads of evidence you can see now.',
      'مقروء من خادم {Kawalys} لجلستك: أذوناتك ودورك وقراءات الأدلة التي يمكنك رؤيتها الآن.',
    ],
  },
  restricted: {
    title: ['Owner only', 'للمالك فقط'],
    body: [
      'Only the workspace owner sees what {Kawalys} can read and the evidence access log.',
      'لا يرى ما يستطيع {Kawalys} قراءته وسجل الوصول إلى الأدلة إلا مالك مساحة العمل.',
    ],
  },
  invalid: {
    title: ['Permissions could not be read', 'تعذرت قراءة الأذونات'],
    body: [
      'The answer did not match the expected form, so nothing is shown rather than a guess.',
      'لم تطابق الإجابة الشكل المتوقع، لذا لا يُعرض شيء بدلًا من التخمين.',
    ],
  },
  permissions: {
    title: ['What your role allows', 'ما يسمح به دورك'],
    lede: [
      'From the server’s capability list for your role. A persona switch never adds to it.',
      'من قائمة صلاحيات دورك على الخادم. تبديل الدور التجريبي لا يضيف إليها شيئًا.',
    ],
    readOnly: [
      'Every connected source is read-only: {Kawalys} never writes to GitHub, Jira or Confluence.',
      'كل مصدر متصل للقراءة فقط: لا يكتب {Kawalys} أبدًا إلى {GitHub} أو {Jira} أو {Confluence}.',
    ],
  },
  capability: {
    'evidence.read': ['Read evidence from granted sources', 'قراءة الأدلة من المصادر المأذونة'],
    'evidence.ingest': ['Store new readings (server connectors only)', 'حفظ قراءات جديدة (موصلات الخادم فقط)'],
    'decision.create': ['Record a decision', 'تسجيل قرار'],
    'note.create': ['Write a note citing evidence', 'كتابة ملاحظة تستشهد بدليل'],
    'source.connect': ['Connect an approved source', 'ربط مصدر معتمد'],
    'source.disconnect': ['Revoke a source grant', 'سحب إذن مصدر'],
    'audit.read': ['Read the audit and access log', 'قراءة سجل التدقيق والوصول'],
    'investigation.create': ['Open an investigation', 'فتح تحقيق'],
  },
  sources: {
    title: ['Sources Kawalys can read', 'المصادر التي يستطيع النظام قراءتها'],
    lede: [
      'One row per source you hold or held a grant on. A revoked grant stays listed, said plainly, with nothing read from it.',
      'صف لكل مصدر لديك أو كان لديك إذن عليه. يبقى الإذن المسحوب مدرجًا وموضّحًا، دون أي قراءة منه.',
    ],
    caption: ['Source grants and the latest read', 'أذونات المصادر وآخر قراءة'],
    project: ['Project', 'المشروع'],
    source: ['Source', 'المصدر'],
    grant: ['Grant', 'الإذن'],
    config: ['Approved in configuration', 'معتمد في الإعدادات'],
    read: ['Latest read', 'آخر قراءة'],
    none: ['No source grant: {Kawalys} reads nothing for you.', 'لا يوجد إذن مصدر: لا يقرأ {Kawalys} شيئًا لك.'],
    capped: ['More grants exist than this page shows.', 'توجد أذونات أكثر مما تعرضه هذه الصفحة.'],
    restrictedClass: ['Restricted', 'مقيّد'],
    projectHidden: ['Project no longer visible to you', 'مشروع لم يعد مرئيًا لك'],
  },
  grant: {
    active: ['Active', 'نشط'],
    revoked: ['Revoked', 'مسحوب'],
    revokedNote: ['Not read since the grant was revoked.', 'لم يُقرأ منذ سحب الإذن.'],
  },
  approved: { yes: ['Yes', 'نعم'], no: ['No', 'لا'] },
  state: {
    ok: ['Read', 'مقروء'],
    stale: ['Stale', 'قديم'],
    unknown: ['Not read yet', 'لم يُقرأ بعد'],
    denied: ['Access denied', 'الوصول مرفوض'],
    error: ['Read failed', 'فشلت القراءة'],
  },
  readUnknown: ['Read, result unknown', 'قُرئ، والنتيجة غير معروفة'],
  log: {
    title: ['Evidence access log', 'سجل الوصول إلى الأدلة'],
    lede: [
      'Who opened which evidence, when and how. The log stores the record’s reference only, never its content, and it cannot be edited or deleted. Entries about evidence you cannot see now are not shown.',
      'من فتح أي دليل، ومتى، وكيف. يحفظ السجل مرجع السجل فقط، لا محتواه أبدًا، ولا يمكن تعديله أو حذفه. لا تُعرض القيود الخاصة بأدلة لا يمكنك رؤيتها الآن.',
    ],
    caption: ['Evidence reads, newest first', 'قراءات الأدلة، الأحدث أولًا'],
    when: ['When', 'متى'],
    who: ['Who', 'من'],
    what: ['Evidence', 'الدليل'],
    how: ['How', 'كيف'],
    request: ['Request', 'الطلب'],
    you: ['You', 'أنت'],
    someoneElse: ['Another member', 'عضو آخر'],
    none: ['No evidence read is recorded yet.', 'لم تُسجَّل أي قراءة لدليل بعد.'],
    capped: ['Older reads exist and are not shown here.', 'توجد قراءات أقدم لا تُعرض هنا.'],
    unread: {
      title: ['Log not read', 'لم يُقرأ السجل'],
      body: ['The access log could not be read, so it is not shown. It is not empty.', 'تعذرت قراءة سجل الوصول، لذا لا يُعرض. وهو ليس فارغًا.'],
    },
  },
  via: {
    list: ['Evidence list', 'قائمة الأدلة'],
    get: ['Opened one record', 'فتح سجل واحد'],
    decisions: ['Decision list', 'قائمة القرارات'],
    investigation: ['Investigation Room', 'غرفة التحقيق'],
    portfolio: ['Portfolio items', 'عناصر المحفظة'],
    search: ['Cognitive core search', 'بحث النواة المعرفية'],
  },
};

/** One side of a pair tree: index 0 is English, 1 is Arabic. */
function side<T>(node: Pairs<T>, i: 0 | 1): T {
  return Object.fromEntries(
    Object.entries(node).map(([k, v]) => [k, Array.isArray(v) ? (v as unknown as Pair)[i] : side(v as Pairs<unknown>, i)]),
  ) as T;
}

export const ACCESS_COPY: Readonly<Record<Lang, AccessCopy>> = { en: side(PAIRS, 0), ar: side(PAIRS, 1) };

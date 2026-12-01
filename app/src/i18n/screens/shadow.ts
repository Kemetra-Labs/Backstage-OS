// COG-07 shadow view copy (BACK-110). {braces} isolate left-to-right tokens; Latin digits in both languages.
// The view is read-only: no control here has an action label. Each string is one [English, Arabic] pair, so the
// two languages cannot drift apart in shape; SHADOW_COPY picks one side per language.
import type { Lang } from '../../contract/types';
import type { UnverifiedLifecycle } from '../../view/planExplain';
import type { DependencyOutcome, HitStatus, PlanKind, PlanRefusal, ReasoningKind, SearchOutcome, TaskState } from '../../view/shadowView';

/**
 * BACK-165 T1 templates: one sentence per line of `explainTask` (view/planExplain.ts). Fixed wording, no model. Keys arrive
 * already checked as plain Jira keys and are isolated in {braces}. No template calls an unverified fact ready, done or healthy.
 */
export interface ExplainCopy {
  readonly heading: string;
  readonly source: (version: string) => string;
  readonly unavailable: string;
  readonly done: (key: string) => string;
  readonly lifecycle: Readonly<Record<UnverifiedLifecycle, (key: string) => string>>;
  readonly notRead: (key: string) => string;
  readonly readyNoBlockers: (key: string) => string;
  readonly readyAllDone: (key: string) => string;
  readonly blocked: (key: string) => string;
  readonly unverified: (key: string) => string;
  readonly depSatisfied: (dep: string) => string;
  readonly depUnsatisfied: (dep: string, key: string) => string;
  readonly depUnknown: (dep: string) => string;
}

export interface ShadowCopy {
  readonly title: string;
  readonly lede: string;
  readonly marker: string;
  readonly versions: (memory: string, retrieval: string, reasoning: string) => string;
  /** BACK-165 T1: the templated "why this state" explanation under each live plan task. */
  readonly explain: ExplainCopy;
  readonly search: {
    readonly title: string;
    readonly caption: string;
    readonly query: string;
    readonly outcome: string;
    readonly result: string;
    readonly status: string;
    readonly matchedBy: string;
    readonly none: string;
  };
  readonly outcomes: Readonly<Record<SearchOutcome, string>>;
  readonly statuses: Readonly<Record<HitStatus, string>>;
  readonly reasoning: {
    readonly title: string;
    readonly caption: string;
    readonly task: string;
    readonly item: string;
    readonly state: string;
    readonly reasons: string;
    readonly notVisible: string;
    readonly approvalNote: string;
  };
  readonly kinds: Readonly<Record<ReasoningKind, string>>;
  readonly states: Readonly<Record<TaskState, string>>;
  readonly invalid: { readonly title: string; readonly body: string };
  /** Live mode (owner decision 2026-11-27): search, and since BACK-156 C4 the live plan, for the project in the address. */
  readonly live: {
    readonly lede: string;
    readonly noProject: { readonly title: string; readonly body: string };
    readonly noQuery: { readonly title: string; readonly body: string };
    readonly plan: {
      readonly title: string;
      readonly caption: string;
      readonly scope: string;
      readonly noScope: { readonly title: string; readonly body: string };
      readonly incomplete: string;
      readonly next: string;
      readonly noNext: string;
      readonly parallel: string;
      readonly blockedBy: string;
      readonly why: string;
      readonly notRead: string;
      readonly noBlockers: string;
      readonly mentions: string;
      readonly invalid: { readonly title: string; readonly body: string };
      readonly kinds: Readonly<Record<PlanKind, string>>;
      readonly refusals: Readonly<Record<PlanRefusal, string>>;
      readonly outcomes: Readonly<Record<DependencyOutcome, string>>;
    };
  };
}

type Pair = readonly [en: string, ar: string];
type Pairs<T> = { readonly [K in keyof T]: T[K] extends string ? Pair : Pairs<T[K]> };

const PAIRS: Pairs<Omit<ShadowCopy, 'versions' | 'explain'>> = {
  title: ['Cognitive core (shadow)', 'النواة المعرفية (عرض ظلّي)'],
  lede: [
    'What the search and reasoning engine returns for a synthetic set of items. It is shown for review only and changes nothing.',
    'ما يعيده محرك البحث والاستدلال لمجموعة اصطناعية من العناصر. يُعرض للمراجعة فقط ولا يغيّر شيئًا.',
  ],
  marker: [
    'Shadow output: synthetic, not live telemetry. Read from a committed file; nothing is requested.',
    'مخرجات ظلّية: اصطناعية، وليست قياسًا حيًا. تُقرأ من ملف محفوظ في المستودع، ولا يُرسل أي طلب.',
  ],
  search: {
    title: ['Search', 'البحث'],
    caption: ['Search results for sample queries', 'نتائج البحث لاستعلامات نموذجية'],
    query: ['Query', 'الاستعلام'],
    outcome: ['Outcome', 'النتيجة'],
    result: ['Result', 'العنصر'],
    status: ['Evidence', 'الدليل'],
    matchedBy: ['Matched by', 'طريقة المطابقة'],
    none: ['Nothing matched.', 'لم يطابق أي عنصر.'],
  },
  outcomes: {
    match: ['One match', 'تطابق واحد'],
    ambiguous: ['Several matches', 'عدة تطابقات'],
    'no-match': ['No match', 'لا تطابق'],
    'invalid-query': ['Query refused', 'استعلام مرفوض'],
  },
  statuses: {
    verified: ['Verified', 'متحقق منه'],
    stale: ['Stale', 'قديم'],
    unknown: ['Unknown', 'غير معروف'],
    conflict: ['Conflicting', 'متعارض'],
    'insufficient-history': ['Not enough history', 'سجل غير كافٍ'],
    'no-value': ['No value', 'بلا قيمة'],
  },
  reasoning: {
    title: ['Next task', 'المهمة التالية'],
    caption: ['Task readiness for a sample plan', 'جاهزية المهام لخطة نموذجية'],
    task: ['Task', 'المهمة'],
    item: ['Item', 'العنصر'],
    state: ['State', 'الحالة'],
    reasons: ['Why', 'السبب'],
    notVisible: ['Not visible', 'غير مرئي'],
    approvalNote: [
      'An approval is never treated as given here, so a task that needs one is never ready.',
      'لا تُعدّ أي موافقة ممنوحة هنا، لذا لا تكون المهمة التي تحتاج موافقة جاهزة أبدًا.',
    ],
  },
  kinds: {
    recommended: ['A task is recommended.', 'هناك مهمة موصى بها.'],
    'no-ready-task': ['No task is ready.', 'لا توجد مهمة جاهزة.'],
    'insufficient-evidence': ['Not enough verified evidence to recommend a task.', 'لا توجد أدلة متحقق منها كافية للتوصية بمهمة.'],
    'invalid-input': ['The plan was refused as invalid.', 'رُفضت الخطة لأنها غير صالحة.'],
  },
  states: {
    done: ['Done', 'منجزة'],
    ready: ['Ready', 'جاهزة'],
    blocked: ['Blocked', 'متوقفة'],
    unknown: ['Unknown', 'غير معروفة'],
  },
  live: {
    lede: [
      'What search and the task plan return for this project, read from the Kawalys server for the queries and the Jira project in the address. Read only; it changes nothing.',
      'ما يعيده البحث وخطة المهام لهذا المشروع، مقروءًا من الخادم للاستعلامات ومشروع {Jira} الواردة في العنوان. قراءة فقط، ولا يغيّر شيئًا.',
    ],
    noProject: {
      title: ['No project chosen', 'لم يُختر مشروع'],
      body: ['Add {?project=<project id>} to the address to search a project you can see.', 'أضف {?project=<project id>} إلى العنوان للبحث في مشروع يمكنك رؤيته.'],
    },
    noQuery: {
      title: ['No query given', 'لم يُحدَّد استعلام'],
      body: ['Add one or more {?q=<words>} to the address, up to five.', 'أضف استعلامًا واحدًا أو أكثر بصيغة {?q=<words>} إلى العنوان، حتى خمسة.'],
    },
    plan: {
      title: ['Next task (live)', 'المهمة التالية (مباشر)'],
      caption: ['Task readiness from declared Jira Blocks links', 'جاهزية المهام من روابط {Jira} المعلنة من نوع {Blocks}'],
      scope: ['Jira project', 'مشروع {Jira}'],
      noScope: {
        title: ['No plan scope chosen', 'لم يُختر نطاق للخطة'],
        body: ['Add {?scope=<Jira project key>} to the address, for example {?scope=BACK}.', 'أضف {?scope=<Jira project key>} إلى العنوان، مثل {?scope=BACK}.'],
      },
      incomplete: [
        'May be incomplete: the Jira connector reads only the 20 most recently updated issues of a project, so an open issue can be missing here.',
        'قد تكون الخطة ناقصة: يقرأ موصّل {Jira} آخر 20 مسألة محدَّثة فقط في المشروع، لذا قد تغيب هنا مسألة مفتوحة.',
      ],
      next: ['Next safe task', 'المهمة الآمنة التالية'],
      noNext: ['No next safe task.', 'لا توجد مهمة آمنة تالية.'],
      parallel: ['Ready, and none waits on another by a declared link', 'جاهزة، ولا تنتظر أيٌّ منها غيرها برابط معلن'],
      blockedBy: ['Blocked by', 'محجوبة بـ'],
      why: ['Why', 'السبب'],
      notRead: ['Blockers not read yet, so the task is not ready.', 'لم تُقرأ العوائق بعد، لذا المهمة ليست جاهزة.'],
      noBlockers: ['No declared blockers', 'لا عوائق معلنة'],
      mentions: ['Mentioned by', 'مذكورة في'],
      invalid: {
        title: ['Live plan unavailable', 'الخطة المباشرة غير متاحة'],
        body: ['The server answer could not be read as a plan, so nothing is shown.', 'تعذرت قراءة رد الخادم كخطة، لذا لا يُعرض شيء.'],
      },
      kinds: {
        recommended: ['A task is ready to start.', 'هناك مهمة جاهزة للبدء.'],
        'no-ready-task': ['No task is ready: every open task is blocked.', 'لا توجد مهمة جاهزة: كل مهمة مفتوحة محجوبة.'],
        'insufficient-evidence': ['Not enough verified evidence to name a next task.', 'لا توجد أدلة متحقق منها كافية لتسمية مهمة تالية.'],
        refused: ['The plan was refused.', 'رُفضت الخطة.'],
        'scope-too-large': ['The scope is too large to answer completely, so no answer is given.', 'النطاق أكبر من أن يُجاب عنه كاملًا، لذا لا تُعطى إجابة.'],
        unavailable: ['The plan is unavailable: the independent check did not confirm it.', 'الخطة غير متاحة: لم يؤكدها الفحص المستقل.'],
      },
      refusals: {
        'invalid-scope': ['The project key is not valid.', 'مفتاح المشروع غير صالح.'],
        'duplicate-key': ['One issue key appears in two sources.', 'مفتاح مسألة واحد يظهر في مصدرين.'],
        cycle: ['The declared links form a cycle.', 'الروابط المعلنة تشكّل حلقة.'],
        'invalid-spec': ['The plan could not be built from the evidence.', 'تعذر بناء الخطة من الأدلة.'],
        'too-many-tasks': ['More than 50 open tasks.', 'أكثر من 50 مهمة مفتوحة.'],
        'too-many-blockers': ['An issue declares more than 20 blockers.', 'إحدى المسائل تعلن أكثر من 20 عائقًا.'],
        'validator-rejected': ['The independent check rejected the result.', 'رفض الفحص المستقل النتيجة.'],
      },
      outcomes: {
        satisfied: ['done', 'منجزة'],
        unsatisfied: ['not done', 'غير منجزة'],
        unknown: ['unknown', 'غير معروفة'],
      },
    },
  },
  invalid: {
    title: ['Shadow output unavailable', 'المخرجات الظلّية غير متاحة'],
    body: [
      'The shadow output could not be read or was not confirmed by the independent check, so nothing is shown.',
      'تعذرت قراءة المخرجات الظلّية أو لم يؤكدها الفحص المستقل، لذا لا يُعرض شيء.',
    ],
  },
};

/** One side of a pair tree: index 0 is English, 1 is Arabic. */
function side<T>(node: Pairs<T>, i: 0 | 1): T {
  return Object.fromEntries(
    Object.entries(node).map(([k, v]) => [k, Array.isArray(v) ? (v as unknown as Pair)[i] : side(v as Pairs<unknown>, i)]),
  ) as T;
}

const VERSIONS: Readonly<Record<Lang, ShadowCopy['versions']>> = {
  en: (m, r, q) => `Policies: {${m}}, {${r}}, {${q}}`,
  ar: (m, r, q) => `السياسات: {${m}}، {${r}}، {${q}}`,
};

const EXPLAIN: Readonly<Record<Lang, ExplainCopy>> = {
  en: {
    heading: 'Why this state',
    source: (v) => `Fixed wording ({${v}}) built only from the plan answer above. No AI model is used.`,
    unavailable: 'No explanation: this answer does not match a known pattern, so nothing is guessed.',
    done: (k) => `{${k}} is done: its Jira status is verified as complete.`,
    lifecycle: {
      stale: (k) => `{${k}} is unknown: the last Jira reading of it is stale, so its status is not trusted.`,
      conflict: (k) => `{${k}} is unknown: the Jira readings of it disagree.`,
      'insufficient-history': (k) => `{${k}} is unknown: not enough of its history has been read.`,
      'no-value': (k) => `{${k}} is unknown: its Jira status has a value the plan cannot use.`,
      unread: (k) => `{${k}} is unknown: its Jira status could not be read.`,
    },
    notRead: (k) => `{${k}} is open, but its blockers have not been read yet, so it is not ready.`,
    readyNoBlockers: (k) => `{${k}} is ready: it is open and declares no blockers.`,
    readyAllDone: (k) => `{${k}} is ready: it is open and every declared blocker is verified done.`,
    blocked: (k) => `{${k}} is blocked: it is open and waits on at least one blocker that is not done.`,
    unverified: (k) => `{${k}} is not ready: it is open, but at least one blocker could not be verified.`,
    depSatisfied: (d) => `{${d}} is verified done.`,
    depUnsatisfied: (d, k) => `{${d}} is not done, so it blocks {${k}}.`,
    depUnknown: (d) => `{${d}} could not be verified (missing, hidden, stale or unreadable), so it is not counted as done.`,
  },
  ar: {
    heading: 'لماذا هذه الحالة',
    source: (v) => `صياغة ثابتة ({${v}}) مبنية فقط على إجابة الخطة أعلاه، دون أي نموذج ذكاء اصطناعي.`,
    unavailable: 'لا يوجد تفسير: هذه الإجابة لا تطابق نمطًا معروفًا، لذا لا يُخمَّن شيء.',
    done: (k) => `{${k}} منجزة: حالتها في {Jira} متحقق منها كمكتملة.`,
    lifecycle: {
      stale: (k) => `حالة {${k}} غير معروفة: آخر قراءة لها من {Jira} قديمة، لذا لا يُعتمد على حالتها.`,
      conflict: (k) => `حالة {${k}} غير معروفة: قراءات {Jira} لها متعارضة.`,
      'insufficient-history': (k) => `حالة {${k}} غير معروفة: لم يُقرأ ما يكفي من سجلها.`,
      'no-value': (k) => `حالة {${k}} غير معروفة: لحالتها في {Jira} قيمة لا تستطيع الخطة استخدامها.`,
      unread: (k) => `حالة {${k}} غير معروفة: تعذرت قراءة حالتها في {Jira}.`,
    },
    notRead: (k) => `{${k}} مفتوحة، لكن عوائقها لم تُقرأ بعد، لذا ليست جاهزة.`,
    readyNoBlockers: (k) => `{${k}} جاهزة: مفتوحة ولا تعلن أي عائق.`,
    readyAllDone: (k) => `{${k}} جاهزة: مفتوحة وكل عائق معلن متحقق من إنجازه.`,
    blocked: (k) => `{${k}} محجوبة: مفتوحة وتنتظر عائقًا واحدًا على الأقل غير منجز.`,
    unverified: (k) => `{${k}} ليست جاهزة: مفتوحة، لكن تعذر التحقق من عائق واحد على الأقل.`,
    depSatisfied: (d) => `{${d}} متحقق من إنجازها.`,
    depUnsatisfied: (d, k) => `{${d}} غير منجزة، لذا تحجب {${k}}.`,
    depUnknown: (d) => `تعذر التحقق من {${d}} (مفقودة أو مخفية أو قديمة أو غير مقروءة)، لذا لا تُحسب منجزة.`,
  },
};

/** One language, with `versions` and `explain` kept in their place in the interface order. */
const copyIn = (i: 0 | 1, lang: Lang): ShadowCopy => {
  const { title, lede, marker, ...rest } = side(PAIRS, i);
  return { title, lede, marker, versions: VERSIONS[lang], explain: EXPLAIN[lang], ...rest };
};

export const SHADOW_COPY: Readonly<Record<Lang, ShadowCopy>> = { en: copyIn(0, 'en'), ar: copyIn(1, 'ar') };

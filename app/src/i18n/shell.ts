// Shell and shared-component copy (BACK-10). Screen copy lives in i18n/screens/<screen>.ts.
// Same rules as strings.ts: {braces} isolate left-to-right tokens; Latin digits in both languages.
import type { Lang } from '../contract/types';
import type { EdgeKind, Severity } from '../contract/world';
import type { ContextKey } from '../nav/context';

export type StateKind = 'loading' | 'empty' | 'error' | 'restricted' | 'unavailable' | 'not_configured' | 'unknown';
/** The live states a panel can show instead of data (BACK-51 P1); live/reads.ts LiveFailure plus loading. */
export type LiveStateKey = 'loading' | 'not_found' | 'notChosen' | 'unavailable' | 'invalid' | 'rate_limited' | 'error' | 'locked';
export type NavKey = 'home' | 'portfolio' | 'city' | 'mission' | 'map' | 'project' | 'investigation' | 'review' | 'decisions' | 'agents' | 'sources' | 'access' | 'deployments';
/** LI-B04: the headed groups of the main navigation, named after the ratified experiences each entry moves into (Master Pack R1 §1). */
export type NavGroup = 'overview' | 'workspace' | 'mission' | 'observatory';

export interface ShellCopy {
  readonly nav: Readonly<Record<NavKey, string>>;
  readonly navLabel: string;
  readonly navGroups: Readonly<Record<NavGroup, string>>;
  readonly projectsLabel: string;
  readonly menu: string;
  readonly search: {
    readonly label: string;
    readonly placeholder: string;
    readonly results: (n: number) => string;
    readonly none: string;
    readonly kind: Readonly<Record<'project' | 'component' | 'investigation' | 'evidence' | 'decision' | 'workItem', string>>;
  };
  readonly states: Readonly<Record<StateKind, { readonly title: string; readonly body: string }>>;
  readonly triad: {
    readonly connectivity: string; readonly freshness: string; readonly health: string;
    /** BACK-181: where the verdict was read from, its confidence, and the word for "nothing was read". */
    readonly source: string; readonly basis: string; readonly notRead: string;
  };
  readonly edge: Readonly<Record<EdgeKind, string>>;
  readonly edgeNote: Readonly<Record<EdgeKind, string>>;
  readonly severity: Readonly<Record<Severity, string>>;
  readonly map: {
    readonly legend: string;
    readonly tableCaption: string;
    readonly from: string;
    readonly to: string;
    readonly kind: string;
    readonly basis: string;
    readonly noBasis: string;
    /** Note shown on the map when N links have an endpoint that is not a node (not drawn). */
    readonly undrawn: (n: number) => string;
    readonly direction: string;
    readonly selected: string;
  };
  readonly timeline: string;
  readonly back: string;
  readonly notFound: { readonly title: string; readonly body: string; readonly home: string };
  /**
   * BACK-124 (LI-B05): what the host says when part of the view requested in a link is not shown. `invalid`: the part could not be
   * used (malformed, repeated or contradicted by the screen's path). `unavailable`: it is not available to this viewer here, which
   * deliberately covers both "does not exist" and "not permitted".
   */
  readonly contextNotice: {
    readonly title: string;
    readonly invalid: Readonly<Record<ContextKey, string>>;
    readonly unavailable: Readonly<Record<ContextKey, string>>;
  };
  /**
   * Live mode (BACK-51 P1, VITE_KAWALYS_LIVE=1): where the data came from, and every state a live panel shows instead of data.
   * Never the default `states` copy, which speaks of demo data. not_found covers 401 too: the server makes them identical.
   */
  readonly live: {
    readonly source: string;
    /**
     * BACK-49: live mode never lets a fixture read as real. `screen`/`room` are the sentences beside the demo marker (the screen is
     * all fixture / the room is fixture except its server panel); `projects` labels the fixture project list in the sidebar.
     */
    readonly demo: { readonly screen: string; readonly room: string; readonly projects: string };
    /** BACK-49: the top-bar source strip of a live build: only what the server has read, never a fixture state. */
    readonly strip: { readonly label: string; readonly notConnected: string; readonly reading: string };
    /** The footer of a live build: says which panels read the server, never that nothing is live. */
    readonly footer: string;
    /** Shown when no case was named in the address and the newest visible one is open (owner decision 2026-11-26). */
    readonly newest: string;
    readonly states: Readonly<Record<LiveStateKey, { readonly title: string; readonly body: string }>>;
    /**
     * The session (BACK-51 P2): signed in only from the server's answer, never the subject id. Signed out and ended link to the
     * sign-in page (new tab, so this page and any unsent draft stay loaded) and offer to check again.
     */
    readonly session: {
      readonly label: string;
      readonly checking: { readonly title: string; readonly body: string };
      readonly signedIn: string;
      readonly signOut: string;
      readonly signOutFailed: { readonly title: string; readonly body: string };
      readonly signedOut: { readonly title: string; readonly body: string };
      readonly ended: { readonly title: string; readonly body: string };
      readonly unavailable: { readonly title: string; readonly body: string };
      readonly error: { readonly title: string; readonly body: string };
      /** BACK-224: the first check was rate limited (429): the state is unknown and the owner chooses Check again. */
      readonly rateLimited: { readonly title: string; readonly body: string };
      readonly signIn: string;
      readonly checkAgain: string;
      /** BACK-127: the locked notice (the session was signed in and cannot be confirmed, or a sign-out did not reach the server). */
      readonly locked: { readonly body: string; readonly signOutBody: string; readonly signIn: string; readonly retrySignOut: string };
    };
    /**
     * The sign-in page (D3(a)). The messages are neutral on purpose: refused names no cause (a wrong account, an expired link and a
     * rate limit read the same); only an unreachable server is told apart, so the owner knows to try again.
     */
    readonly signIn: {
      readonly title: string;
      readonly working: string;
      readonly refused: { readonly title: string; readonly body: string };
      readonly unavailable: { readonly title: string; readonly body: string };
      readonly unconfigured: { readonly title: string; readonly body: string };
      readonly retry: string;
      readonly back: string;
    };
  };
  readonly footer: string;
  /** Label for the top-bar source strip, which shows one product's sources (the S1 investigation's), not the whole workspace. */
  readonly sourcesFor: (product: string) => string;
}

const en: ShellCopy = {
  nav: {
    home: 'Command Home',
    portfolio: 'Portfolio',
    city: 'Living City',
    mission: 'Mission overview',
    map: 'Mission Map',
    project: 'Project Intelligence',
    investigation: 'Investigation Room',
    review: 'Code Review Room',
    decisions: 'Decision Inbox',
    agents: 'Agent activity (demo)',
    sources: 'Source health (demo)',
    access: 'What Kawalys can read',
    deployments: 'Deployment registry (demo)',
  },
  navLabel: 'Main',
  navGroups: { overview: 'Overview', workspace: 'Product Workspace', mission: 'Mission Control', observatory: 'Observatory' },
  projectsLabel: 'Projects',
  menu: 'Menu',
  search: {
    label: 'Search demo data',
    placeholder: 'Id, product or component',
    results: (n) => (n === 1 ? '1 result' : `${n} results`),
    none: 'No match in the demo data.',
    kind: { project: 'Product', component: 'Component', investigation: 'Investigation', evidence: 'Evidence', decision: 'Decision', workItem: 'Work item' },
  },
  states: {
    loading: { title: 'Loading demo data', body: 'Reading the synthetic fixture.' },
    empty: { title: 'Nothing here yet', body: 'No items exist for this view in the demo data.' },
    error: { title: 'Could not show this view', body: 'Something in the demo data is missing or malformed.' },
    restricted: { title: 'Restricted to Technical', body: 'This persona does not see the detail. It exists, and it is not counted as zero.' },
    unavailable: { title: 'Source unavailable', body: 'The last read failed. Older data is shown as stale, never as current.' },
    not_configured: { title: 'Source not set up', body: 'Nothing has been read, so health is unknown, not healthy.' },
    unknown: { title: 'Unknown', body: 'There is no evidence either way.' },
  },
  triad: { connectivity: 'Source', freshness: 'Freshness', health: 'Health', source: 'Read from', basis: 'Confidence', notRead: 'Not read' },
  edge: { authored: 'Declared', provisional: 'Provisional', hypothesis: 'Suspected' },
  edgeNote: {
    authored: 'declared in a catalog',
    provisional: 'mapped by a rule, not confirmed',
    hypothesis: 'suspected only, no evidence',
  },
  severity: { high: 'High', medium: 'Medium', low: 'Low' },
  map: {
    legend: 'Map legend',
    tableCaption: 'Dependencies as a table',
    from: 'From',
    to: 'To',
    kind: 'Link',
    basis: 'Basis',
    noBasis: 'no evidence',
    undrawn: (n) => `${n === 1 ? '1 link' : `${n} links`} not drawn on the map — see the table`,
    direction: 'Data flows left to right in both languages.',
    selected: 'selected',
  },
  timeline: 'Timeline',
  back: 'Back',
  notFound: { title: 'Page not found', body: 'This address is not part of the demo.', home: 'Open Command Home' },
  contextNotice: {
    title: 'Part of the requested view is not shown',
    invalid: {
      product: 'The product in the link could not be used, so it was ignored.',
      component: 'The component in the link could not be used, so it was ignored.',
      case: 'The investigation in the link could not be used, so it was ignored.',
      evidence: 'The evidence in the link could not be used, so it was ignored.',
      at: 'The point in time in the link could not be used, so it was ignored.',
      filter: 'The filter in the link could not be used, so it was ignored.',
    },
    unavailable: {
      product: 'The requested product is not available here.',
      component: 'The requested component is not available here.',
      case: 'The requested investigation is not available here.',
      evidence: 'The requested evidence is not available here.',
      at: 'The requested point in history cannot be shown here. This screen shows the present.',
      filter: 'The requested filter is not applied on this screen.',
    },
  },
  live: {
    source: 'Live: read from the {Kawalys} server',
    demo: {
      screen: 'This screen shows the synthetic demo fixture. Nothing on it was read from a connected source or from the {Kawalys} server.',
      room: 'The case, map, evidence, timeline and proposal on this screen are the synthetic demo fixture. Only the server records panel (where shown) and the decision form read the server.',
      projects: 'Projects (demo data)',
    },
    strip: { label: 'Source connections', notConnected: 'Not connected', reading: 'Reading the server' },
    newest: 'Showing the newest investigation this session can see. To open another, add {?investigation=} and its id to the address.',
    footer: 'Kawalys review build, live mode. The GitHub reads and server records panels and the cognitive core search read the {Kawalys} server, and the Investigation Room can record a decision you write there; everything else is synthetic. Recording a decision runs nothing.',
    states: {
      loading: { title: 'Reading the {Kawalys} server', body: 'Asking the server for the latest stored reads.' },
      not_found: { title: 'Not found, or not signed in', body: 'The server did not return this. It may not exist, or this session may not see it.' },
      notChosen: { title: 'No investigation to show', body: 'The server listed no investigation this session can see. To open one, add {?investigation=} and its id to the address ({npm run local:up} prints one).' },
      unavailable: { title: 'The server could not be reached', body: 'Nothing was read. This is unknown, not healthy.' },
      invalid: { title: 'The server refused the request', body: 'The request was not accepted. Nothing is shown.' },
      rate_limited: { title: 'Too many requests', body: 'The server asked us to slow down. Try again in a minute.' },
      error: { title: 'The server answered with an error', body: 'Nothing is shown. This is unknown, not healthy.' },
      locked: { title: 'Locked', body: 'Your session is not confirmed, so nothing is shown here until it is. Use the session notice above.' },
    },
    session: {
      label: 'Session',
      checking: { title: 'Checking your session', body: 'Asking the {Kawalys} server whether you are signed in.' },
      signedIn: 'Signed in as the owner.',
      signOut: 'Sign out',
      signOutFailed: { title: 'Sign-out did not complete', body: 'The server could not be reached, so you may still be signed in. Try again.' },
      signedOut: { title: 'Not signed in', body: 'Sign in on the sign-in page, which opens in a new tab, then come back and choose Check again.' },
      ended: { title: 'Your session ended', body: 'Sign in again on the sign-in page, then choose Check again. Your unsent draft stays in this tab and comes back when you sign in as the same person.' },
      unavailable: { title: 'Sign-in status unknown', body: 'The server could not be reached, so we cannot tell whether you are signed in.' },
      error: { title: 'Sign-in status unknown', body: 'The server gave an answer we could not read, so you are not shown as signed in.' },
      rateLimited: { title: 'Sign-in status unknown', body: 'The server asked us to slow down, so we cannot tell whether you are signed in. Wait a minute, then choose Check again.' },
      signIn: 'Open the sign-in page (new tab)',
      checkAgain: 'Check again',
      locked: {
        body: 'This screen is locked. Records, counts and your unsent draft are hidden until your session is confirmed. Nothing is lost.',
        signOutBody: 'The server did not confirm the sign-out, so this screen stays locked. Your unsent draft was cleared, and nothing protected is shown.',
        signIn: 'Sign in again',
        retrySignOut: 'Try signing out again',
      },
    },
    signIn: {
      title: 'Sign in to {Kawalys}',
      working: 'Signing you in',
      refused: { title: 'Could not sign in', body: 'Sign-in did not complete. Start again.' },
      unavailable: { title: 'The server could not be reached', body: 'Sign-in did not complete. Try again in a moment.' },
      unconfigured: { title: 'Sign-in is not configured', body: 'This build has no sign-in set up, so nobody can sign in here.' },
      retry: 'Start again',
      back: 'Back to {Kawalys}',
    },
  },
  footer: 'Kawalys review build. Synthetic data only: nothing here is live, and no action is taken.',
  sourcesFor: (product) => `Sources for {${product}}`,
};

const ar: ShellCopy = {
  nav: {
    home: 'مركز القيادة',
    portfolio: 'المحفظة',
    city: 'المدينة الحية',
    mission: 'نظرة على المهام',
    map: 'خريطة المهام',
    project: 'ذكاء المشروع',
    investigation: 'غرفة التحقيق',
    review: 'غرفة مراجعة الشيفرة',
    decisions: 'صندوق القرارات',
    agents: 'نشاط الوكلاء (تجريبي)',
    sources: 'صحة المصادر (تجريبي)',
    access: 'ما يستطيع النظام قراءته',
    deployments: 'سجل النشر (تجريبي)',
  },
  navLabel: 'الرئيسية',
  navGroups: { overview: 'نظرة عامة', workspace: 'مساحة عمل المنتج', mission: 'مركز التحكم بالمهام', observatory: 'المرصد' },
  projectsLabel: 'المشاريع',
  menu: 'القائمة',
  search: {
    label: 'بحث في البيانات التجريبية',
    placeholder: 'معرّف أو منتج أو مكوّن',
    results: (n) => `${n} نتيجة`,
    none: 'لا تطابق في البيانات التجريبية.',
    kind: { project: 'منتج', component: 'مكوّن', investigation: 'تحقيق', evidence: 'دليل', decision: 'قرار', workItem: 'عنصر عمل' },
  },
  states: {
    loading: { title: 'جارٍ تحميل البيانات التجريبية', body: 'قراءة البيانات الاصطناعية.' },
    empty: { title: 'لا شيء هنا بعد', body: 'لا توجد عناصر لهذا العرض في البيانات التجريبية.' },
    error: { title: 'تعذّر عرض هذه الصفحة', body: 'جزء من البيانات التجريبية مفقود أو غير صالح.' },
    restricted: { title: 'مقيّد للفريق التقني', body: 'هذا الدور لا يرى التفاصيل. العنصر موجود ولا يُحسب صفرًا.' },
    unavailable: { title: 'المصدر غير متاح', body: 'فشلت آخر قراءة. البيانات الأقدم تظهر قديمة، لا حديثة.' },
    not_configured: { title: 'المصدر غير مُعدّ', body: 'لم يُقرأ شيء، لذا الحالة غير معروفة وليست سليمة.' },
    unknown: { title: 'غير معروف', body: 'لا يوجد دليل في أي اتجاه.' },
  },
  triad: { connectivity: 'المصدر', freshness: 'الحداثة', health: 'الحالة', source: 'مقروء من', basis: 'الثقة', notRead: 'لم يُقرأ' },
  edge: { authored: 'مُعلن', provisional: 'مبدئي', hypothesis: 'مشتبه' },
  edgeNote: {
    authored: 'مُعلن في كتالوج',
    provisional: 'مربوط بقاعدة، غير مؤكد',
    hypothesis: 'اشتباه فقط، بلا دليل',
  },
  severity: { high: 'عالية', medium: 'متوسطة', low: 'منخفضة' },
  map: {
    legend: 'مفتاح الخريطة',
    tableCaption: 'الاعتماديات في جدول',
    from: 'من',
    to: 'إلى',
    kind: 'الرابط',
    basis: 'الأساس',
    noBasis: 'لا دليل',
    undrawn: (n) =>
      n === 1 ? 'رابط واحد غير مرسوم على الخريطة — راجع الجدول'
      : n === 2 ? 'رابطان غير مرسومين على الخريطة — راجع الجدول'
      : n <= 10 ? `${n} روابط غير مرسومة على الخريطة — راجع الجدول`
      : `${n} رابطًا غير مرسوم على الخريطة — راجع الجدول`,
    direction: 'تتدفق البيانات من اليسار إلى اليمين في اللغتين.',
    selected: 'محدد',
  },
  timeline: 'الخط الزمني',
  back: 'رجوع',
  notFound: { title: 'الصفحة غير موجودة', body: 'هذا العنوان ليس جزءًا من العرض التجريبي.', home: 'فتح مركز القيادة' },
  contextNotice: {
    title: 'جزء من العرض المطلوب غير معروض',
    invalid: {
      product: 'تعذّر استخدام المنتج في الرابط، لذا تم تجاهله.',
      component: 'تعذّر استخدام المكوّن في الرابط، لذا تم تجاهله.',
      case: 'تعذّر استخدام التحقيق في الرابط، لذا تم تجاهله.',
      evidence: 'تعذّر استخدام الدليل في الرابط، لذا تم تجاهله.',
      at: 'تعذّر استخدام النقطة الزمنية في الرابط، لذا تم تجاهلها.',
      filter: 'تعذّر استخدام عامل التصفية في الرابط، لذا تم تجاهله.',
    },
    unavailable: {
      product: 'المنتج المطلوب غير متاح هنا.',
      component: 'المكوّن المطلوب غير متاح هنا.',
      case: 'التحقيق المطلوب غير متاح هنا.',
      evidence: 'الدليل المطلوب غير متاح هنا.',
      at: 'لا يمكن عرض النقطة الزمنية المطلوبة هنا. تعرض هذه الشاشة الوقت الحاضر.',
      filter: 'لم يُطبَّق عامل التصفية المطلوب على هذه الشاشة.',
    },
  },
  live: {
    source: 'مباشر: مقروء من خادم {Kawalys}',
    demo: {
      screen: 'تعرض هذه الصفحة بيانات تجريبية اصطناعية. لم يُقرأ شيء منها من مصدر متصل أو من خادم {Kawalys}.',
      room: 'القضية والخريطة والأدلة والجدول الزمني والمقترح في هذه الصفحة بيانات تجريبية اصطناعية. لوحة سجلات الخادم (حيث تظهر) ونموذج القرار هما وحدهما يقرآن من الخادم.',
      projects: 'المشاريع (بيانات تجريبية)',
    },
    strip: { label: 'اتصالات المصادر', notConnected: 'غير متصل', reading: 'جارٍ قراءة الخادم' },
    newest: 'نعرض أحدث تحقيق تراه هذه الجلسة. لفتح تحقيق آخر، أضف {?investigation=} ومعرّفه إلى العنوان.',
    footer: 'نسخة مراجعة {Kawalys}، الوضع المباشر. لوحتا قراءات {GitHub} وسجلات الخادم وبحث النواة المعرفية تقرأ من خادم {Kawalys}، وتتيح غرفة التحقيق تسجيل قرار تكتبه فيها؛ وكل ما عداه مصطنع. تسجيل القرار لا ينفّذ شيئًا.',
    states: {
      loading: { title: 'جارٍ القراءة من خادم {Kawalys}', body: 'نطلب من الخادم آخر القراءات المحفوظة.' },
      not_found: { title: 'غير موجود، أو لم يتم تسجيل الدخول', body: 'لم يُرجع الخادم هذا. قد لا يكون موجودًا، أو قد لا تراه هذه الجلسة.' },
      notChosen: { title: 'لا يوجد تحقيق لعرضه', body: 'لم يُدرج الخادم أي تحقيق تراه هذه الجلسة. لفتح تحقيق، أضف {?investigation=} ومعرّفه إلى العنوان (يطبعه {npm run local:up}).' },
      unavailable: { title: 'تعذّر الوصول إلى الخادم', body: 'لم يُقرأ شيء. الحالة غير معروفة وليست سليمة.' },
      invalid: { title: 'رفض الخادم الطلب', body: 'لم يُقبل الطلب. لا يُعرض شيء.' },
      rate_limited: { title: 'طلبات كثيرة جدًا', body: 'طلب الخادم الإبطاء. حاول بعد دقيقة.' },
      error: { title: 'أجاب الخادم بخطأ', body: 'لا يُعرض شيء. الحالة غير معروفة وليست سليمة.' },
      locked: { title: 'مقفل', body: 'جلستك غير مؤكَّدة، لذا لا يُعرض شيء هنا حتى تُؤكَّد. استخدم إشعار الجلسة أعلاه.' },
    },
    session: {
      label: 'الجلسة',
      checking: { title: 'جارٍ التحقق من جلستك', body: 'نسأل خادم {Kawalys} إن كنت قد سجّلت الدخول.' },
      signedIn: 'مسجّل الدخول بصفتك المالك.',
      signOut: 'تسجيل الخروج',
      signOutFailed: { title: 'لم يكتمل تسجيل الخروج', body: 'تعذّر الوصول إلى الخادم، لذا قد تكون ما زلت مسجّل الدخول. حاول مرة أخرى.' },
      signedOut: { title: 'لم يتم تسجيل الدخول', body: 'سجّل الدخول من صفحة تسجيل الدخول التي تُفتح في علامة تبويب جديدة، ثم عُد واختر «تحقّق مرة أخرى».' },
      ended: { title: 'انتهت جلستك', body: 'سجّل الدخول مرة أخرى من صفحة تسجيل الدخول، ثم اختر «تحقّق مرة أخرى». تبقى مسودتك غير المُرسلة في هذه العلامة وتعود عندما تسجّل الدخول بصفتك الشخص نفسه.' },
      unavailable: { title: 'حالة تسجيل الدخول غير معروفة', body: 'تعذّر الوصول إلى الخادم، لذا لا نعرف إن كنت مسجّل الدخول.' },
      error: { title: 'حالة تسجيل الدخول غير معروفة', body: 'أعطى الخادم إجابة لم نتمكن من قراءتها، لذا لا تظهر مسجّل الدخول.' },
      rateLimited: { title: 'حالة تسجيل الدخول غير معروفة', body: 'طلب الخادم الإبطاء، لذا لا نعرف إن كنت مسجّل الدخول. انتظر دقيقة ثم اختر «تحقّق مرة أخرى».' },
      signIn: 'فتح صفحة تسجيل الدخول (علامة تبويب جديدة)',
      checkAgain: 'تحقّق مرة أخرى',
      locked: {
        body: 'الشاشة مقفلة. السجلات والأعداد ومسودتك غير المُرسلة مخفية حتى تُؤكَّد جلستك. لم يضع شيء.',
        signOutBody: 'لم يؤكد الخادم تسجيل الخروج، لذا تبقى الشاشة مقفلة. مُسحت مسودتك غير المُرسلة، ولا يظهر شيء محمي.',
        signIn: 'سجّل الدخول مرة أخرى',
        retrySignOut: 'حاول تسجيل الخروج مرة أخرى',
      },
    },
    signIn: {
      title: 'تسجيل الدخول إلى {Kawalys}',
      working: 'جارٍ تسجيل دخولك',
      refused: { title: 'تعذّر تسجيل الدخول', body: 'لم يكتمل تسجيل الدخول. ابدأ من جديد.' },
      unavailable: { title: 'تعذّر الوصول إلى الخادم', body: 'لم يكتمل تسجيل الدخول. حاول مرة أخرى بعد قليل.' },
      unconfigured: { title: 'تسجيل الدخول غير مُعدّ', body: 'هذه النسخة لا تتضمن إعدادًا لتسجيل الدخول، لذا لا يستطيع أحد تسجيل الدخول هنا.' },
      retry: 'ابدأ من جديد',
      back: 'العودة إلى {Kawalys}',
    },
  },
  footer: 'نسخة مراجعة من {Kawalys}. بيانات اصطناعية فقط: لا شيء هنا حي، ولا يُتخذ أي إجراء.',
  sourcesFor: (product) => `مصادر {${product}}`,
};

export const SHELL: Readonly<Record<Lang, ShellCopy>> = { en, ar };

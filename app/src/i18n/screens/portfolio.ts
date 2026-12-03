// Portfolio copy. {braces} isolate left-to-right tokens; Latin digits in both languages.
// No link or button label here may contain an action verb (see isForbiddenControlLabel).
import type { Lang, Persona } from '../../contract/types';
import type { Environment } from '../../contract/types';

export interface PortfolioCopy {
  readonly lede: Readonly<Record<Persona, string>>;
  readonly filter: { readonly label: string; readonly all: string };
  readonly productsTitle: string;
  readonly viewProduct: (name: string) => string;
  readonly openCase: (id: string) => string;
  readonly openProposal: (id: string) => string;
  readonly inspect: (id: string) => string;
  readonly status: Readonly<Record<'attention' | 'notSetUp' | 'noneFlagged', Readonly<Record<Persona, string>>>>;
  readonly notSetUpBody: string;
  readonly fields: {
    readonly sources: string;
    readonly attention: string;
    readonly investigations: string;
    readonly proposals: string;
    readonly components: string;
    readonly environments: string;
    readonly notRead: string;
  };
  readonly sourceWords: {
    readonly current: (n: number) => string;
    readonly stale: (n: number) => string;
    readonly unavailable: (n: number) => string;
    readonly notSetUp: (n: number) => string;
    readonly unknown: (n: number) => string;
  };
  readonly github: {
    readonly title: string;
    readonly lede: string;
    readonly demo: string;
    readonly incomplete: string;
    /** BACK-49: the list was cut at the server's limit. Says that more exist; never a total. */
    readonly capped: (limit: number) => string;
    /** BACK-62: the panel never goes blank. A well-formed answer with no project, and one that could not be read at all. */
    readonly empty: { readonly title: string; readonly body: string };
    readonly unreadable: { readonly title: string; readonly body: string };
    readonly noSources: string;
    readonly status: Readonly<Record<'current' | 'stale' | 'notReadYet' | 'unknown' | 'unavailable', string>>;
    readonly failure: Readonly<Record<'timeout' | 'network' | 'denied' | 'not_visible' | 'rate_limited' | 'unavailable' | 'malformed' | 'other', string>>;
    readonly age: (minutes: number) => string;
    readonly pullRequests: string;
    readonly issues: string;
    readonly atLeast: (n: number) => string;
  };
  readonly env: Readonly<Record<Environment, string>>;
  readonly attentionList: {
    readonly title: string;
    readonly evidence: string;
    readonly empty: string;
    readonly notSetUp: string;
    readonly component: string;
  };
  readonly provenance: { readonly from: string; readonly noProvider: string };
  /** BACK-121: the read-only Code Review Room, a drill-down of the GitHub reads. No label here may name an action Kawalys cannot take. */
  readonly review: ReviewCopy;
}

export interface ReviewCopy {
  readonly title: string;
  readonly lede: string;
  /** The Portfolio's link to the room. */
  readonly entry: string;
  /** LI-A01: live only, after a project's name: its own link to the room, so the room opens that project. */
  readonly projectEntry: string;
  readonly demo: string;
  readonly liveUnavailable: { readonly title: string; readonly body: string };
  readonly listTitle: string;
  readonly inspectorTitle: string;
  readonly pick: { readonly title: string; readonly body: string };
  readonly notInRead: { readonly title: string; readonly body: string };
  readonly noPullRequests: string;
  readonly complete: { readonly exact: (n: number) => string; readonly atLeast: (n: number) => string; readonly notRead: string };
  readonly draft: Readonly<Record<'draft' | 'ready' | 'unknown', string>>;
  readonly state: Readonly<Record<'open' | 'closed' | 'unknown', string>>;
  /** Time from the last update to the read; null when unknown. */
  readonly idle: (minutes: number | null) => string;
  readonly fields: {
    readonly state: string; readonly draft: string; readonly idle: string; readonly record: string; readonly link: string;
  };
  readonly noLink: string;
  readonly viewOnGitHub: string;
  readonly verdictTitle: string;
  readonly verdictNote: string;
  readonly unobservedTitle: string;
  readonly unobserved: Readonly<Record<'review' | 'checks' | 'diff' | 'commits' | 'author', string>>;
  /** BACK-143: the head commit's check runs and the reviews, as read facts. Counts are never a verdict and never "healthy". */
  readonly detail: {
    /** Why a read gave no counts; a pull request with no record at all just says "not read". */
    readonly notRead: Readonly<Record<'refused' | 'rate_limited' | 'unavailable' | 'not_attempted' | 'no_head_commit', string>>;
    readonly commit: (sha: string) => string;
    readonly checks: {
      readonly none: string;
      /** Only the non-zero buckets are listed. */
      readonly summary: (passed: number, failed: number, pending: number, skipped: number, cancelled: number, other: number) => string;
      readonly lowerBound: (returned: number, total: number) => string;
      readonly scope: string;
    };
    readonly reviews: {
      readonly none: string;
      readonly summary: (approved: number, changesRequested: number, dismissed: number, commented: number) => string;
      readonly outdated: (n: number | null) => string;
      readonly lowerBound: (returned: number) => string;
      readonly scope: string;
    };
  };
  /** BACK-123 (VIE-05): opt-in reversible WebGL2 scene copy. */
  readonly scene: {
    readonly switchLabel: string;
    readonly modeDom: string;
    readonly modeWebgl2: string;
    readonly panelTitle: string;
    readonly loading: string;
    readonly canvasLabel: (repos: number, prs: number) => string;
    readonly legendLabel: string;
    readonly legend: Readonly<Record<'ready' | 'draft' | 'stale' | 'down' | 'selected', string>>;
    readonly keyboardNavLabel: string;
    readonly focusNone: string;
    readonly keyboardHint: string;
    readonly returnTo3d: string;
    readonly fallback: Readonly<Record<'reduced-motion' | 'unsupported' | 'context-lost' | 'error', string>>;
  };
  /** SIM-02/03: opt-in Software Factory simulated walkthrough copy, strictly separated from observed data. */
  readonly sim: {
    readonly switchLabel: string;
    readonly modeObserved: string;
    readonly modeSimulated: string;
    readonly banner: string;
    readonly playbackLabel: string;
    readonly play: string;
    readonly pause: string;
    readonly prev: string;
    readonly next: string;
    readonly reset: string;
    readonly speedLabel: string;
    readonly scrubLabel: string;
    readonly stepCounter: (current: number, total: number) => string;
    readonly citationLabel: string;
    readonly boardTitle: string;
    readonly sceneTitle: string;
    readonly sceneLabel: (stations: number, items: number, agents: number) => string;
    readonly keyboardHint: string;
    readonly stations: Readonly<Record<'dev' | 'review' | 'verify' | 'gate', string>>;
    readonly emptyStation: string;
    readonly agentsTitle: string;
    readonly depsTitle: string;
    readonly depOutcomes: Readonly<Record<'satisfied' | 'unsatisfied' | 'unknown', string>>;
    readonly checks: Readonly<Record<'passing' | 'failing' | 'pending' | 'not_read', string>>;
    readonly reviewState: Readonly<Record<'reviewed_ok' | 'changes_needed' | 'pending' | 'not_read', string>>;
    readonly verification: Readonly<Record<'not_verified' | 'independently_verified' | 'unknown', string>>;
    readonly verificationLabel: string;
    readonly taskStates: Readonly<Record<'done' | 'ready' | 'blocked' | 'unknown', string>>;
    readonly taskStateLabel: string;
    readonly gateNote: string;
    readonly agentOutcomes: Readonly<Record<'not_verified' | 'independently_verified' | 'unknown', string>>;
    readonly legend: Readonly<Record<'ready' | 'draft' | 'failing' | 'verified' | 'stale' | 'agent', string>>;
    readonly beats: Readonly<Record<'intake' | 'depBlocked' | 'readyReview' | 'checkFailed' | 'verifiedGate' | 'sourceStale', string>>;
  };
}

const en: PortfolioCopy = {
  lede: {
    owner: 'Each product with its health, sources and open work. Health stays unknown until current evidence says otherwise.',
    technical: 'Per-product health triad, source states and an evidence-linked attention list with provider and age for every item.',
    nontechnical: 'Each product in plain words: what needs a look, what is not set up yet, and what we cannot tell.',
  },
  filter: { label: 'Product', all: 'All products' },
  productsTitle: 'Products',
  viewProduct: (name) => `View {${name}}`,
  openCase: (id) => `Open case {${id}}`,
  openProposal: (id) => `Open proposal {${id}}`,
  inspect: (id) => `Inspect evidence {${id}}`,
  status: {
    attention: {
      owner: 'Needs attention: open items below.',
      technical: 'Attention items open: see the evidence-linked list.',
      nontechnical: 'Needs a look. A team is checking.',
    },
    notSetUp: {
      owner: 'Not set up: no source reads this product yet.',
      technical: 'Not set up: no source configured, no components mapped.',
      nontechnical: 'Not set up yet. We cannot say how it is doing.',
    },
    noneFlagged: {
      owner: 'Nothing flagged. This is not a health claim.',
      technical: 'No attention items. Not a health claim.',
      nontechnical: 'Nothing flagged. That does not mean it is fine.',
    },
  },
  notSetUpBody: 'No source is set up, so nothing has been read. Health is unknown, not healthy, and counts below are not read, not zero.',
  fields: {
    sources: 'Sources',
    attention: 'Attention items',
    investigations: 'Open investigations',
    proposals: 'Proposals waiting',
    components: 'Components',
    environments: 'Environments',
    notRead: 'Not read',
  },
  sourceWords: {
    current: (n) => `${n} current`,
    stale: (n) => `${n} stale`,
    unavailable: (n) => `${n} unavailable`,
    notSetUp: (n) => `${n} not set up`,
    unknown: (n) => `${n} not read yet`,
  },
  github: {
    title: 'GitHub reads',
    lede: 'The latest read of each connected repository. These are read states, not a health claim.',
    demo: 'Demo data: synthetic reads, not live',
    incomplete: 'Part of this answer could not be read and is left out, so this list is incomplete.',
    capped: (limit) => `Showing the first {${limit}} projects; more exist.`,
    empty: {
      title: 'No GitHub reads to show',
      body: 'The answer listed no project, so nothing was read. That is unknown, not healthy.',
    },
    unreadable: {
      title: 'GitHub reads could not be read',
      body: 'The answer was not in a form we can read, so nothing is shown. Every read is unknown, not healthy.',
    },
    noSources: 'No repository is connected to this project, so nothing was read. Unknown, not healthy.',
    status: { current: 'Current', stale: 'Stale', notReadYet: 'Not read yet', unknown: 'Unknown', unavailable: 'Unavailable' },
    failure: {
      timeout: 'The read timed out.',
      network: 'GitHub did not answer.',
      denied: 'Access was denied.',
      not_visible: 'Not visible to this connection.',
      rate_limited: 'GitHub limited the reads; try later.',
      unavailable: 'GitHub was unavailable.',
      malformed: 'The answer could not be read.',
      other: 'The read failed.',
    },
    age: (m) => `Read {${m}} min ago`,
    pullRequests: 'Open pull requests',
    issues: 'Open issues',
    atLeast: (n) => `At least {${n}}`,
  },
  env: { ci: '{CI}', lab: 'Lab', staging: 'Staging', production: 'Production', unknown: 'Unknown' },
  attentionList: {
    title: 'Attention, with its evidence',
    evidence: 'Evidence',
    empty: 'No attention items for this selection. That is not the same as healthy.',
    notSetUp: 'Nothing to list: this product is not set up, so nothing has been read. It is unknown, not clear.',
    component: 'Component',
  },
  provenance: { from: 'from', noProvider: 'no provider read' },
  review: {
    title: 'Code Review Room',
    lede: 'Which pull requests are open, which are drafts, how long each has gone without an update, and whether each list is complete as of its read. Read only: nothing here changes a pull request.',
    entry: 'Code Review Room: pull requests by repository',
    projectEntry: 'its pull requests in the Code Review Room',
    demo: 'Demo data: synthetic pull requests, not live',
    liveUnavailable: {
      title: 'Pull request evidence is not connected yet',
      body: 'This room shows demo data only, so nothing is shown from the server. Until a real repository read exists, every pull request is unknown, not healthy.',
    },
    listTitle: 'Pull requests',
    inspectorTitle: 'Selected pull request',
    pick: { title: 'Pick a pull request', body: 'Choose one from the list to see its evidence and what was not read.' },
    notInRead: {
      title: 'Not in the latest read',
      body: 'The latest read does not hold this pull request, so nothing about it is shown. That is unknown, not healthy.',
    },
    noPullRequests: 'No pull request in this read.',
    complete: {
      exact: (n) => `Whole list: {${n}} as of the read`,
      atLeast: (n) => `At least {${n}}: more may exist`,
      notRead: 'Not read: the list could not be read',
    },
    draft: { draft: 'Draft', ready: 'Not a draft', unknown: 'Draft state not read' },
    state: { open: 'Open', closed: 'Closed', unknown: 'State not read' },
    idle: (m) => (m === null ? 'Time since update unknown'
      : m < 1 ? 'Updated at the read'
      : m < 60 ? `{${m}} min without an update`
      : m < 1440 ? `{${Math.floor(m / 60)}} h without an update`
      : `{${Math.floor(m / 1440)}} d without an update`),
    fields: { state: 'State', draft: 'Draft', idle: 'Since last update', record: 'Record', link: 'Link' },
    noLink: 'No link: demo data is never followable',
    viewOnGitHub: 'View on {GitHub}',
    verdictTitle: 'Review verdict and its evidence',
    verdictNote: 'Check runs and reviews are shown below as read facts, not as a health verdict, so the verdict stays unknown.',
    unobservedTitle: 'Checks, reviews and what was not read',
    unobserved: { review: 'Review status', checks: 'Checks', diff: 'Diff', commits: 'Commits', author: 'Author' },
    detail: {
      notRead: {
        refused: 'Not read: the source refused this read',
        rate_limited: 'Not read: the source rate limit was reached',
        unavailable: 'Not read: source unavailable',
        not_attempted: 'Not read: skipped in this run after an earlier failure',
        no_head_commit: 'Not read: the head commit is unknown',
      },
      commit: (sha) => `Commit {${sha}}`,
      checks: {
        none: 'No check runs reported for this commit',
        summary: (passed, failed, pending, skipped, cancelled, other) =>
          [[passed, 'passed'], [failed, 'failed'], [pending, 'pending'], [skipped, 'skipped or neutral'], [cancelled, 'cancelled'], [other, 'other']]
            .filter(([n]) => n !== 0).map(([n, w]) => `{${n}} ${w}`).join(', '),
        lowerBound: (returned, total) => `Lower bound: {${returned}} of {${total}} check runs read`,
        scope: 'Check runs only. Commit statuses and required-check rules are not read.',
      },
      reviews: {
        none: 'No reviews submitted',
        summary: (approved, changesRequested, dismissed, commented) =>
          [[approved, 'approved'], [changesRequested, 'requested changes'], [dismissed, 'dismissed'], [commented, 'comment only']]
            .filter(([n]) => n !== 0).map(([n, w]) => `{${n}} ${w}`).join(', '),
        outdated: (n) => (n === null ? 'Whether verdicts match the head commit is unknown' : n === 0 ? 'All verdicts are on the head commit' : `{${n}} given on an older commit`),
        lowerBound: (returned) => `Lower bound: the first {${returned}} reviews were read`,
        scope: 'Reviewer verdicts only. Required-review rules and mergeability are not read.',
      },
    },
    scene: {
      switchLabel: 'Room view',
      modeDom: 'List',
      modeWebgl2: '{3D} scene',
      panelTitle: 'Code Review Room scene',
      loading: 'Loading the {WebGL2} scene…',
      canvasLabel: (repos, prs) => `Code Review Room scene: {${repos}} repositories and {${prs}} pull requests. Read states only; health stays unknown.`,
      legendLabel: 'Scene key',
      legend: {
        ready: 'Not a draft (current read)',
        draft: 'Draft (current read)',
        stale: 'Stale read',
        down: 'Source unavailable',
        selected: 'Selected',
      },
      keyboardNavLabel: 'Pull requests in scene',
      focusNone: 'Hover or focus a pull request to read its state.',
      keyboardHint: 'Arrow keys move between pull requests; {Escape} clears the selection.',
      returnTo3d: '{3D} scene available',
      fallback: {
        'reduced-motion': 'Reduced motion is active, so the standard list is shown instead of the {3D} scene.',
        unsupported: '{WebGL2} is not available in this browser, so the standard list is shown instead.',
        'context-lost': 'The graphics context was lost, so the standard list is shown instead.',
        error: 'The {3D} scene could not be drawn, so the standard list is shown instead.',
      },
    },
    sim: {
      switchLabel: 'Evidence source',
      modeObserved: 'Observed reads',
      modeSimulated: 'Simulated walkthrough',
      banner: 'SIMULATED SCENARIO — NOT LIVE ACTIVITY. Synthetic Software Factory walkthrough; no live repository or agent is active.',
      playbackLabel: 'Walkthrough timeline',
      play: 'Play',
      pause: 'Pause',
      prev: 'Previous step',
      next: 'Next step',
      reset: 'Reset',
      speedLabel: 'Playback speed',
      scrubLabel: 'Walkthrough step',
      stepCounter: (current, total) => `Step {${current}} of {${total}}`,
      citationLabel: 'Event citation',
      boardTitle: 'Delivery bay (Simulated)',
      sceneTitle: 'Delivery bay scene (Simulated)',
      sceneLabel: (stations, items, agents) => `Simulated Software Factory delivery bay: {${stations}} stations, {${items}} work items, and {${agents}} simulated agent markers.`,
      keyboardHint: 'Arrow keys step between delivery items; {Escape} clears the selection.',
      stations: {
        dev: 'Dev desk',
        review: 'Review bay',
        verify: 'Verification bench',
        gate: 'Merge gate',
      },
      emptyStation: 'No work items at this station.',
      agentsTitle: 'Simulated agents',
      depsTitle: 'Dependencies',
      depOutcomes: { satisfied: 'Satisfied', unsatisfied: 'Unsatisfied', unknown: 'Unknown' },
      checks: { passing: 'Passing', failing: 'Failing', pending: 'Pending', not_read: 'Not read' },
      reviewState: { reviewed_ok: 'Reviewed (clear)', changes_needed: 'Changes requested', pending: 'Awaiting review', not_read: 'Not read' },
      verification: {
        not_verified: 'Not verified (agent report only)',
        independently_verified: 'Independently verified by check/review record',
        unknown: 'Verification unknown',
      },
      verificationLabel: 'Outcome verification',
      taskStates: { done: 'Verified', ready: 'Ready', blocked: 'Blocked', unknown: 'Unknown' },
      taskStateLabel: 'Task state',
      gateNote: 'Merge gate locked — awaiting a human decision; Kawalys never merges automatically.',
      agentOutcomes: {
        not_verified: 'Unverified',
        independently_verified: 'Independently backed',
        unknown: 'Unknown',
      },
      legend: {
        ready: 'Ready for review',
        draft: 'Draft in dev',
        failing: 'Failing verification',
        verified: 'Independently verified',
        stale: 'Stale / Unknown',
        agent: 'Simulated agent beacon',
      },
      beats: {
        intake: 'Draft pull request opened on the dev desk; simulated coding agent started drafting.',
        depBlocked: 'Dependency on {BACK-49} evaluated as unsatisfied; item stays blocked before review.',
        readyReview: 'Blocker cleared and pull request moved to the review bay; health stays unknown without checks.',
        checkFailed: 'Verification bench recorded a failing check; return arc points to the dev desk.',
        verifiedGate: 'Checks passing and human review verified; item arrived at merge gate awaiting human decision.',
        sourceStale: 'Source freshness became stale; prior healthy verdict immediately returned to unknown.',
      },
    },
  },
};

const ar: PortfolioCopy = {
  lede: {
    owner: 'كل منتج مع حالته ومصادره وعمله المفتوح. تبقى الحالة غير معروفة حتى يقول دليل حديث غير ذلك.',
    technical: 'ثلاثية الحالة لكل منتج، وحالات المصادر، وقائمة انتباه مرتبطة بالأدلة مع المزوّد والعمر لكل عنصر.',
    nontechnical: 'كل منتج بكلمات بسيطة: ما يحتاج إلى نظرة، وما لم يُعدّ بعد، وما لا نستطيع الجزم به.',
  },
  filter: { label: 'المنتج', all: 'كل المنتجات' },
  productsTitle: 'المنتجات',
  viewProduct: (name) => `عرض {${name}}`,
  openCase: (id) => `فتح الحالة {${id}}`,
  openProposal: (id) => `فتح المقترح {${id}}`,
  inspect: (id) => `فحص الدليل {${id}}`,
  status: {
    attention: {
      owner: 'يحتاج إلى انتباه: عناصر مفتوحة أدناه.',
      technical: 'عناصر انتباه مفتوحة: انظر القائمة المرتبطة بالأدلة.',
      nontechnical: 'يحتاج إلى نظرة. فريق يتابعه.',
    },
    notSetUp: {
      owner: 'غير مُعدّ: لا مصدر يقرأ هذا المنتج بعد.',
      technical: 'غير مُعدّ: لا مصدر مهيّأ ولا مكوّنات مربوطة.',
      nontechnical: 'لم يُعدّ بعد. لا نستطيع القول كيف حاله.',
    },
    noneFlagged: {
      owner: 'لا شيء مُعلَّم. هذا ليس ادعاءً بسلامة الحالة.',
      technical: 'لا عناصر انتباه. ليس ادعاءً بسلامة الحالة.',
      nontechnical: 'لا شيء مُعلَّم. هذا لا يعني أن كل شيء بخير.',
    },
  },
  notSetUpBody: 'لا مصدر مُعدّ، لذا لم يُقرأ شيء. الحالة غير معروفة وليست سليمة، والأعداد أدناه غير مقروءة وليست صفرًا.',
  fields: {
    sources: 'المصادر',
    attention: 'عناصر الانتباه',
    investigations: 'تحقيقات مفتوحة',
    proposals: 'مقترحات بالانتظار',
    components: 'المكوّنات',
    environments: 'البيئات',
    notRead: 'غير مقروء',
  },
  sourceWords: {
    current: (n) => `${n} حديثة`,
    stale: (n) => `${n} قديمة`,
    unavailable: (n) => `${n} غير متاحة`,
    notSetUp: (n) => `${n} غير مُعدّة`,
    unknown: (n) => `${n} لم تُقرأ بعد`,
  },
  github: {
    title: 'قراءات {GitHub}',
    lede: 'آخر قراءة لكل مستودع متصل. هذه حالات قراءة، وليست حكمًا على السلامة.',
    demo: 'بيانات تجريبية: قراءات مصطنعة، ليست مباشرة',
    incomplete: 'تعذّرت قراءة جزء من هذه الإجابة فاستُبعد، لذا القائمة غير مكتملة.',
    capped: (limit) => `يُعرض أول {${limit}} مشروع فقط؛ توجد مشاريع أخرى.`,
    empty: {
      title: 'لا توجد قراءات {GitHub} لعرضها',
      body: 'لم تذكر الإجابة أي مشروع، لذا لم يُقرأ شيء. الحالة غير معروفة، وليست سليمة.',
    },
    unreadable: {
      title: 'تعذّرت قراءة قراءات {GitHub}',
      body: 'لم تكن الإجابة بصيغة نستطيع قراءتها، لذا لا يُعرض شيء. كل قراءة غير معروفة، وليست سليمة.',
    },
    noSources: 'لا يوجد مستودع متصل بهذا المشروع، لذا لم يُقرأ شيء. غير معروف، وليس سليمًا.',
    status: { current: 'حديثة', stale: 'قديمة', notReadYet: 'لم تُقرأ بعد', unknown: 'غير معروفة', unavailable: 'غير متاحة' },
    failure: {
      timeout: 'انتهت مهلة القراءة.',
      network: 'لم يردّ {GitHub}.',
      denied: 'رُفض الوصول.',
      not_visible: 'غير مرئي لهذا الاتصال.',
      rate_limited: 'حدّ {GitHub} من القراءات؛ حاول لاحقًا.',
      unavailable: 'كان {GitHub} غير متاح.',
      malformed: 'تعذّرت قراءة الإجابة.',
      other: 'فشلت القراءة.',
    },
    age: (m) => `قُرئت قبل {${m}} دقيقة`,
    pullRequests: 'طلبات الدمج المفتوحة',
    issues: 'المشكلات المفتوحة',
    atLeast: (n) => `{${n}} على الأقل`,
  },
  env: { ci: '{CI}', lab: 'مختبر', staging: 'تجهيز', production: 'إنتاج', unknown: 'غير معروفة' },
  attentionList: {
    title: 'الانتباه مع أدلته',
    evidence: 'الأدلة',
    empty: 'لا عناصر انتباه لهذا الاختيار. هذا لا يعني أن الحالة سليمة.',
    notSetUp: 'لا شيء للعرض: هذا المنتج غير مُعدّ ولم يُقرأ منه شيء. الحالة غير معروفة وليست سليمة.',
    component: 'المكوّن',
  },
  provenance: { from: 'من', noProvider: 'لا قراءة من مزوّد' },
  review: {
    title: 'غرفة مراجعة الشيفرة',
    lede: 'أي طلبات الدمج مفتوحة، وأيها مسودات، وكم مضى على كل منها دون تحديث، وهل كل قائمة كاملة وقت قراءتها. للقراءة فقط: لا شيء هنا يغيّر طلب دمج.',
    entry: 'غرفة مراجعة الشيفرة: طلبات الدمج حسب المستودع',
    projectEntry: 'طلبات الدمج الخاصة به في غرفة مراجعة الشيفرة',
    demo: 'بيانات تجريبية: طلبات دمج اصطناعية، ليست حية',
    liveUnavailable: {
      title: 'أدلة طلبات الدمج غير موصولة بعد',
      body: 'تعرض هذه الغرفة بيانات تجريبية فقط، فلا يُعرض شيء من الخادم. إلى أن توجد قراءة حقيقية لمستودع، كل طلب دمج غير معروف، لا سليم.',
    },
    listTitle: 'طلبات الدمج',
    inspectorTitle: 'طلب الدمج المحدد',
    pick: { title: 'اختر طلب دمج', body: 'اختر واحدًا من القائمة لترى أدلته وما لم يُقرأ.' },
    notInRead: {
      title: 'ليس في آخر قراءة',
      body: 'آخر قراءة لا تتضمن طلب الدمج هذا، فلا يُعرض عنه شيء. هذا غير معروف، لا سليم.',
    },
    noPullRequests: 'لا طلب دمج في هذه القراءة.',
    complete: {
      exact: (n) => `القائمة كاملة: {${n}} وقت القراءة`,
      atLeast: (n) => `على الأقل {${n}}: قد يوجد المزيد`,
      notRead: 'غير مقروء: تعذّرت قراءة القائمة',
    },
    draft: { draft: 'مسودة', ready: 'ليس مسودة', unknown: 'حالة المسودة غير مقروءة' },
    state: { open: 'مفتوح', closed: 'مغلق', unknown: 'الحالة غير مقروءة' },
    idle: (m) => (m === null ? 'مدة عدم التحديث غير معروفة'
      : m < 1 ? 'حُدّث وقت القراءة'
      : m < 60 ? `{${m}} د دون تحديث`
      : m < 1440 ? `{${Math.floor(m / 60)}} س دون تحديث`
      : `{${Math.floor(m / 1440)}} ي دون تحديث`),
    fields: { state: 'الحالة', draft: 'مسودة', idle: 'منذ آخر تحديث', record: 'السجل', link: 'الرابط' },
    noLink: 'لا رابط: البيانات التجريبية لا تُفتح أبدًا',
    viewOnGitHub: 'عرض على {GitHub}',
    verdictTitle: 'حكم المراجعة وأدلته',
    verdictNote: 'تُعرض تشغيلات الفحص والمراجعات أدناه كحقائق مقروءة، لا كحكم على السلامة، فيبقى الحكم غير معروف.',
    unobservedTitle: 'الفحوص والمراجعات وما لم يُقرأ',
    unobserved: { review: 'حالة المراجعة', checks: 'الفحوص', diff: 'الفروق', commits: 'الإيداعات', author: 'المؤلف' },
    detail: {
      notRead: {
        refused: 'غير مقروء: رفض المصدر هذه القراءة',
        rate_limited: 'غير مقروء: بلغ المصدر حد الطلبات',
        unavailable: 'غير مقروء: المصدر غير متاح',
        not_attempted: 'غير مقروء: تُخطّيت في هذه الدورة بعد إخفاق سابق',
        no_head_commit: 'غير مقروء: إيداع الرأس غير معروف',
      },
      commit: (sha) => `الإيداع {${sha}}`,
      checks: {
        none: 'لم يُبلَّغ عن أي تشغيل فحص لهذا الإيداع',
        summary: (passed, failed, pending, skipped, cancelled, other) =>
          [[passed, 'ناجح'], [failed, 'فاشل'], [pending, 'قيد التنفيذ'], [skipped, 'متجاوَز أو محايد'], [cancelled, 'ملغى'], [other, 'أخرى']]
            .filter(([n]) => n !== 0).map(([n, w]) => `{${n}} ${w}`).join('، '),
        lowerBound: (returned, total) => `حدّ أدنى: قُرئ {${returned}} من {${total}} تشغيل فحص`,
        scope: 'تشغيلات الفحص فقط. حالات الإيداع وقواعد الفحوص المطلوبة غير مقروءة.',
      },
      reviews: {
        none: 'لم تُقدَّم أي مراجعة',
        summary: (approved, changesRequested, dismissed, commented) =>
          [[approved, 'موافقة'], [changesRequested, 'طلب تغييرات'], [dismissed, 'مُسقَطة'], [commented, 'تعليق فقط']]
            .filter(([n]) => n !== 0).map(([n, w]) => `{${n}} ${w}`).join('، '),
        outdated: (n) => (n === null ? 'لا يُعرف هل تطابق الأحكام إيداع الرأس' : n === 0 ? 'كل الأحكام على إيداع الرأس' : `{${n}} على إيداع أقدم`),
        lowerBound: (returned) => `حدّ أدنى: قُرئت أول {${returned}} مراجعة`,
        scope: 'أحكام المراجعين فقط. قواعد المراجعة المطلوبة وإمكانية الدمج غير مقروءة.',
      },
    },
    scene: {
      switchLabel: 'عرض الغرفة',
      modeDom: 'القائمة',
      modeWebgl2: 'مشهد {3D}',
      panelTitle: 'مشهد غرفة مراجعة الشيفرة',
      loading: 'جارٍ تحميل مشهد {WebGL2}…',
      canvasLabel: (repos, prs) => `مشهد غرفة مراجعة الشيفرة: {${repos}} مستودعًا و{${prs}} طلب دمج. حالات قراءة فقط؛ السلامة غير معروفة.`,
      legendLabel: 'مفتاح المشهد',
      legend: {
        ready: 'ليس مسودة (قراءة حديثة)',
        draft: 'مسودة (قراءة حديثة)',
        stale: 'قراءة قديمة',
        down: 'المصدر غير متاح',
        selected: 'المحدد',
      },
      keyboardNavLabel: 'طلبات الدمج في المشهد',
      focusNone: 'مرّر أو ركّز على طلب دمج لقراءة حالته.',
      keyboardHint: 'مفاتيح الأسهم للتنقل بين طلبات الدمج؛ {Escape} يزيل التحديد.',
      returnTo3d: 'مشهد {3D} متاح',
      fallback: {
        'reduced-motion': 'تقليل الحركة مفعّل، لذا تُعرض القائمة القياسية بدلًا من مشهد {3D}.',
        unsupported: '{WebGL2} غير متاح في هذا المتصفح، لذا تُعرض القائمة القياسية بدلًا منه.',
        'context-lost': 'فُقد سياق الرسوميات، لذا تُعرض القائمة القياسية بدلًا منه.',
        error: 'تعذّر رسم مشهد {3D}، لذا تُعرض القائمة القياسية بدلًا منه.',
      },
    },
    sim: {
      switchLabel: 'مصدر العرض',
      modeObserved: 'القراءات المرصودة',
      modeSimulated: 'جولة محاكاة',
      banner: 'سيناريو مُحاكى — ليس نشاطًا حيًّا. جولة اصطناعية لمصنع البرمجيات؛ لا مستودع أو وكيل حي نشط.',
      playbackLabel: 'شريط زمن المحاكاة',
      play: 'عرض',
      pause: 'إيقاف مؤقت',
      prev: 'الخطوة السابقة',
      next: 'الخطوة التالية',
      reset: 'إعادة البداية',
      speedLabel: 'سرعة العرض',
      scrubLabel: 'خطوة المحاكاة',
      stepCounter: (current, total) => `الخطوة {${current}} من {${total}}`,
      citationLabel: 'مرجع الحدث',
      boardTitle: 'ساحة التسليم (محاكاة)',
      sceneTitle: 'مشهد ساحة التسليم (محاكاة)',
      sceneLabel: (stations, items, agents) => `مشهد ساحة التسليم المحاكى: {${stations}} محطات، و{${items}} عناصر عمل، و{${agents}} مؤشرات وكلاء محاكاة.`,
      keyboardHint: 'مفاتيح الأسهم للتنقل بين عناصر العمل؛ {Escape} يزيل التحديد.',
      stations: {
        dev: 'مكتب التطوير',
        review: 'ساحة المراجعة',
        verify: 'منصة الفحوص',
        gate: 'بوابة الدمج',
      },
      emptyStation: 'لا عناصر عمل في هذه المحطة.',
      agentsTitle: 'وكلاء المحاكاة',
      depsTitle: 'التبعيات',
      depOutcomes: { satisfied: 'مستوفاة', unsatisfied: 'غير مستوفاة', unknown: 'غير معروفة' },
      checks: { passing: 'ناجحة', failing: 'فاشلة', pending: 'قيد الانتظار', not_read: 'غير مقروءة' },
      reviewState: { reviewed_ok: 'مُراجَع (واضح)', changes_needed: 'تعديلات مطلوبة', pending: 'بانتظار المراجعة', not_read: 'غير مقروءة' },
      verification: {
        not_verified: 'غير مُتحقَّق منه (بلاغ وكيل فقط)',
        independently_verified: 'مُتحقَّق منه مستقلًا عبر الفحص والمراجعة',
        unknown: 'التحقق غير معروف',
      },
      verificationLabel: 'التحقق من النتيجة',
      taskStates: { done: 'مُتحقَّق', ready: 'جاهز', blocked: 'مُعاق', unknown: 'غير معروف' },
      taskStateLabel: 'حالة المهمة',
      gateNote: 'بوابة الدمج مقفلة — بانتظار قرار بشري؛ لا يدمج {Kawalys} تلقائيًا أبدًا.',
      agentOutcomes: {
        not_verified: 'غير متحقق',
        independently_verified: 'مدعوم مستقلًا',
        unknown: 'غير معروف',
      },
      legend: {
        ready: 'جاهز للمراجعة',
        draft: 'مسودة في التطوير',
        failing: 'فحص فاشل',
        verified: 'مُتحقَّق مستقلًا',
        stale: 'قديم / غير معروف',
        agent: 'منارة وكيل محاكى',
      },
      beats: {
        intake: 'فُتح طلب دمج مسودة على مكتب التطوير؛ بدأ وكيل البرمجة المحاكى الكتابة.',
        depBlocked: 'قُيِّمت التبعية على {BACK-49} كغير مستوفاة؛ يبقى العنصر معاقًا قبل المراجعة.',
        readyReview: 'زُيل العائق وانتقل طلب الدمج إلى ساحة المراجعة؛ تبقى السلامة غير معروفة دون فحوص.',
        checkFailed: 'سجّلت منصة الفحوص فحصًا فاشلًا؛ يشير مسار العودة إلى مكتب التطوير.',
        verifiedGate: 'نجحت الفحوص وتُحُقِّق من المراجعة البشرية؛ وصل العنصر إلى بوابة الدمج بانتظار قرار بشري.',
        sourceStale: 'أصبحت حداثة المصدر قديمة؛ عاد الحكم السابق فورًا إلى غير معروف.',
      },
    },
  },
};

export const PORTFOLIO_COPY: Readonly<Record<Lang, PortfolioCopy>> = { en, ar };

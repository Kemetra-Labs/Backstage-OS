// BACK-204 H0: Deployment Registry copy. {braces} isolate left-to-right tokens; Latin digits in both languages.
// Read-only: no control here has an action label. Each string is one [English, Arabic] pair, so the two languages cannot
// drift apart in shape; DEPLOYMENTS_COPY picks one side per language.
import type { Lang } from '../../contract/types';
import type { HostCheck, MigrationClass, ReleaseState } from '../../view/deploymentsView';

export interface DeploymentsCopy {
  readonly title: string;
  readonly lede: string;
  readonly marker: string;
  readonly invalid: { readonly title: string; readonly body: string };
  readonly summary: {
    readonly title: string;
    readonly environment: string;
    readonly lastDeployed: string;
    readonly lastDeployedNote: string;
    readonly noneRecorded: string;
    readonly hostNow: string;
    readonly hostNowNote: string;
  };
  readonly ledger: {
    readonly title: string;
    readonly lede: string;
    readonly caption: string;
    readonly release: string;
    readonly state: string;
    readonly images: string;
    readonly migrations: string;
    readonly restorePoint: string;
    readonly gate: string;
    readonly host: string;
    readonly basis: string;
    readonly basisValue: string;
    readonly pr: string;
    readonly bff: string;
    readonly web: string;
    readonly noImages: string;
    readonly noRestorePoint: string;
    readonly migrated: (count: number) => string;
    readonly planned: string;
    readonly planNotRead: string;
    readonly noPlanned: string;
    readonly readAt: string;
  };
  readonly states: Readonly<Record<ReleaseState, string>>;
  readonly stateNotes: Readonly<Record<ReleaseState, string>>;
  readonly modes: Readonly<Record<'deploy' | 'dry-run', string>>;
  readonly gates: Readonly<Record<'reviewed' | 'unverified', string>>;
  readonly classes: Readonly<Record<MigrationClass | 'none', string>>;
  readonly hostChecks: Readonly<Record<HostCheck, string>>;
}

type Pair = readonly [en: string, ar: string];
type Fn<A extends unknown[]> = readonly [en: (...a: A) => string, ar: (...a: A) => string];
type Pairs<T> = { readonly [K in keyof T]: T[K] extends string ? Pair : T[K] extends (...a: infer A) => string ? Fn<A> : Pairs<T[K]> };

const PAIRS: Pairs<DeploymentsCopy> = {
  title: ['Deployment registry', 'سجل النشر'],
  lede: [
    'Which release each environment was recorded as running, with the evidence behind every claim. Read-only: nothing here deploys, approves or changes anything.',
    'أي إصدار سُجّل أنه يعمل في كل بيئة، مع الدليل وراء كل ادعاء. للقراءة فقط: لا ينشر هنا شيء ولا يُعتمد ولا يتغير.',
  ],
  marker: [
    'Demo data: synthetic records shaped like the deploy workflow ledgers, not live telemetry. Read from a committed file; nothing is requested.',
    'بيانات تجريبية: سجلات اصطناعية بشكل سجلات سير عمل النشر، وليست قياسًا حيًا. تُقرأ من ملف محفوظ في المستودع، ولا يُرسل أي طلب.',
  ],
  invalid: {
    title: ['Registry could not be read', 'تعذرت قراءة السجل'],
    body: [
      'The records did not match the expected form, so nothing is shown rather than a guess.',
      'لم تطابق السجلات الشكل المتوقع، لذا لا يُعرض شيء بدلًا من التخمين.',
    ],
  },
  summary: {
    title: ['Environment status', 'حالة البيئة'],
    environment: ['Environment', 'البيئة'],
    lastDeployed: ['Last recorded deploy', 'آخر نشر مسجّل'],
    lastDeployedNote: [
      'From the workflow ledger. It says what a deploy run recorded, not what the host runs now.',
      'من سجل سير العمل. يقول ما سجّلته عملية النشر، وليس ما يعمل على المضيف الآن.',
    ],
    noneRecorded: ['No deploy recorded', 'لا يوجد نشر مسجّل'],
    hostNow: ['Running on the host now', 'يعمل على المضيف الآن'],
    hostNowNote: [
      'Not read. {Kawalys} has no read access to the host, so this is unknown, not healthy. Each release below says what its own host read, if any, showed.',
      'غير مقروء. ليس لدى {Kawalys} إذن قراءة على المضيف، لذا الحالة غير معروفة وليست سليمة. كل إصدار أدناه يذكر ما أظهرته قراءة مضيفه إن وُجدت.',
    ],
  },
  ledger: {
    title: ['Release ledger', 'سجل الإصدارات'],
    lede: [
      'Newest first. A merge, green checks, a planned ledger or a dry run is never shown as deployed: only a live ledger can say that.',
      'الأحدث أولًا. لا يظهر الدمج ولا نجاح الفحوص ولا السجل المخطط ولا التشغيل التجريبي على أنه نشر: وحده السجل الحي يقول ذلك.',
    ],
    caption: ['Releases and what their ledgers recorded', 'الإصدارات وما سجّلته سجلاتها'],
    release: ['Release', 'الإصدار'],
    state: ['Recorded outcome', 'النتيجة المسجّلة'],
    images: ['Image digests', 'بصمات الصور'],
    migrations: ['Migrations', 'ترحيلات البيانات'],
    restorePoint: ['Restore point', 'نقطة الاستعادة'],
    gate: ['Approval gate', 'بوابة الاعتماد'],
    host: ['Host check', 'فحص المضيف'],
    basis: ['Basis', 'الأساس'],
    basisValue: [
      'Declared by the workflow ledger, not read from the host',
      'مُعلن من سجل سير العمل، وليس مقروءًا من المضيف',
    ],
    pr: ['PR', 'طلب الدمج'],
    bff: ['Server', 'الخادم'],
    web: ['Web', 'الواجهة'],
    noImages: ['No digests recorded', 'لم تُسجَّل بصمات'],
    noRestorePoint: ['No restore point recorded', 'لم تُسجَّل نقطة استعادة'],
    migrated: [
      (count) => `${count} applied`,
      (count) => `طُبّق ${count}`,
    ],
    planned: ['Preflight', 'الفحص المسبق'],
    planNotRead: ['Migration plan not recorded', 'خطة الترحيل غير مسجّلة'],
    noPlanned: ['No preflight recorded', 'لا يوجد فحص مسبق مسجّل'],
    readAt: ['Host read', 'قراءة المضيف'],
  },
  states: {
    deployed: ['Deployed', 'نُشر'],
    failed: ['Failed', 'فشل'],
    in_doubt: ['In doubt', 'غير محسوم'],
    rolled_back: ['Rolled back', 'أُعيد إلى الإصدار السابق'],
    owner_decision: ['Owner decision needed', 'يحتاج قرار المالك'],
    refused: ['Refused', 'رُفض'],
    none: ['No deployment recorded', 'لا يوجد نشر مسجّل'],
  },
  stateNotes: {
    deployed: ['The live ledger records a completed deploy.', 'يسجّل السجل الحي نشرًا مكتملًا.'],
    failed: ['The live ledger records a failure.', 'يسجّل السجل الحي فشلًا.'],
    in_doubt: ['The run stopped part-way. What the host runs is unknown.', 'توقفت العملية في منتصفها. ما يعمل على المضيف غير معروف.'],
    rolled_back: ['The deploy was undone. What the host runs now is unknown unless a host read says so.', 'أُلغي النشر. ما يعمل على المضيف الآن غير معروف ما لم تُظهره قراءة للمضيف.'],
    owner_decision: ['The run stopped and waits for the owner.', 'توقفت العملية وتنتظر المالك.'],
    refused: ['The host refused the deploy before changing anything.', 'رفض المضيف النشر قبل تغيير أي شيء.'],
    none: [
      'No live ledger exists. A merge or passing checks do not mean it is deployed.',
      'لا يوجد سجل حي. الدمج أو نجاح الفحوص لا يعنيان أنه نُشر.',
    ],
  },
  modes: {
    deploy: ['Deploy preflight', 'فحص مسبق للنشر'],
    'dry-run': ['Dry run (nothing deployed)', 'تشغيل تجريبي (لم يُنشر شيء)'],
  },
  gates: {
    reviewed: ['Reviewer required: read back', 'مراجع مطلوب: تمت قراءته'],
    unverified: ['Not verified', 'غير متحقق منه'],
  },
  classes: {
    additive: ['Additive', 'إضافية'],
    risky: ['Risky', 'عالية الخطورة'],
    none: ['None pending', 'لا شيء معلّق'],
  },
  hostChecks: {
    not_read: ['Not read', 'غير مقروء'],
    stale: ['Old read, treat as unknown', 'قراءة قديمة، تُعامل كغير معروفة'],
    matches: ['Host reported the same digests', 'أبلغ المضيف بالبصمات نفسها'],
    differs: ['Host reported different digests', 'أبلغ المضيف ببصمات مختلفة'],
  },
};

function side<T>(node: Pairs<T>, i: 0 | 1): T {
  return Object.fromEntries(
    Object.entries(node).map(([k, v]) => {
      if (Array.isArray(v)) return [k, (v as unknown as readonly unknown[])[i]];
      return [k, side(v as Pairs<unknown>, i)];
    }),
  ) as T;
}

export const DEPLOYMENTS_COPY: Readonly<Record<Lang, DeploymentsCopy>> = { en: side(PAIRS, 0), ar: side(PAIRS, 1) };

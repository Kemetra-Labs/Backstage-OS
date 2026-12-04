// BACK-230 item 2a: the Living City list screen. English first, Arabic with the same keys (copy-rules.test.ts). Names, keys and
// repository references are rendered by the screen inside a left-to-right isolate, never as running text; {braces} mark an isolate
// in the copy that takes an argument. Nothing here is a health claim, and Unknown is always said as unknown.
import type { Lang } from '../../contract/types';

export interface CityCopy {
  readonly title: string;
  readonly lede: string;
  readonly demo: string;
  readonly company: string;
  readonly counts: { readonly label: string; readonly buildings: string; readonly floors: string; readonly bridges: string; readonly unknown: string };
  readonly buildings: { readonly title: string; readonly floorsOf: (name: string) => string };
  readonly district: { readonly label: string; readonly unknown: string; readonly why: string };
  readonly topology: Readonly<Record<'none' | 'single-repo' | 'multi-repo', string>>;
  readonly repository: { readonly label: string; readonly whole: string; readonly path: string };
  readonly linkedSources: string;
  readonly noFloors: string;
  readonly noFloorsShort: string;
  readonly bridges: { readonly title: string; readonly between: (a: string, b: string) => string; readonly evidence: string; readonly none: string };
  readonly unknown: {
    readonly title: string;
    readonly lede: string;
    readonly projects: string;
    readonly sources: string;
    readonly locations: string;
    readonly status: Readonly<Record<'unresolved' | 'ambiguous', string>>;
    readonly none: string;
  };
  readonly empty: { readonly title: string; readonly body: string };
  readonly capped: { readonly title: string; readonly body: (limit: number) => string };
  readonly unavailable: { readonly title: string; readonly body: string };
  readonly unreadable: { readonly title: string; readonly body: string };
  /** BACK-230 item 2b: the scene (the immersive view of the same city). Strings only; counts are rendered by the screen. */
  readonly scene: {
    readonly switchLabel: string;
    readonly modeList: string;
    readonly modeScene: string;
    readonly stageLabel: string;
    readonly hint: string;
    readonly floorsLabel: string;
    readonly loading: string;
    readonly retry: string;
    readonly fallback: Readonly<Record<'unsupported' | 'context-lost' | 'error', string>>;
    readonly legend: { readonly label: string; readonly building: string; readonly floor: string; readonly bridge: string; readonly district: string };
    readonly inspector: {
      readonly title: string;
      readonly none: string;
      readonly identity: string;
      readonly parts: string;
      readonly source: string;
      readonly noSource: string;
      readonly elevation: string;
    };
  };
}

const en: CityCopy = {
  title: 'Living City',
  lede: 'Each product you may see is a building, each known part of it a floor, and each link that has evidence a bridge. This list is the whole city, and none of it is a health claim.',
  demo: 'Demo data: synthetic, not live',
  company: 'Company',
  counts: { label: 'In this city', buildings: 'Buildings', floors: 'Floors', bridges: 'Bridges', unknown: 'Unknown items' },
  buildings: { title: 'Buildings', floorsOf: (name) => `Floors of {${name}}` },
  district: {
    label: 'District',
    unknown: 'Unknown',
    why: 'No documented group is recorded for this building, so its district is unknown.',
  },
  topology: { none: 'No repository recorded', 'single-repo': 'One repository', 'multi-repo': 'Several repositories' },
  repository: { label: 'Repository', whole: 'Whole repository', path: 'Path' },
  linkedSources: 'Linked sources',
  noFloors: 'No floor is recorded for this building.',
  noFloorsShort: 'No known parts',
  bridges: {
    title: 'Bridges',
    between: (a, b) => `{${a}} and {${b}}`,
    evidence: 'Evidence: a shared repository',
    none: 'No link between buildings has evidence.',
  },
  unknown: {
    title: 'Unknown',
    lede: 'These are not placed in any building because no verified record places them. Unknown is shown as unknown, never as healthy.',
    projects: 'Projects not placed in a building',
    sources: 'Repositories held by no floor',
    locations: 'Recorded candidates, not confirmed',
    status: { unresolved: 'Unresolved', ambiguous: 'Ambiguous' },
    none: 'Nothing is unplaced.',
  },
  empty: { title: 'Nothing to show in the city', body: 'No product or project is in your view. That is not a claim about what exists.' },
  capped: {
    title: 'The city is not shown',
    body: (limit) => `More than {${limit}} projects are in your view, and a city of only some of them would read as the whole city. Nothing is shown rather than part of it.`,
  },
  unavailable: {
    title: 'The city cannot be shown',
    body: 'The records that place projects in buildings do not hold together with what you can see, so nothing is shown rather than a guess. Every place is unknown, not healthy.',
  },
  unreadable: {
    title: 'The city could not be read',
    body: 'The answer was not in a form we can read, so nothing is shown. Everything is unknown, not healthy.',
  },
  scene: {
    switchLabel: 'View',
    modeList: 'List',
    modeScene: 'City',
    stageLabel: 'Isometric view of the city: one building per product and one floor per known part. The list below says the same.',
    hint: 'Select a building to see it in the Inspector. The arrow keys move between buildings and {Escape} clears the selection.',
    floorsLabel: 'Floors',
    loading: 'Loading the city view.',
    retry: 'Return to the city view',
    fallback: {
      unsupported: 'This browser cannot draw the city view, so only the list is shown.',
      'context-lost': 'The city view was lost, so only the list is shown.',
      error: 'The city view could not start, so only the list is shown.',
    },
    legend: {
      label: 'Legend',
      building: 'Building: a product',
      floor: 'Floor: a known part',
      bridge: 'Bridge: a link with evidence',
      district: 'Dashed edge: the district is unknown',
    },
    inspector: {
      title: 'Inspector',
      none: 'No building is selected.',
      identity: 'Identity',
      parts: 'Known parts',
      source: 'Source',
      noSource: 'No repository recorded',
      elevation: 'Elevation: one band per known part',
    },
  },
};

const ar: CityCopy = {
  title: 'المدينة الحية',
  lede: 'كل منتج يمكنك رؤيته هو مبنى، وكل جزء معروف منه طابق، وكل رابط له دليل جسر. هذه القائمة هي المدينة كاملة، وليس فيها أي ادعاء عن الصحة.',
  demo: 'بيانات تجريبية: اصطناعية وليست حية',
  company: 'الشركة',
  counts: { label: 'في هذه المدينة', buildings: 'المباني', floors: 'الطوابق', bridges: 'الجسور', unknown: 'عناصر غير معروفة' },
  buildings: { title: 'المباني', floorsOf: (name) => `طوابق {${name}}` },
  district: {
    label: 'الحي',
    unknown: 'غير معروف',
    why: 'لا توجد مجموعة موثقة مسجلة لهذا المبنى، لذلك حيّه غير معروف.',
  },
  topology: { none: 'لا يوجد مستودع مسجل', 'single-repo': 'مستودع واحد', 'multi-repo': 'عدة مستودعات' },
  repository: { label: 'المستودع', whole: 'المستودع كاملاً', path: 'المسار' },
  linkedSources: 'مصادر مرتبطة',
  noFloors: 'لا يوجد طابق مسجل لهذا المبنى.',
  noFloorsShort: 'لا توجد أجزاء معروفة',
  bridges: {
    title: 'الجسور',
    between: (a, b) => `{${a}} و{${b}}`,
    evidence: 'الدليل: مستودع مشترك',
    none: 'لا يوجد رابط بين مبانٍ له دليل.',
  },
  unknown: {
    title: 'غير معروف',
    lede: 'هذه العناصر غير موضوعة في أي مبنى لأنه لا يوجد سجل موثق يضعها. غير المعروف يُعرض كغير معروف، ولا يُعرض سليماً أبداً.',
    projects: 'مشاريع غير موضوعة في مبنى',
    sources: 'مستودعات لا يحملها أي طابق',
    locations: 'مرشحات مسجلة وغير مؤكدة',
    status: { unresolved: 'غير محسوم', ambiguous: 'ملتبس' },
    none: 'لا يوجد شيء غير موضوع.',
  },
  empty: { title: 'لا شيء لعرضه في المدينة', body: 'لا يوجد منتج أو مشروع ضمن نطاق رؤيتك. هذا ليس ادعاءً بشأن ما هو موجود.' },
  capped: {
    title: 'المدينة غير معروضة',
    body: (limit) => `يوجد أكثر من {${limit}} مشروعاً ضمن نطاق رؤيتك، ومدينة تضم بعضها فقط ستُقرأ كأنها المدينة كاملة. لا يُعرض شيء بدلاً من عرض جزء منها.`,
  },
  unavailable: {
    title: 'تعذّر عرض المدينة',
    body: 'السجلات التي تضع المشاريع في المباني لا تتسق مع ما يمكنك رؤيته، لذلك لا يُعرض شيء بدلاً من التخمين. كل مكان غير معروف وليس سليماً.',
  },
  unreadable: {
    title: 'تعذّرت قراءة المدينة',
    body: 'الإجابة ليست بصيغة يمكننا قراءتها، لذلك لا يُعرض شيء. كل شيء غير معروف وليس سليماً.',
  },
  scene: {
    switchLabel: 'العرض',
    modeList: 'قائمة',
    modeScene: 'المدينة',
    stageLabel: 'منظور متساوي القياس للمدينة: مبنى لكل منتج وطابق لكل جزء معروف. القائمة أدناه تقول الشيء نفسه.',
    hint: 'اختر مبنى لتراه في المفتش. تنقلك مفاتيح الأسهم بين المباني ويلغي {Escape} التحديد.',
    floorsLabel: 'الطوابق',
    loading: 'جارٍ تحميل عرض المدينة.',
    retry: 'العودة إلى عرض المدينة',
    fallback: {
      unsupported: 'هذا المتصفح لا يستطيع رسم عرض المدينة، لذلك تُعرض القائمة فقط.',
      'context-lost': 'فُقد عرض المدينة، لذلك تُعرض القائمة فقط.',
      error: 'تعذّر بدء عرض المدينة، لذلك تُعرض القائمة فقط.',
    },
    legend: {
      label: 'مفتاح الرموز',
      building: 'مبنى: منتج',
      floor: 'طابق: جزء معروف',
      bridge: 'جسر: رابط له دليل',
      district: 'الحد المتقطع: الحي غير معروف',
    },
    inspector: {
      title: 'المفتش',
      none: 'لا يوجد مبنى محدد.',
      identity: 'الهوية',
      parts: 'الأجزاء المعروفة',
      source: 'المصدر',
      noSource: 'لا يوجد مستودع مسجل',
      elevation: 'المسقط: شريط لكل جزء معروف',
    },
  },
};

export const CITY_COPY: Readonly<Record<Lang, CityCopy>> = { en, ar };

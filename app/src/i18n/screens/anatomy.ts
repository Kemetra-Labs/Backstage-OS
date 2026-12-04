// Workspace Anatomy, first slice: one building of the Living City as its own page. English first, Arabic with the same keys
// (copy-rules.test.ts). Shared words (district, repository, topology, bridges evidence, the capped/unavailable/unreadable states)
// come from CITY_COPY, so a building says the same thing here as in the city. {braces} mark a left-to-right isolate. Nothing here
// is a health claim, and Unknown is always said as unknown.
import type { Lang } from '../../contract/types';

export interface AnatomyCopy {
  readonly title: (name: string) => string;
  readonly lede: string;
  readonly panelTitle: string;
  readonly back: string;
  /** The link from the city to a building's anatomy. */
  readonly open: string;
  readonly counts: { readonly label: string; readonly floors: string; readonly repositories: string; readonly linkedSources: string; readonly bridges: string };
  readonly floors: { readonly title: string; readonly elevationHint: string };
  readonly bridges: { readonly title: string; readonly to: (name: string) => string; readonly none: string };
  readonly notFound: { readonly title: string; readonly body: string };
}

const en: AnatomyCopy = {
  title: (name) => `Anatomy of {${name}}`,
  lede: 'One building of the Living City, with the same facts the city gives for it and nothing more. None of it is a health claim.',
  panelTitle: 'Anatomy',
  back: 'Back to the Living City',
  open: 'Open anatomy',
  counts: { label: 'In this building', floors: 'Floors', repositories: 'Repositories', linkedSources: 'Linked sources', bridges: 'Bridges' },
  floors: { title: 'Floors: the known parts', elevationHint: 'One band per floor, the first in the list at the bottom, as in the city. Select a band to mark its floor in the list.' },
  bridges: { title: 'Bridges from this building', to: (name) => `To {${name}}`, none: 'No link from this building has evidence.' },
  notFound: {
    title: 'This building is not in your view',
    body: 'No product with this id is in the city you can see. That is not a claim about whether it exists.',
  },
};

const ar: AnatomyCopy = {
  title: (name) => `تشريح {${name}}`,
  lede: 'مبنى واحد من المدينة الحية، بالحقائق نفسها التي تذكرها المدينة عنه ولا شيء غيرها. ليس فيها أي ادعاء عن الصحة.',
  panelTitle: 'التشريح',
  back: 'العودة إلى المدينة الحية',
  open: 'فتح التشريح',
  counts: { label: 'في هذا المبنى', floors: 'الطوابق', repositories: 'المستودعات', linkedSources: 'مصادر مرتبطة', bridges: 'الجسور' },
  floors: { title: 'الطوابق: الأجزاء المعروفة', elevationHint: 'شريط لكل طابق، والأول في القائمة في الأسفل كما في المدينة. اختر شريطًا لتمييز طابقه في القائمة.' },
  bridges: { title: 'الجسور من هذا المبنى', to: (name) => `إلى {${name}}`, none: 'لا يوجد رابط من هذا المبنى له دليل.' },
  notFound: {
    title: 'هذا المبنى ليس ضمن نطاق رؤيتك',
    body: 'لا يوجد منتج بهذا المعرّف في المدينة التي يمكنك رؤيتها. هذا ليس ادعاءً بشأن وجوده من عدمه.',
  },
};

export const ANATOMY_COPY: Readonly<Record<Lang, AnatomyCopy>> = { en, ar };

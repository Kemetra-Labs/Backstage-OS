import { useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import { Panel } from '../components/Panel';
import { ScreenHeader } from '../components/ScreenHeader';
import { Segmented } from '../components/Segmented';
import { portfolioView, type ProductFilter } from '../view/portfolioView';
import '../styles/screens/portfolio.css';
import { AttentionEvidence } from './portfolio/AttentionEvidence';
import { GitHubReads } from './portfolio/GitHubReads';
import { ProductEntry } from './portfolio/ProductEntry';
import { hostCopy } from '../i18n/host';
import { hrefFor } from '../nav/routes';

/** Portfolio / Mission Overview (BACK-11): one entry per product and an evidence-linked attention list. */
export function Portfolio() {
  const { shell, lang, persona, world } = useApp();
  const c = hostCopy('PORTFOLIO_COPY', lang);
  const [filter, setFilter] = useState<ProductFilter>('all');
  const v = useMemo(() => portfolioView(world, persona, lang, filter), [world, persona, lang, filter]);
  return (
    <>
      <ScreenHeader title={shell.nav.portfolio} lede={c.lede[persona]} />
      <Segmented<ProductFilter>
        label={c.filter.label}
        value={filter}
        onChange={setFilter}
        options={v.options.map((o) => (o.name ? { value: o.value, label: o.name, lang: 'en' } : { value: o.value, label: c.filter.all }))}
      />
      <section className="pf-products" aria-label={c.productsTitle}>
        {v.products.map((p) => <ProductEntry key={p.id} entry={p} />)}
      </section>
      <Panel id="pf-attention" title={c.attentionList.title} tone="raised" testId="portfolio-attention">
        <AttentionEvidence items={v.attention} empty={v.attentionEmpty} />
      </Panel>
      <GitHubReads />
      {/* BACK-121: the Code Review Room, a read-only drill-down of these reads (outside the panel: the panel itself holds no link). */}
      <p className="pf-review-entry"><a href={hrefFor({ name: 'review' })} data-testid="portfolio-review-entry">{c.review.entry}</a></p>
    </>
  );
}

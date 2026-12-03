import type { SourceTrustState } from '../../view/sourceView';

/** LI-A04: existing source-table colour classes, so only Verified reads as plain ink; nothing is green, nothing unknown looks good. */
export const TRUST_CLASS: Readonly<Record<SourceTrustState, string>> = {
  verified: 'src-fresh-current',
  partial: 'src-fresh-unknown',
  stale: 'src-fresh-stale',
  unknown: 'src-fresh-unknown',
  unavailable: 'src-conn-unavailable',
  failed: 'src-conn-unavailable',
  notApplicable: 'src-conn-not_configured',
  syntheticDemo: 'src-marker',
};

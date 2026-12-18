/**
 * Rules (SPEC §7 "Rules") — the documents every fact cites (`SourceRef.doc`).
 * Official federation documents first, then the reputable explainers used
 * only for "commonly read as" notes (status `secondary`). Retrieved on
 * 2026-10-27 (local copies and extractions: the facts sheets in the plan
 * folder, `matmind-specs/facts-rules-*.md`).
 */
import type { OrgId } from '../../../../shared/rules/types';

export interface RuleDoc {
  /** The federation that publishes it; null for an independent explainer. */
  org: OrgId | null;
  title: string;
  /** The version as the document labels itself, or null. */
  version: string | null;
  /** Publication date (YYYY-MM-DD) as printed or in the file; null when the page carries none. */
  published: string | null;
  url: string;
  kind: 'official' | 'secondary';
}

/** When the sources were read; the screens print it next to every rulebook. */
export const RULES_CHECKED = '2026-10-27';

export const RULE_DOCS = {
  'ibjjf-rules-2024': {
    org: 'ibjjf',
    title: 'IBJJF Rules Book',
    version: '6.1 (June 2024)',
    published: '2024-06-04',
    url: 'https://ibjjf.com/rails/active_storage/blobs/redirect/eyJfcmFpbHMiOnsibWVzc2FnZSI6IkJBaHBBbTRaIiwiZXhwIjpudWxsLCJwdXIiOiJibG9iX2lkIn19--c53798f1b94f5ebc202702cb44e9428a7606a19b/2024JUN_IBJJF_Rules_EN.pdf',
    kind: 'official',
  },
  'ibjjf-update-2024': {
    org: 'ibjjf',
    title: 'IBJJF Rules Update Guide 2024',
    version: null,
    published: '2024-01-01',
    url: 'https://ibjjf.com/rails/active_storage/blobs/redirect/eyJfcmFpbHMiOnsibWVzc2FnZSI6IkJBaHBBbzBWIiwiZXhwIjpudWxsLCJwdXIiOiJibG9iX2lkIn19--79ec22be2b25311df906fecdf6170f477693a391/RULES%20UPDATE%20GUIDE%20-%202024%20-%20Google%20Docs.pdf',
    kind: 'official',
  },
  'ibjjf-poster-2024': {
    org: 'ibjjf',
    title: 'IBJJF illegal techniques poster',
    version: null,
    published: '2024-01-01',
    url: 'https://ibjjf.com/rails/active_storage/blobs/redirect/eyJfcmFpbHMiOnsibWVzc2FnZSI6IkJBaHBBcE1WIiwiZXhwIjpudWxsLCJwdXIiOiJibG9iX2lkIn19--e13c15f6e568323ecea8ef21a102b726067a4540/20240101_GolpesProibidos_EN.pdf',
    kind: 'official',
  },
  'adcc-rules-2026': {
    org: 'adcc',
    title: 'ADCC Rules and Regulations',
    version: null,
    published: '2026-10-18',
    url: 'https://cdn.shopify.com/s/files/1/0679/7950/9959/files/ADCC_Rules_2026_10-19.pdf',
    kind: 'official',
  },
  'adcc-grid-2026': {
    org: 'adcc',
    title: 'ADCC Opens Legal Techniques by Division',
    version: 'updated 7/20/2026',
    published: '2026-07-20',
    url: 'https://cdn.shopify.com/s/files/1/0679/7950/9959/files/2026_Grid_ADCC_Legal_Techs_720_26.pdf',
    kind: 'official',
  },
  'adcc-divisions-2026': {
    org: 'adcc',
    title: 'ADCC weight classes, divisions and categories',
    version: null,
    published: '2026-10-07',
    url: 'https://cdn.shopify.com/s/files/1/0679/7950/9959/files/ADCC_WEIGHT_CLASSES_DIVISIONS_and_CATEGORIES_10.7.26.pdf',
    kind: 'official',
  },
  // The rules page European ADCC Opens link to — undated ("© 2026"); the site
  // blocks automated reads, so the owner pasted it (rules-sources/adcc-europe/).
  'adcc-europe-rules': {
    org: 'adcc',
    title: 'ADCC Rules for Beginners & Intermediate',
    version: null,
    // Undated ("© 2026"); pasted by the owner 2026-10-27.
    published: null,
    url: 'https://adcombat.com/adcc-rules-regulations/adcc-rules-for-beginners-intermediate/',
    kind: 'official',
  },
  'grappling-rules-2026': {
    org: 'grappling',
    title: 'Grappling Industries Rulebook',
    version: '2026/02/09',
    published: '2026-02-09',
    url: 'https://grapplingindustries.com/wp-content/uploads/2026/02/G.I-Rulebook-20260209.pdf',
    kind: 'official',
  },
  'flo-leg-entanglements-2020': {
    org: null,
    title: 'FloGrappling — The Official Leg Entanglement Encyclopedia',
    version: null,
    published: '2020-10-21',
    url: 'https://www.flograppling.com/articles/6801470-the-official-flograppling-leg-entanglement-encyclopedia',
    kind: 'secondary',
  },
} as const satisfies Record<string, RuleDoc>;

export type RuleDocId = keyof typeof RULE_DOCS;

export function isRuleDocId(value: string): value is RuleDocId {
  return Object.hasOwn(RULE_DOCS, value);
}

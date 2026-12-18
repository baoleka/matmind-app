/**
 * Rules (SPEC §7 "Rules") — which federation's rules an Off the mat
 * competition type follows, and in which attire. Tiny and import-light on
 * purpose: Off the mat's Compete view and Today's Rules card import it
 * without the rules model. Open France Judo and JJIF ne-waza aren't taught.
 */
import type { CompTypeId } from '../offmatEntry';
import type { Attire, OrgId } from './types';

export const COMP_TYPE_RULES: Readonly<
  Partial<Record<CompTypeId, { org: OrgId; attire: Attire }>>
> = {
  'ibjjf-gi': { org: 'ibjjf', attire: 'gi' },
  'ibjjf-nogi': { org: 'ibjjf', attire: 'nogi' },
  'adcc-open': { org: 'adcc', attire: 'nogi' },
  'grappling-gi': { org: 'grappling', attire: 'gi' },
  'grappling-nogi': { org: 'grappling', attire: 'nogi' },
};

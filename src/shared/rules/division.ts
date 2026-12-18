/**
 * Rules (SPEC §7 "Rules") — the athlete's division in each federation: the
 * bucket its legality chart reads, masters eligibility, and the match clock.
 *
 * Every federation cuts divisions its own way:
 * - IBJJF: chart columns by belt, age group and attire — white belts (c3),
 *   blue and purple (c4), brown and black (c5) except adult no-gi (c6). Age
 *   counts by birth year.
 * - ADCC European Opens: the level from the belt (white = beginner; blue to
 *   black = advanced / intermediate, one set of rules); masters keep their
 *   level's rules and only fight a longer clock. No-gi only (a reading).
 * - Grappling Industries: the belt in gi, the level in no-gi (white =
 *   beginner, blue = intermediate, purple and up = advanced) — so a purple
 *   belt sits in c3 in gi but c4 in no-gi.
 *
 * Masters is a choice (`RulesProfile.masters`): an eligible athlete may still
 * enter adult. With only a year of birth, eligibility is by calendar year —
 * exact for IBJJF; ADCC and Grappling Industries count the age on the day
 * (the screen says so). Pure.
 */
import { ADCC_OPEN_CLOCK, type AdccBucket } from './orgs/adcc';
import { GRAPPLING_CLOCK, type GrapplingBucket } from './orgs/grappling';
import { IBJJF_DURATIONS, IBJJF_MASTER2_AGE, type IbjjfBucket } from './orgs/ibjjf';
import {
  ORG_IDS,
  type Attire,
  type Fact,
  type MatchClock,
  type OrgId,
  type RulesProfile,
} from './types';

/** The age reached in `year` — IBJJF's rule; an approximation for the others. */
export function ageInYear(born: number, year: number): number {
  return year - born;
}

/** Old enough for masters (30 in all three federations) in `year`. */
export function mastersEligible(profile: RulesProfile, year: number, mastersAge = 30): boolean {
  return profile.born !== null && ageInYear(profile.born, year) >= mastersAge;
}

/** Competes in masters: chose it, and is old enough. */
export function entersMasters(profile: RulesProfile, year: number): boolean {
  return profile.masters && mastersEligible(profile, year);
}

/** Competes in ADCC masters: chose it once eligible (it changes the clock, not the rules). */
export function adccMasters(profile: RulesProfile, year: number): boolean {
  return entersMasters(profile, year);
}

export function ibjjfBucket(profile: RulesProfile, attire: Attire, year: number): IbjjfBucket {
  switch (profile.belt) {
    case 'white':
      return 'c3';
    case 'blue':
    case 'purple':
      return 'c4';
    case 'brown':
    case 'black':
      return attire === 'nogi' && !entersMasters(profile, year) ? 'c6' : 'c5';
  }
}

/**
 * The European Opens' rules for the athlete: white belts the beginners',
 * the rest the advanced / intermediate ones — masters likewise ("Masters
 * Beginner categories will use (BEGINNERS rules)"), so age plays no part.
 */
export function adccBucket(profile: RulesProfile): AdccBucket {
  return profile.belt === 'white' ? 'beg' : 'ai';
}

/**
 * The European Opens' clock row: adult beginners 5 min, advanced,
 * intermediate and masters 6 — null for a masters beginner, whom the page
 * gives both ("ADVANCED, INTERMEDIATE & MASTERS" 6 min; "Masters Beginner
 * categories will use (BEGINNERS rules)", whose clock is 5): never quizzed.
 */
export function adccClockRow(profile: RulesProfile, year: number): AdccBucket | null {
  const masters = adccMasters(profile, year);
  if (profile.belt !== 'white') return 'ai';
  return masters ? null : 'beg';
}

export function grapplingBucket(profile: RulesProfile, attire: Attire): GrapplingBucket {
  const { belt } = profile;
  if (belt === 'white') return 'c2';
  if (attire === 'gi') return belt === 'blue' || belt === 'purple' ? 'c3' : 'c4_gi';
  return belt === 'blue' ? 'c3' : 'c4_nogi';
}

/** The bucket a federation's chart reads for this athlete, attire and year. */
export function bucketFor(org: OrgId, profile: RulesProfile, attire: Attire, year: number): string {
  switch (org) {
    case 'ibjjf':
      return ibjjfBucket(profile, attire, year);
    case 'adcc':
      return adccBucket(profile);
    case 'grappling':
      return grapplingBucket(profile, attire);
  }
}

/**
 * ADCC Opens are read as no-gi: a gi view has no ADCC division. A reading,
 * not a rule — its divisions have no gi split, but its rules' overview says
 * "Gi, Wrestling shoes are optional" (facts OQ-7).
 */
export function orgAttires(org: OrgId): readonly Attire[] {
  return org === 'adcc' ? ['nogi'] : ['gi', 'nogi'];
}

/**
 * IBJJF's duration row for the athlete: `adult_<belt>`, `master1_<belt>` or
 * `masters2plus` (Masters 2–7 share one length).
 */
export function ibjjfClockRow(profile: RulesProfile, year: number): string {
  if (!entersMasters(profile, year) || profile.born === null) return `adult_${profile.belt}`;
  return ageInYear(profile.born, year) >= IBJJF_MASTER2_AGE
    ? 'masters2plus'
    : `master1_${profile.belt}`;
}

const asClock = (fact: Fact<number>): Fact<MatchClock> => ({
  ...fact,
  value: { minutes: fact.value },
});

/**
 * The athlete's match clock in a federation (its regular rounds); null where
 * the rules read both ways (an ADCC masters beginner, `adccClockRow`).
 */
export function matchClockFor(
  org: OrgId,
  profile: RulesProfile,
  year: number,
): Fact<MatchClock> | null {
  switch (org) {
    case 'ibjjf': {
      const masters = entersMasters(profile, year) && profile.born !== null;
      if (!masters) return asClock(IBJJF_DURATIONS.adult[profile.belt]);
      return ageInYear(profile.born ?? year, year) >= IBJJF_MASTER2_AGE
        ? asClock(IBJJF_DURATIONS.masters2plus)
        : asClock(IBJJF_DURATIONS.master1[profile.belt]);
    }
    case 'adcc': {
      const row = adccClockRow(profile, year);
      return row === null ? null : ADCC_OPEN_CLOCK[row];
    }
    case 'grappling':
      return GRAPPLING_CLOCK;
  }
}

/**
 * Every bucket key a question can name that applies to this athlete in
 * `year` — each federation's bucket in each of its attires, IBJJF's clock
 * row and ADCC's clock row, when it has one (questions.ts `RuleItem.bucket`).
 * An athlete with no profile yet has none: only the questions for everyone
 * apply.
 */
export function itemBuckets(profile: RulesProfile | null, year: number): ReadonlySet<string> {
  const out = new Set<string>();
  if (profile === null) return out;
  for (const org of ORG_IDS) {
    for (const attire of orgAttires(org))
      out.add(`${org}:${bucketFor(org, profile, attire, year)}`);
  }
  out.add(`ibjjf-clock:${ibjjfClockRow(profile, year)}`);
  const adccClock = adccClockRow(profile, year);
  if (adccClock !== null) out.add(`adcc-clock:${adccClock}`);
  return out;
}

/** Whether a question applies to the athlete (`itemBuckets`). */
export function appliesTo(item: { bucket: string | null }, buckets: ReadonlySet<string>): boolean {
  return item.bucket === null || buckets.has(item.bucket);
}

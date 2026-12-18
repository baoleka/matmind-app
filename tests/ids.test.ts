/**
 * F1 tests — sanitizeId parity with legacy tools/quiz.py sanitize_id
 * (SPEC §3) and concept-name normalization (SPEC §12.5).
 */
import { describe, expect, it } from 'vitest';
import { conceptId, normalizeConceptName, sanitizeId } from '../src/shared/ids';

describe('sanitizeId (legacy parity)', () => {
  it('keeps / verbatim (real id)', () => {
    expect(sanitizeId('Entry from Half Guard / Failed Butterfly')).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
  });

  it('keeps & verbatim (real id)', () => {
    expect(sanitizeId('Stance & Grip Fighting')).toBe('stance_&_grip_fighting');
  });

  it('keeps leading digits and converts hyphens (real id)', () => {
    expect(sanitizeId('3-Joint Rule')).toBe('3_joint_rule');
    expect(sanitizeId('3 Joint Rule')).toBe('3_joint_rule');
  });

  it('keeps periods verbatim', () => {
    expect(sanitizeId('Mr. Smash Pass')).toBe('mr._smash_pass');
  });

  it('strips apostrophes', () => {
    expect(sanitizeId("D'Arce Choke")).toBe('darce_choke');
  });

  it('replaces ALL spaces and hyphens, not just the first', () => {
    expect(sanitizeId('De La Riva')).toBe('de_la_riva');
    expect(sanitizeId('Half-Guard Knee-Cut')).toBe('half_guard_knee_cut');
  });

  it('is idempotent on its own output (safe to re-apply to ids)', () => {
    for (const name of [
      'Entry from Half Guard / Failed Butterfly',
      'Stance & Grip Fighting',
      '3-Joint Rule',
      "D'Arce Choke",
    ]) {
      const once = sanitizeId(name);
      expect(sanitizeId(once)).toBe(once);
    }
  });
});

describe('normalizeConceptName / conceptId (§12.5)', () => {
  it('turns " vs. " into " vs " so mapping ids resolve', () => {
    expect(normalizeConceptName('Single vs. Double Lever Control')).toBe(
      'Single vs Double Lever Control',
    );
    expect(conceptId('Single vs. Double Lever Control')).toBe('single_vs_double_lever_control');
    expect(conceptId('Direct vs. Proxy Control')).toBe('direct_vs_proxy_control');
  });

  it('strips other periods', () => {
    expect(normalizeConceptName('Yes, And...')).toBe('Yes, And');
    expect(conceptId('Yes, And...')).toBe('yes,_and');
  });

  it('leaves period-free names untouched', () => {
    expect(conceptId('Last Mile Problem')).toBe('last_mile_problem');
    expect(conceptId('3 Joint Rule')).toBe('3_joint_rule');
  });
});

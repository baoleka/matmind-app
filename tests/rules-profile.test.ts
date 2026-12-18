/**
 * shared/rules/profile.ts — the athlete profile from Off the mat's `profile`
 * scope (SPEC §3): belt, year of birth, masters; tolerant of junk; and the
 * registry's belts equal the rules model's.
 */
import { describe, expect, it } from 'vitest';
import { PROFILE_BELTS, offmatValueText } from '../src/shared/offmatEntry';
import { readRulesProfile } from '../src/shared/rules/profile';
import { BELTS } from '../src/shared/rules/types';

const row = (key: string, value: string, scope = 'profile') => ({ scope, key, value });

describe('readRulesProfile', () => {
  it('no belt yet: no profile', () => {
    expect(readRulesProfile([])).toBeNull();
    expect(readRulesProfile([row('born', '1993')])).toBeNull();
  });

  it('reads belt, year of birth and masters', () => {
    expect(
      readRulesProfile([row('belt', '"blue"'), row('born', '1993'), row('masters', 'true')]),
    ).toEqual({ belt: 'blue', born: 1993, masters: true });
    expect(readRulesProfile([row('belt', '"purple"')])).toEqual({
      belt: 'purple',
      born: null,
      masters: false,
    });
  });

  it('skips junk, other scopes and cleared inputs', () => {
    expect(
      readRulesProfile([
        row('belt', '"blue"'),
        row('belt', '"grey"', '2026-10-26'),
        row('born', '"1993"'),
        row('masters', 'null'),
        row('club.s1.day', '2'),
      ]),
    ).toEqual({ belt: 'blue', born: null, masters: false });
  });

  it('the writer refuses what the reader would skip', () => {
    expect(offmatValueText('profile', 'belt', 'blue')).toBe('"blue"');
    expect(() => offmatValueText('profile', 'belt', 'grey')).toThrow(RangeError);
    expect(() => offmatValueText('profile', 'born', 1890)).toThrow(RangeError);
    expect(offmatValueText('profile', 'masters', null)).toBe('null');
  });

  it("the registry's belts are the rules model's", () => {
    expect([...PROFILE_BELTS]).toEqual([...BELTS]);
  });
});

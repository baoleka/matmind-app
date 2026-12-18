/**
 * shared/offmatEntry.ts — THE off-mat entry contract (SPEC §3 offmat_entries):
 * scopes, the append-only key registry, canonical value text (the writer and
 * the strict push schema share one rule, so nothing dead-letters) and the
 * tolerant read.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  compScope,
  isOffmatEntryText,
  isOffmatKey,
  NOTES_MAX,
  OFFMAT_VALUE_TEXT_MAX,
  offmatKeys,
  offmatScopeKind,
  offmatValueText,
  PLAN_TEXT_MAX,
  PROFILE_SCOPE,
  readOffmatValue,
  type OffmatValue,
} from '../src/shared/offmatEntry';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEEK = '2026-10-26';
const COMP = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VW');

/** A valid value for every registered key. */
function sample(key: string): OffmatValue {
  if (/^(deload|hill\.|check\.)/.test(key)) return true;
  if (key.startsWith('done.')) return 3;
  if (key.startsWith('rpe.')) return 7;
  if (key === 'notes') return 'Felt sharp; left knee a bit sore.';
  if (key.startsWith('dist.')) return 950;
  if (key.startsWith('hr.')) return 172;
  if (key === 'hiit.rounds') return 8;
  if (key === 'hiit.blocks') return 2;
  if (key.endsWith('.pullVariant')) return 'row';
  if (key.startsWith('force.')) return 12;
  if (key.startsWith('weight.')) return 81.5;
  if (key.endsWith('.day')) return 2;
  if (key.endsWith('.start') || key.endsWith('.end')) return '19:00';
  if (key === 'spar') return 's4';
  if (key === 'fcmax') return 186;
  if (key === 'gi') return 1.5;
  if (key === 'belt') return 'blue';
  if (key === 'born') return 1993;
  if (key === 'masters') return true;
  if (key === 'name') return 'Autumn Open';
  if (key === 'date') return '2026-11-21';
  if (key === 'type') return 'ibjjf-gi';
  if (key === 'state') return 'archived';
  if (key.startsWith('plan.') || key === 'result') return 'Pull guard, take the back.';
  throw new Error(`no sample for ${key}`);
}

const SCOPES = { week: WEEK, profile: PROFILE_SCOPE, comp: COMP } as const;

describe('scopes', () => {
  it('a week is its local Monday; profile; comp:<ULID>', () => {
    expect(offmatScopeKind('2026-10-26')).toBe('week');
    expect(offmatScopeKind('2026-12-28')).toBe('week');
    expect(offmatScopeKind('profile')).toBe('profile');
    expect(offmatScopeKind(COMP)).toBe('comp');
  });

  it('rejects other days, malformed keys and bad ULIDs', () => {
    for (const bad of [
      '',
      '2026-10-27', // a Tuesday
      '2026-02-30',
      'Profile',
      'comp:',
      'comp:01jbq8z9k3m4n5p6q7r8s9t0vw', // lower case
      'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0V', // 25 characters
      'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VI', // I is not Crockford
      'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VU', // U is not Crockford
    ]) {
      expect(offmatScopeKind(bad), bad).toBeNull();
    }
  });
});

describe('the registry (append-only: removing or renaming a key breaks old bundles)', () => {
  it('pins every week key', () => {
    const sessions = ['run1', 'run2', 'hiit', 'force1', 'force2'];
    const expected = [
      ...sessions.flatMap((id) => [`done.${id}`, `rpe.${id}`]),
      'rpe.s1',
      'rpe.s2',
      'rpe.s3',
      'rpe.s4',
      'deload',
      'notes',
      ...['run1', 'run2'].flatMap((id) => [
        `hill.${id}`,
        ...[0, 1, 2, 3, 4, 5].map((i) => `dist.${id}.${i}`),
        `hr.${id}.end`,
        `hr.${id}.after`,
      ]),
      'hiit.rounds',
      'hiit.blocks',
      ...['force1', 'force2'].flatMap((id) => [
        ...['neckBridge', 'oneLegBridge', 'pushUp', 'pull', 'sidePlank', 'neckHold'].map(
          (ex) => `force.${id}.${ex}`,
        ),
        `force.${id}.pullVariant`,
      ]),
      'weight.fasted',
      'weight.afternoon',
    ];
    expect(offmatKeys('week')).toEqual(expected);
  });

  it('pins every profile and competition key', () => {
    expect(offmatKeys('profile')).toEqual([
      ...['s1', 's2', 's3', 's4'].flatMap((id) => [
        `club.${id}.day`,
        `club.${id}.start`,
        `club.${id}.end`,
      ]),
      'spar',
      'fcmax',
      'gi',
      'belt',
      'born',
      'masters',
    ]);
    expect(offmatKeys('comp')).toEqual([
      'name',
      'date',
      'type',
      'state',
      ...['p1', 'p2', 'p3', 'd1', 'a1', 'a2', 'a3', 'a4', 'a5', 'j1', 'j2', 'j3', 'j4', 'j5'].map(
        (id) => `check.${id}`,
      ),
      'plan.entry',
      'plan.target1',
      'plan.target2',
      'plan.exit',
      'result',
    ]);
  });

  it('a key belongs to its scope kind only', () => {
    expect(isOffmatKey(WEEK, 'notes')).toBe(true);
    expect(isOffmatKey(PROFILE_SCOPE, 'notes')).toBe(false);
    expect(isOffmatKey(WEEK, 'spar')).toBe(false);
    expect(isOffmatKey(COMP, 'rpe.s1')).toBe(false);
    for (const unknown of ['rpe.s5', 'done.run3', 'dist.run1.6', 'force.force1.squat', 'x']) {
      expect(isOffmatKey(WEEK, unknown), unknown).toBe(false);
    }
  });
});

describe('canonical text (writer) and the strict check (push schema) agree', () => {
  it('every key accepts its sample value and null, and reads it back', () => {
    for (const [kind, scope] of Object.entries(SCOPES)) {
      for (const key of offmatKeys(kind as keyof typeof SCOPES)) {
        const value = sample(key);
        const text = offmatValueText(scope, key, value);
        expect(isOffmatEntryText(scope, key, text), `${scope} ${key}`).toBe(true);
        expect(readOffmatValue(scope, key, text), `${scope} ${key}`).toEqual(value);
        expect(offmatValueText(scope, key, null)).toBe('null');
        expect(isOffmatEntryText(scope, key, 'null')).toBe(true);
        expect(readOffmatValue(scope, key, 'null')).toBeNull();
      }
    }
  });

  it('refuses values out of range or of the wrong type, before anything is written', () => {
    const bad: [string, string, unknown][] = [
      [WEEK, 'rpe.s1', 0],
      [WEEK, 'rpe.s1', 11],
      [WEEK, 'rpe.run1', 7.5],
      [WEEK, 'rpe.run1', '7'],
      [WEEK, 'done.hiit', 7],
      [WEEK, 'done.hiit', -1],
      [WEEK, 'dist.run1.0', 0],
      [WEEK, 'dist.run1.0', 2501],
      [WEEK, 'hr.run2.end', 29],
      [WEEK, 'hiit.rounds', 3],
      [WEEK, 'hiit.blocks', 5],
      [WEEK, 'force.force1.pushUp', 1000],
      [WEEK, 'force.force2.pullVariant', 'chin'],
      [WEEK, 'weight.fasted', 29.9],
      [WEEK, 'weight.afternoon', 250.1],
      [WEEK, 'deload', false],
      [WEEK, 'notes', 'x'.repeat(NOTES_MAX + 1)],
      [PROFILE_SCOPE, 'club.s1.start', '24:00'],
      [PROFILE_SCOPE, 'club.s1.start', '7:00'],
      [PROFILE_SCOPE, 'club.s2.day', 7],
      [PROFILE_SCOPE, 'spar', 's5'],
      [PROFILE_SCOPE, 'fcmax', 99],
      [PROFILE_SCOPE, 'gi', 0.4],
      [COMP, 'date', '2026-02-30'],
      [COMP, 'type', 'naga'],
      [COMP, 'state', 'paused'],
      [COMP, 'plan.entry', 'y'.repeat(PLAN_TEXT_MAX + 1)],
    ];
    for (const [scope, key, value] of bad) {
      expect(
        () => offmatValueText(scope, key, value as OffmatValue),
        `${key} ${String(value)}`,
      ).toThrow(RangeError);
      expect(isOffmatEntryText(scope, key, JSON.stringify(value)), key).toBe(false);
    }
  });

  it('a circuit count of 0 is a count (none managed), as in the planner (review s3)', () => {
    expect(offmatValueText(WEEK, 'force.force1.pushUp', 0)).toBe('0');
    expect(isOffmatEntryText(WEEK, 'force.force2.neckHold', '0')).toBe(true);
    expect(() => offmatValueText(WEEK, 'force.force1.pushUp', -1)).toThrow(RangeError);
  });

  it('refuses unknown entries and scopes', () => {
    expect(() => offmatValueText(WEEK, 'rpe.s5', 5)).toThrow(RangeError);
    expect(() => offmatValueText('2026-10-27', 'notes', 'x')).toThrow(RangeError);
    expect(isOffmatEntryText('2026-10-27', 'notes', '"x"')).toBe(false);
    expect(isOffmatEntryText(PROFILE_SCOPE, 'notes', '"x"')).toBe(false);
  });

  it('refuses non-canonical text even when the value is valid', () => {
    for (const text of [' 8', '8 ', '8.0', '1e1', '08', '+8', '-0']) {
      expect(isOffmatEntryText(WEEK, 'rpe.s1', text), text).toBe(false);
    }
    expect(isOffmatEntryText(WEEK, 'done.run1', '-0')).toBe(false);
    expect(isOffmatEntryText(WEEK, 'weight.fasted', '81.50')).toBe(false);
    expect(isOffmatEntryText(WEEK, 'weight.fasted', '81.5')).toBe(true);
    expect(isOffmatEntryText(WEEK, 'notes', '"a"')).toBe(true);
    expect(isOffmatEntryText(WEEK, 'notes', '"\\u0061"')).toBe(false);
    expect(isOffmatEntryText(WEEK, 'notes', 'not json')).toBe(false);
  });

  it('clears with whitespace-only text; an empty string is never stored', () => {
    expect(offmatValueText(WEEK, 'notes', '')).toBe('null');
    expect(offmatValueText(WEEK, 'notes', '  \n ')).toBe('null');
    expect(offmatValueText(COMP, 'name', ' ')).toBe('null');
    expect(isOffmatEntryText(WEEK, 'notes', '""')).toBe(false);
  });

  it('a note with escapes, emoji and a lone surrogate round-trips within the text cap', () => {
    const note = `${'"quoted"\\ back\\slash\n'.repeat(150)}🥋 \uD800 end`.slice(0, NOTES_MAX);
    const text = offmatValueText(WEEK, 'notes', note);
    expect(text.length).toBeLessThanOrEqual(OFFMAT_VALUE_TEXT_MAX);
    expect(isOffmatEntryText(WEEK, 'notes', text)).toBe(true);
    expect(readOffmatValue(WEEK, 'notes', text)).toBe(note);
    const worst = offmatValueText(WEEK, 'notes', '\u0001'.repeat(NOTES_MAX));
    expect(worst.length).toBeLessThanOrEqual(OFFMAT_VALUE_TEXT_MAX);
    expect(isOffmatEntryText(WEEK, 'notes', `${'"'}${'a'.repeat(OFFMAT_VALUE_TEXT_MAX)}"`)).toBe(
      false,
    );
  });
});

describe('the tolerant read', () => {
  it('returns null for anything it cannot trust, never throws', () => {
    expect(readOffmatValue(WEEK, 'rpe.s1', '{')).toBeNull();
    expect(readOffmatValue(WEEK, 'rpe.s1', '12')).toBeNull();
    expect(readOffmatValue(WEEK, 'rpe.s9', '5')).toBeNull();
    expect(readOffmatValue('nope', 'rpe.s1', '5')).toBeNull();
    expect(readOffmatValue(WEEK, 'rpe.s1', '5')).toBe(5);
  });
});

describe('the module stays small and import-light (it rides the entry chunk)', () => {
  it('imports only ./day', () => {
    const src = readFileSync(join(ROOT, 'src/shared/offmatEntry.ts'), 'utf8');
    const imports = [...src.matchAll(/^import[^;]*from\s+'([^']+)'/gm)].map((m) => m[1]);
    expect(imports).toEqual(['./day']);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });
});

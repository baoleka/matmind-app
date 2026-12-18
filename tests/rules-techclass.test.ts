/**
 * shared/rules/techClass.ts — the technique page's competition line reads
 * a technique's rule from its name (SPEC §7 "Rules"): the names people use
 * map to the right class; defences, escapes, counters, other card types
 * and the look-alikes (a scissor SWEEP, single leg X, a twister hook) map
 * to nothing — a wrong line would teach a wrong rule.
 */
import { describe, expect, it } from 'vitest';
import { techClassOf } from '../src/shared/rules/techClass';

describe('techClassOf', () => {
  it.each([
    ['Heel Hook', 'submission', 'heel_hook'],
    ['Inside heel hook from the saddle', '', 'heel_hook'],
    ['Ankle Lock', 'submission', 'straight_ankle_lock'],
    ['Straight ankle lock from SLX', null, 'straight_ankle_lock'],
    ['Achilles lock', 'submission', 'straight_ankle_lock'],
    ['Estima lock', null, 'toe_hold'],
    ['Toe hold', 'submission', 'toe_hold'],
    ['Kneebar from SLX', 'submission', 'knee_bar'],
    ['Calf slicer', 'submission', 'calf_slicer'],
    ['Bicep slicer', 'submission', 'bicep_slicer'],
    ['Z-lock', 'submission', 'knee_twisting_lock'],
    ['Wrist lock from closed guard', 'submission', 'wrist_lock'],
    ['Can opener', 'submission', 'can_opener'],
    ['Full nelson', 'submission', 'neck_crank'],
    ['Twister', 'submission', 'spinal_lock'],
    ['Kani basami', 'takedown', 'scissor_takedown'],
    ['Flying scissor', 'takedown', 'scissor_takedown'],
    ['Jump to closed guard', '', 'jumping_closed_guard'],
    ['Single leg, head outside', 'takedown', 'head_outside_single'],
    ['Slam', '', 'slam'],
  ] as const)('%s (%s) → %s', (name, type, expected) => {
    expect(techClassOf(name, type)).toBe(expected);
  });

  it.each([
    ['Heel hook defence', ''],
    ['Heel hook defense', 'submission'],
    ['Heel hook escape', 'escape'],
    ['Kneebar counter', 'submission'],
    ['Escaping the toe hold', null],
    ['Scissor sweep', 'sweep'],
    ['Scissor sweep', ''],
    ['Single leg X entry', ''],
    ['Single leg takedown', 'takedown'],
    ['Twister hook to the back', ''],
    ['Armbar from guard', 'submission'],
    ['Rear Naked Choke', 'submission'],
    ['Heel hook', 'sweep'],
    ['Heel hook', 'reference'],
    ['', 'submission'],
  ] as const)('%s (%s) → nothing', (name, type) => {
    expect(techClassOf(name, type)).toBeNull();
  });

  describe('round 3 of the facts: never a wrong line', () => {
    it('a bare "neck crank" names no class (the class is the full-nelson type); a full nelson does', () => {
      expect(techClassOf('Neck crank', 'submission')).toBeNull();
      // A crucifix or crossface name names no class (see techClass.ts).
      expect(techClassOf('Crucifix neck crank', 'submission')).toBeNull();
      expect(techClassOf('Full nelson', 'submission')).toBe('neck_crank');
    });

    it('a name naming two rules gives no line (a scissor entry to a heel hook is not just a heel hook)', () => {
      expect(techClassOf('Kani basami heel hook', 'takedown')).toBeNull();
      expect(techClassOf('Flying scissor heel hook', '')).toBeNull();
      expect(techClassOf('Scissor takedown to heel hook', 'takedown')).toBeNull();
    });

    it('a qualified ankle lock or toe hold shows no line: the name can’t tell the IBJJF row (3 or 16; 15 or 20)', () => {
      for (const name of ['Rolling ankle lock', 'Ankle lock roll', 'Rotational ankle lock']) {
        expect(techClassOf(name, 'submission'), name).toBeNull();
      }
      for (const name of ['Outward toe hold', 'Outside toe hold']) {
        expect(techClassOf(name, 'submission'), name).toBeNull();
      }
      expect(techClassOf('Straight ankle lock', 'submission')).toBe('straight_ankle_lock');
      expect(techClassOf('Toe hold', 'submission')).toBe('toe_hold');
    });

    it('a hip lock THROW is no knee-twisting lock: that class only on submission or untyped cards', () => {
      expect(techClassOf('Hip lock throw', 'takedown')).toBeNull();
      expect(techClassOf('Hip lock', 'takedown')).toBeNull();
      expect(techClassOf('Z-lock', 'submission')).toBe('knee_twisting_lock');
    });
  });

  describe('reviews s4 and s5: any roll, turn or direction in the name — no line', () => {
    it('an ankle lock named with a roll or a turn anywhere: no line, whichever way it reads', () => {
      for (const name of [
        'Imanari roll to straight ankle lock',
        'Imanari roll to ankle lock',
        'Back roll to ankle lock',
        'Granby roll to foot lock',
        'Ankle lock, turn to the outside',
        'Straight ankle lock, turning toward the free foot',
        'Straight foot lock turning in the direction of the free foot',
        'Ankle lock turning to the inside',
        'Ankle lock (rolling version)',
        'Ankle lock rolls',
        'Ankle lock roll 2',
        'Rolling Achilles lock',
      ]) {
        expect(techClassOf(name, 'submission'), name).toBeNull();
      }
    });

    it('a toe hold with a direction anywhere: no line', () => {
      for (const name of [
        'Toe hold outside ashi',
        'Toe hold (outside)',
        'Toe hold, outside version',
        'Toe hold pushing the foot outward',
        'Toe hold with outward pressure',
        'Toe hold outwards',
        'Inside toe hold',
      ]) {
        expect(techClassOf(name, ''), name).toBeNull();
      }
    });

    it('a hip lock (a throw or a leg lock?) shows no line; a Z-lock is the knee-twisting lock', () => {
      for (const name of ['Hip lock', 'Hip lock throw', 'Hip lock takedown', 'Hip lock toss']) {
        expect(techClassOf(name, ''), name).toBeNull();
      }
      expect(techClassOf('Z-lock', 'submission')).toBe('knee_twisting_lock');
      expect(techClassOf('Z lock from the saddle', '')).toBe('knee_twisting_lock');
    });
  });
});

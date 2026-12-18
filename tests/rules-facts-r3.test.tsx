/**
 * Rules content — the third independent read against the official
 * documents (2026-10-27, round 3): the wording fixed after round 2,
 * re-read. Each test pins the corrected reading (IBJJF pp. 26–33; ADCC
 * rules pp. 2, 14 and the Opens grid; Grappling Industries §6.4).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/db/rules', () => ({ recordRuleAnswer: vi.fn(), loadRuleAnswers: vi.fn() }));
vi.mock('../src/app/db/offmat', () => ({ setOffmatEntries: vi.fn(), loadOffmatRows: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { EXPLAINERS } = await import('../src/app/screens/rules/content/explainers');
const { questionView } = await import('../src/app/screens/rules/content/questions');
const labels = await import('../src/app/screens/rules/content/labels');
const { RULES_COPY } = await import('../src/app/screens/rules/rulesCopy');
const { RULES_ENTRY_COPY } = await import('../src/app/screens/rules/rulesEntryCopy');
const { OFFMAT_COMPETE_COPY } = await import('../src/app/screens/offmat/offmatCopy');
const { searchTechniques } = await import('../src/app/screens/rules/rulesModel');
const { buildRuleItems } = await import('../src/shared/rules/questions');

const view = (id: string) => {
  const item = buildRuleItems().find((i) => i.id === id);
  if (item === undefined) throw new Error(`no question ${id}`);
  return questionView(item);
};

describe('round 3', () => {
  it('"Can I…?": a scissor sweep, a leg-scissor choke or a twister hook name nothing', () => {
    expect(searchTechniques('scissor sweep')).toEqual([]);
    expect(searchTechniques('leg scissor choke')).toEqual([]);
    expect(searchTechniques('twister hook')).toEqual([]);
    // The bare words still find their rows by name.
    expect(searchTechniques('scissor')).toContain('scissor_takedown');
    expect(searchTechniques('twister')).toContain('spinal_lock');
  });

  it('"Can I…?" finds plurals and questions again; a word inside a name never matches alone (review s3)', () => {
    for (const [query, tech] of [
      ['heel hooks', 'heel_hook'],
      ['are heel hooks legal', 'heel_hook'],
      ['knee bars', 'knee_bar'],
      ['kneebars', 'knee_bar'],
      ['toe holds', 'toe_hold'],
      ['ankle locks', 'straight_ankle_lock'],
      ['can openers', 'can_opener'],
      ['twisters', 'spinal_lock'],
    ] as const) {
      expect(searchTechniques(query), query).toContain(tech);
    }
    expect(searchTechniques('choke')).not.toContain('spinal_lock');
  });

  it('review s4: a plural stem is a whole word, never a free prefix; a keyword’s own word still counts', () => {
    expect(searchTechniques('chokes')).not.toContain('throat_attack');
    expect(searchTechniques('s').length).toBeLessThan(22);
    expect(searchTechniques('es').length).toBeLessThan(22);
    expect(searchTechniques('basami')).toEqual(['scissor_takedown']);
    expect(searchTechniques('squeeze')).toContain('kidney_squeeze');
    expect(searchTechniques('nelson')).toContain('neck_crank');
  });

  it('a generic word inside another technique’s name names nothing ("half nelson", "arm triangle squeeze")', () => {
    expect(searchTechniques('half nelson')).toEqual([]);
    expect(searchTechniques('arm triangle squeeze')).toEqual([]);
    expect(searchTechniques('jump to single leg x')).toEqual([]);
    expect(searchTechniques('jump')).toContain('jumping_closed_guard');
  });

  it('review s5: the plain phrasings find their row; judo reaps and hip-lock throws name nothing', () => {
    for (const [query, tech] of [
      ['jump closed guard', 'jumping_closed_guard'],
      ['jump into closed guard', 'jumping_closed_guard'],
      ['jump into guard', 'jumping_closed_guard'],
      ['rib squeeze', 'kidney_squeeze'],
      ['wristlock', 'wrist_lock'],
      ['wristlocks', 'wrist_lock'],
      ['leg lock', 'heel_hook'],
      ['leg locks', 'knee_bar'],
      ['reap', 'knee_reaping'],
      ['reaping', 'knee_reaping'],
      ['nelsons', 'neck_crank'],
      ['squeezes', 'kidney_squeeze'],
      ['openers', 'can_opener'],
    ] as const) {
      expect(searchTechniques(query), query).toContain(tech);
    }
    for (const query of [
      'hip lock throw',
      'major outer reap',
      'minor inner reap',
      'outside reap',
    ]) {
      expect(searchTechniques(query), query).toEqual([]);
    }
  });

  it('Grappling Industries back control: the arms locked around the upper body, not "an arm lock"', () => {
    const line = EXPLAINERS.back_control.forYourGame.join(' ');
    expect(line).not.toMatch(/an arm lock/);
    expect(line).toMatch(/arms locked around their upper body/);
  });

  it('the masters hint: at European ADCC Opens masters keep their level’s rules; advanced and intermediate fight 6-minute rounds, finals 8; a masters beginner’s clock reads both ways; age counts differ', () => {
    expect(RULES_COPY.mastersHint).toMatch(/6-minute rounds \(finals 8\)/);
    expect(RULES_COPY.mastersHint).toMatch(/masters beginners the page reads both ways/);
    expect(RULES_COPY.mastersHint).not.toMatch(/every masters match/);
    expect(RULES_COPY.mastersHint).toMatch(/on the day/);
  });

  it('the 50/50 inside turn keeps its condition: they stand on that foot', () => {
    expect(EXPLAINERS.reaping.mistakes.join(' ')).toMatch(
      /turn inside while they stand on that foot/,
    );
    expect(view('ibjjf.legal.knee_reaping.c4').why).toMatch(/while they stand on that foot/);
  });

  it('throat attacks: bare hands (a collar choke is legal)', () => {
    expect(labels.TECH_NAME.throat_attack).toMatch(/bare hands/);
  });

  it('the double guard pull: the submission and the score about to land are exceptions', () => {
    expect(labels.FOUL_NAME.double_guard_pull).toMatch(/submission/);
  });

  it('the way to an ADCC Open’s rules says whose they are: the European Opens', () => {
    expect(RULES_ENTRY_COPY.todayCompHint(12, 'nogi', 'adcc')).toBe(
      'In 12 days · no-gi · the ADCC Open rules (Europe)',
    );
    expect(RULES_ENTRY_COPY.todayCompHint(12, 'gi', 'ibjjf')).not.toContain('Europe');
    expect(OFFMAT_COMPETE_COPY.rulesForEventAdcc).toBe('ADCC Open rules (Europe)');
  });
});

/**
 * Rules content — the second independent read against the official
 * documents (2026-10-27, round 2): every line below was wrong or incomplete
 * against the rulebook it cites; each test pins the corrected reading.
 * Sources: ~/.claude/plans/matmind-specs/rules-sources/ (ADCC rules p. 1,
 * 5, 6, 8; IBJJF rulebook pp. 26–33; Grappling Industries §6.4, §6.12, §6.14,
 * §8.1, §9.1).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { RulesProfile } from '../src/shared/rules/types';

vi.mock('../src/app/db/rules', () => ({ recordRuleAnswer: vi.fn(), loadRuleAnswers: vi.fn() }));
vi.mock('../src/app/db/offmat', () => ({ setOffmatEntries: vi.fn(), loadOffmatRows: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { EXPLAINERS } = await import('../src/app/screens/rules/content/explainers');
const { questionView } = await import('../src/app/screens/rules/content/questions');
const labels = await import('../src/app/screens/rules/content/labels');
const { RULES_COPY } = await import('../src/app/screens/rules/rulesCopy');
const { RulesHub } = await import('../src/app/screens/rules/RulesHub');
const { buildRuleItems } = await import('../src/shared/rules/questions');
const { ORG_RULES } = await import('../src/shared/rules/legality');
const { foldOffmat } = await import('../src/shared/offmatWeek');

const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };
const items = buildRuleItems();
const view = (id: string) => {
  const item = items.find((i) => i.id === id);
  if (item === undefined) throw new Error(`no question ${id}`);
  return questionView(item);
};
const steps = (topic: keyof typeof EXPLAINERS, org: string): string =>
  EXPLAINERS[topic].rules
    .filter((r) => r.org === org)
    .flatMap((r) => r.steps)
    .join('\n');

describe('majors', () => {
  it('ADCC: sitting to guard is free when YOU are the down opponent — standing over a turtle, it costs −1 (p. 8)', () => {
    const adcc = steps('guard_pull', 'adcc');
    expect(adcc).not.toMatch(/Against a "down opponent".*sitting to guard is free/);
    expect(adcc).toMatch(/you are the down opponent/i);
    expect(adcc).toMatch(/hand on the mat/);
    expect(adcc).toMatch(/standing.*−1/s);
  });

  it('"Can I…?" shows knee reaping’s graded cases: the saddle’s body limit is a DQ, not the cell’s penalty', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <RulesHub
          asked="Knee reaping"
          data={{ answers: new Map(), offmat: foldOffmat([]), profile: BLUE }}
          year={2026}
          next={null}
          attire="gi"
          onAttire={() => undefined}
          onEditDivision={() => undefined}
          onNavigate={() => undefined}
        />
      </MemoryRouter>,
    );
    const row = html.slice(html.indexOf('>Knee reaping<'));
    expect(row).toMatch(/goes past their far side \(the body limit\) → DQ/);
  });

  it('an adult brown/black no-gi knee reaping card (legal) never adds the DQ cases', () => {
    expect(view('ibjjf.legal.knee_reaping.c6').why).not.toMatch(/body limit|disqualification/i);
    expect(view('ibjjf.legal.knee_reaping.c4').why).toMatch(/body limit/);
  });
});

describe('minors', () => {
  it('sources: IBJJF 6.2.3 K–L are on p. 29', () => {
    const spiking = ORG_RULES.ibjjf.legality.find((r) => r.tech === 'spiking');
    expect(spiking?.src.loc).toContain('6.2.3 K–L p. 29');
  });

  it('the double guard pull costs a penalty only after the 20-second count', () => {
    expect(labels.FOUL_NAME.double_guard_pull).toMatch(/20-second/);
  });

  it('ADCC clean scores need the back pinned', () => {
    expect(labels.SCORE_ACTION_NAME.takedown_clean).toMatch(/back pinned/);
    expect(labels.SCORE_ACTION_NAME.sweep_clean).toMatch(/back pinned/);
  });

  it('the out-of-bounds submission reads each federation’s own condition', () => {
    expect(view('ibjjf.points.oob_submission').prompt).toMatch(/proper defence/);
    expect(view('grappling.points.oob_submission').prompt).toMatch(/not forcing it off/);
  });

  it('Grappling Industries’ restart after a gripless pull reads as a restart, not a 50/50 sweep', () => {
    const v = view('grappling.scn.pull_no_grip_restart');
    expect(v.options.find((o) => o.code === 'standing')?.label).toBe('Standing');
    expect(v.options.map((o) => o.label).join(' ')).not.toMatch(/rear knee/);
  });

  it('jumping closed guard: banned for masters at Opens in the Americas, not in Europe', () => {
    // Europe: masters keep their level's rules (jumping guard is not banned there); the Americas ban it.
    expect(steps('guard_pull', 'adcc')).toMatch(/Americas.*masters may not jump/s);
  });

  it('ADCC minus points say when they count, and a final has no free half', () => {
    expect(steps('stalling', 'adcc')).toMatch(/Disengaging.*once points count/s);
    expect(EXPLAINERS.adcc_flow.forYourGame.join(' ')).toMatch(/not in a final/);
  });

  it('a sweep is not 2 "in all three": ADCC scores a clean one 4, and nothing before points', () => {
    const line = EXPLAINERS.points.forYourGame.join(' ');
    expect(line).not.toMatch(/2 in all three/);
    expect(line).toMatch(/ADCC/);
  });

  it('ADCC goes to overtime before a referee decision', () => {
    expect(EXPLAINERS.advantages.mistakes.join(' ')).toMatch(/ADCC goes to overtime/);
    expect(EXPLAINERS.adcc_flow.oneLine).toMatch(/overtime/);
    expect(steps('adcc_flow', 'adcc')).toMatch(/overtime; still tied, the referee/);
  });

  it('trapped, unheld: a foot between hip and armpit — a free foot is one of the normal situations', () => {
    const test = steps('reaping', 'ibjjf');
    expect(test).not.toMatch(/free-looking foot still counts/);
    expect(test).toMatch(/between your hip and armpit counts/);
  });

  it('IBJJF’s wording of small-joint locks and throat attacks', () => {
    expect(labels.TECH_NAME.small_joint).toMatch(/fingers/);
    expect(labels.TECH_NAME.throat_attack).toMatch(/hands around the neck/);
  });

  it('the masters hint names IBJJF too (brown and black lose the adult no-gi leg locks)', () => {
    expect(RULES_COPY.mastersHint).toMatch(/IBJJF/);
  });

  it('the ADCC page names its ruleset: the European Opens', () => {
    expect(labels.ORG_RULESET.adcc).toMatch(/European Opens/);
  });

  it('the ADCC banner says these are the European Opens rules', () => {
    expect(RULES_COPY.adccRegion).toMatch(/European Opens/);
  });

  it('Grappling Industries back control needs the arm lock; mount needs its 3 seconds', () => {
    expect(EXPLAINERS.back_control.forYourGame.join(' ')).toMatch(/arm/);
    expect(view('grappling.scn.mount_belly_down').prompt).toMatch(/3 seconds/);
  });

  it('what the tangles are, read as readings', () => {
    expect(EXPLAINERS.reaping.mistakes.join(' ')).toMatch(/commonly read as not reaps/);
  });
});

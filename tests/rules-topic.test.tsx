/**
 * The hard calls explained (SPEC §7 "Rules", `/rules/topic/<id>`): every
 * explainer's shape and sources, the reaping page's tangles, which questions
 * "Check yourself" asks (the topic's, for your division, best kinds first),
 * and the question card — retrieval first, then right / wrong, why, source,
 * graded with the one-tap grades and recorded by the caller.
 */
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EXPLAINER_TOPICS } from '../src/shared/rules/curriculum';
import { buildRuleItems } from '../src/shared/rules/questions';
import {
  BELTS,
  type Attire,
  type Belt,
  type OrgId,
  type RulesProfile,
  type TechClass,
} from '../src/shared/rules/types';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const db = vi.hoisted(() => ({
  recordRuleAnswer: vi.fn(() => Promise.resolve({ id: 'x', advanced: true })),
  loadRuleAnswers: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../src/app/db/rules', () => db);
vi.mock('../src/app/db/offmat', () => ({ setOffmatEntries: vi.fn(), loadOffmatRows: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { EXPLAINERS, ENTANGLEMENT_TEXT } =
  await import('../src/app/screens/rules/content/explainers');
const { isRuleDocId } = await import('../src/app/screens/rules/content/docs');
const { questionView } = await import('../src/app/screens/rules/content/questions');
const { TopicPage, checkItems, ruleTitle } = await import('../src/app/screens/rules/TopicPage');
const { QuestionCard } = await import('../src/app/screens/rules/QuestionCard');
const { viewOf } = await import('../src/app/screens/rules/RulesScreen');
const { canI } = await import('../src/app/screens/rules/rulesModel');
const { foldOffmat } = await import('../src/shared/offmatWeek');

const BLUE: RulesProfile = { belt: 'blue', born: 1993, masters: false };
const YEAR = 2026;
const items = buildRuleItems();

describe('the explainers', () => {
  it('one per hard call, each with its sentence, why, rules, mistakes and game notes', () => {
    expect(Object.keys(EXPLAINERS).sort()).toEqual([...EXPLAINER_TOPICS].sort());
    for (const topic of EXPLAINER_TOPICS) {
      const ex = EXPLAINERS[topic];
      expect(ex.topic, topic).toBe(topic);
      expect(ex.oneLine.length, topic).toBeGreaterThan(40);
      expect(ex.why.length, topic).toBeGreaterThan(40);
      expect(ex.rules.length, topic).toBeGreaterThan(0);
      expect(ex.mistakes.length, topic).toBeGreaterThan(0);
      expect(ex.forYourGame.length, topic).toBeGreaterThan(0);
      for (const rule of ex.rules) {
        expect(isRuleDocId(rule.src.doc), `${topic}: ${rule.src.doc}`).toBe(true);
        expect(rule.steps.length, `${topic}: ${rule.title}`).toBeGreaterThan(0);
        if (rule.quote !== undefined) expect(isRuleDocId(rule.quote.src.doc)).toBe(true);
      }
    }
  });

  it('reaping quotes the official definition and words every tangle', () => {
    const quote = EXPLAINERS.reaping.rules[0]?.quote?.text ?? '';
    expect(quote).toMatch(/^Knee reaping is characterized by/);
    expect(quote).toContain('beyond the vertical midline');
    expect(Object.keys(ENTANGLEMENT_TEXT)).toHaveLength(6);
  });

  it('routes /rules/topic/<id> for the eight hard calls only', () => {
    expect(viewOf(undefined, 'reaping')).toEqual({ topic: 'reaping' });
    expect(viewOf(undefined, 'adcc_flow')).toEqual({ topic: 'adcc_flow' });
    expect(viewOf(undefined, 'grips')).toBeNull();
    expect(viewOf(undefined, 'nope')).toBeNull();
  });
});

describe('"For your game" is written for every belt', () => {
  const FROM_BLUE = ['blue', 'purple', 'brown', 'black'];
  const FROM_PURPLE = ['purple', 'brown', 'black'];
  /** The belts that may, as the rules compute it: adults, or masters. */
  const allowed = (org: OrgId, tech: TechClass, attire: Attire, masters = false): Belt[] =>
    BELTS.filter(
      (belt) =>
        canI(tech, { belt, born: masters ? 1980 : 2000, masters }, attire, YEAR).find(
          (v) => v.org === org,
        )?.consequence === 'legal',
    );
  /** Where a rule changes with the belt, a line may say so — in these words only. */
  const CONDITION =
    /from blue belt up|through purple|an adult brown or black belt in no-gi|\(purple and up\)/gi;

  it('it speaks to no belt in particular: one is named only where a rule changes', () => {
    for (const topic of EXPLAINER_TOPICS) {
      for (const line of EXPLAINERS[topic].forYourGame) {
        const rest = line.replace(CONDITION, '');
        expect(rest, topic).not.toMatch(/\b(?:white|blue|purple|brown|black)\b|legal for you\b/i);
      }
    }
  });

  it('leg locks: the straight ankle lock for all, knee bars and slicers from blue at a European Open', () => {
    const line = EXPLAINERS.leg_locks.forYourGame[0] ?? '';
    expect(line).toContain('legal for every belt in all three');
    // The toe hold is said to those it is unclear for: beginners may not, by name.
    expect(line).toMatch(
      /From blue belt up, a European ADCC Open also allows knee bars and slicers — not heel hooks, and ask the referee before a toe hold\.$/,
    );
    for (const masters of [false, true]) {
      for (const org of ['ibjjf', 'adcc', 'grappling'] as const) {
        expect(allowed(org, 'straight_ankle_lock', 'nogi', masters), org).toEqual([...BELTS]);
      }
      for (const tech of ['knee_bar', 'calf_slicer', 'bicep_slicer'] as const) {
        expect(allowed('adcc', tech, 'nogi', masters), tech).toEqual(FROM_BLUE);
      }
      expect(allowed('adcc', 'heel_hook', 'nogi', masters)).toEqual([]);
    }
    const toeHold = (belt: Belt) =>
      canI('toe_hold', { belt, born: 2000, masters: false }, 'nogi', YEAR).find(
        (v) => v.org === 'adcc',
      )?.consequence;
    expect(BELTS.map(toeHold)).toEqual(['illegal', 'unclear', 'unclear', 'unclear', 'unclear']);
  });

  it('the saddle: who may in each federation', () => {
    const [, ibjjf = '', others = ''] = EXPLAINERS.reaping.forYourGame;
    expect(ibjjf).toContain('unless you are an adult brown or black belt in no-gi');
    expect(allowed('ibjjf', 'knee_reaping', 'nogi')).toEqual(['brown', 'black']);
    expect(allowed('ibjjf', 'knee_reaping', 'nogi', true)).toEqual([]);
    expect(allowed('ibjjf', 'knee_reaping', 'gi')).toEqual([]);
    expect(others).toContain('legal for every belt at a European ADCC Open');
    expect(others).toContain('from blue belt up at Grappling Industries');
    for (const masters of [false, true]) {
      expect(allowed('adcc', 'knee_reaping', 'nogi', masters)).toEqual([...BELTS]);
      for (const attire of ['gi', 'nogi'] as const) {
        expect(allowed('grappling', 'knee_reaping', attire, masters), attire).toEqual(FROM_BLUE);
      }
    }
  });

  it('the heel hook from the saddle: never denied to a belt that may', () => {
    const others = EXPLAINERS.reaping.forYourGame[2] ?? '';
    expect(others).not.toMatch(/no heel hook/);
    expect(others).toContain('Grappling Industries for no-gi Advanced (purple and up)');
    for (const masters of [false, true]) {
      expect(allowed('grappling', 'heel_hook', 'nogi', masters)).toEqual(FROM_PURPLE);
      expect(allowed('grappling', 'heel_hook', 'gi', masters)).toEqual([]);
    }
  });
});

describe('check yourself', () => {
  it('asks the topic’s questions for your division, graded situations first, at most 6', () => {
    const asked = checkItems('reaping', BLUE, YEAR);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThanOrEqual(6);
    expect(asked.every((i) => i.topic === 'reaping')).toBe(true);
    expect(asked[0]?.kind).toBe('graded');
    // A blue belt's buckets only: never a white belt's or a brown belt's question.
    expect(asked.every((i) => i.bucket === null || /:(c4|ai|c3)$/.test(i.bucket))).toBe(true);
    expect(asked.some((i) => i.kind === 'explain')).toBe(false);
  });

  it('with no division yet, only the questions for everyone', () => {
    expect(checkItems('back_control', null, YEAR).every((i) => i.bucket === null)).toBe(true);
  });

  it('every question reads: a prompt, labelled options, a why (explain-it: key points)', () => {
    for (const item of items) {
      const view = questionView(item);
      expect(view.prompt.trim(), item.id).not.toBe('');
      expect(view.prompt, item.id).not.toBe(item.id);
      expect(
        view.options.map((o) => o.code),
        item.id,
      ).toEqual([...item.options]);
      for (const o of view.options) expect(o.label.trim(), `${item.id} ${o.code}`).not.toBe('');
      expect(view.why.trim(), item.id).not.toBe('');
      expect(view.learnMore, item.id).toMatch(/^\/rules\//);
      if (item.kind === 'explain') expect(view.points.length, item.id).toBeGreaterThan(0);
    }
  });
});

describe('the wording keeps each computed answer true (verification round 1)', () => {
  const view = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (item === undefined) throw new Error(`no question ${id}`);
    return questionView(item);
  };

  it('IBJJF knee reaping asks about the defined reap — the foot just past their midline', () => {
    expect(view('ibjjf.legal.knee_reaping.c4').prompt).toMatch(/midline/);
    expect(view('ibjjf.legal.knee_reaping.c4').why).toMatch(/body limit/);
  });

  it('ADCC minus points say when they count: the points half, overtime, a final', () => {
    const fouls = items.filter((i) => i.org === 'adcc' && i.kind === 'foul');
    expect(fouls.length).toBeGreaterThan(0);
    for (const item of fouls) expect(questionView(item).prompt, item.id).toMatch(/points half/);
  });

  it('ADCC legality says whose rules they are: the European Opens', () => {
    expect(view('adcc.legal.heel_hook.ai').context).toMatch(/Europe/);
    expect(view('adcc.points.mount').context).not.toMatch(/Europe/);
  });

  it('the scenarios name what decides them', () => {
    // Sitting, not jumping: masters may not jump to closed guard at all.
    expect(view('adcc.scn.pull_first_half').prompt).toMatch(/sit down/);
    expect(view('ibjjf.scn.takedown_before_pull').prompt).toMatch(/3 seconds/);
    expect(view('ibjjf.scn.exit_sub_defence').prompt).toMatch(/defend/);
    expect(view('ibjjf.scn.sweep_5050').prompt).toMatch(/ends in 50\/50/);
  });
});

describe('the page', () => {
  const page = (topic: (typeof EXPLAINER_TOPICS)[number], profile: RulesProfile | null = BLUE) =>
    renderToStaticMarkup(
      <TopicPage
        topic={topic}
        data={{ answers: new Map(), offmat: foldOffmat([]), profile }}
        year={YEAR}
        attire="gi"
        onAttire={() => undefined}
        onNavigate={() => undefined}
      />,
    );

  it('reaping: sentence, why, the test, the tangles, your division, mistakes, game, check', () => {
    const html = page('reaping');
    for (const text of [
      'In one sentence',
      'Why it exists',
      'It is a reap when all of these are true',
      'The official wording',
      'Leg tangles, read against the test',
      'Single leg X',
      'Commonly read as',
      'Common mistakes',
      'For your game',
      'Check yourself',
      'Question 1 of',
      'Next hard call',
    ]) {
      expect(html, text).toContain(text);
    }
  });

  it('names a federation once per rule, whether its title opens with the name or not', () => {
    expect(ruleTitle('grappling', 'Grappling Industries')).toBe('Grappling Industries');
    expect(ruleTitle('ibjjf', 'IBJJF: 4 points')).toBe('IBJJF: 4 points');
    expect(ruleTitle('ibjjf', 'It is a reap when all of these are true')).toBe(
      'IBJJF — It is a reap when all of these are true',
    );
    expect(ruleTitle(null, 'What earns one')).toBe('What earns one');
    for (const topic of EXPLAINER_TOPICS) {
      const titles = [...page(topic).matchAll(/<h3 class="ru-card__title">([^<]+)</g)].map(
        (m) => m[1] ?? '',
      );
      expect(titles.length, topic).toBeGreaterThan(0);
      for (const title of titles) {
        expect(title, topic).not.toMatch(/(IBJJF|ADCC|Grappling Industries)\b.*\1/);
      }
    }
  });

  it('your division’s verdicts are a card, as on the hub: a bare list kept the browser’s indent', () => {
    const html = page('leg_locks');
    expect(html).toContain('<ul class="k-card ru-cani">');
    expect(html).not.toContain('<ul class="ru-cani">');
  });

  it('the last hard call has no "next"', () => {
    expect(page('adcc_flow')).not.toContain('Next hard call');
  });
});

let dom: ReturnType<typeof installFakeDom> | null = null;

async function mount(element: ReactElement) {
  if (dom === null) throw new Error('no fake DOM');
  Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const all = () => [...container.walk()];
  const fire = async (el: FakeElement, handler: string) => {
    const fn = reactProps(el)[handler];
    if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)({});
      await Promise.resolve();
    });
  };
  return {
    container,
    all,
    fire,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('"Check yourself", to its end', () => {
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('the score takes the last question’s place, and the focus its "Next" had (2026-12-29)', async () => {
    const m = await mount(
      <TopicPage
        topic="adcc_flow"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile: BLUE }}
        year={YEAR}
        attire="gi"
        onAttire={() => undefined}
        onNavigate={() => undefined}
      />,
    );
    const button = (test: (el: FakeElement) => boolean): FakeElement | undefined =>
      m.all().find((el) => el.localName === 'button' && test(el));
    const focus = vi.spyOn(FakeElement.prototype, 'focus');
    const asked = checkItems('adcc_flow', BLUE, YEAR).length;
    for (let n = 0; n < asked; n += 1) {
      const option = button((el) =>
        (el.getAttribute('class') ?? '').startsWith('ru-q__option'),
      ) as FakeElement;
      await m.fire(option, 'onClick');
      focus.mockClear();
      await m.fire(button((el) => /^Next/.test(el.textContent)) as FakeElement, 'onClick');
    }
    const [target] = focus.mock.contexts as FakeElement[];
    expect(target?.textContent).toMatch(new RegExp(`^\\d of ${asked} right`));
    // Focusable by the page, out of the Tab order.
    expect(target?.getAttribute('tabindex')).toBe('-1');
    focus.mockRestore();
    await m.unmount();
  });
});

describe('the question card', () => {
  const item = items.find((i) => i.id === 'ibjjf.legal.heel_hook.c4');
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('answers once: a wrong tap grades 1, marks the right answer, and explains', async () => {
    expect(item).toBeDefined();
    if (item === undefined) return;
    const answered = vi.fn();
    const m = await mount(
      <QuestionCard item={item} onAnswered={answered} onNext={() => undefined} />,
    );
    const options = m
      .all()
      .filter(
        (el) =>
          el.localName === 'button' && (el.getAttribute('class') ?? '').startsWith('ru-q__option'),
      );
    expect(options.length).toBe(item.options.length);
    const legal = options.find((el) => el.textContent.startsWith('Legal'));
    if (legal === undefined) throw new Error('no Legal option');
    await m.fire(legal, 'onClick');
    expect(answered).toHaveBeenCalledWith({ quality: 1, answer: 'legal', right: false });
    const text = m.container.textContent;
    expect(text).toContain('Not quite');
    expect(text).toContain('IBJJF: Heel hook (inside or outside) — DQ.');
    // A second tap changes nothing.
    await m.fire(legal, 'onClick');
    expect(answered).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('a right tap grades 4', async () => {
    if (item === undefined) return;
    const answered = vi.fn();
    const m = await mount(<QuestionCard item={item} onAnswered={answered} />);
    const dq = m
      .all()
      .find((el) => el.localName === 'button' && el.textContent.startsWith('Disqualification'));
    if (dq === undefined) throw new Error('no DQ option');
    await m.fire(dq, 'onClick');
    expect(answered).toHaveBeenCalledWith({ quality: 4, answer: 'dq', right: true });
    expect(m.container.textContent).toContain('Right');
    await m.unmount();
  });
});

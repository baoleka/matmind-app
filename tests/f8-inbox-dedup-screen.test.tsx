/**
 * The dedup check on screen (SPEC §7 Inbox, §8): the plan's summary line, each
 * entry's head (where it goes and why, in words and an icon), the "Goes to"
 * select, the question and its side-by-side comparison of what Review asks,
 * the rename line, and the Apply gate — with the screen's one filled button
 * still Apply, no inline style and no dimming. Rendered from real plans over
 * the dedup test deck (tests/helpers/dedupDeck.ts).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  answerAnnouncement,
  askWhyText,
  checkSummaryText,
  positionNameOf,
} from '../src/app/screens/dedup/DedupParts';
import { aiFailureKind, makeApiError } from '../src/app/api/client';
import { DEDUP_COPY } from '../src/app/screens/dedup/dedupCopy';
import { EntryCard } from '../src/app/screens/inbox/EntryCard';
import { entryHead } from '../src/app/screens/inbox/entryHead';
import { MergePreview } from '../src/app/screens/inbox/MergePreview';
import {
  answerFocus,
  buildMergePlan,
  decideEntry,
  planTotals,
  updateEntryInPlan,
  type MergeEntryDraft,
  type MergePlan,
} from '../src/app/screens/inbox/inboxLogic';
import type { InboxItemRow, StructureEntry, StructureProposal } from '../src/shared/types';
import { DECK_CARDS, DECK_POSITIONS, deckCard, T0 } from './helpers/dedupDeck';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const noop = (): void => undefined;
const positionName = positionNameOf(DECK_POSITIONS);

function plan(positionId: string, ...entries: StructureEntry[]): MergePlan {
  const proposal: StructureProposal = { targets: [{ positionId, entries }], summary: 's' };
  return buildMergePlan(proposal, DECK_POSITIONS, DECK_CARDS);
}

function first(p: MergePlan): MergeEntryDraft {
  const entry = p.targets[0]?.entries[0];
  if (entry === undefined) throw new Error('no entry');
  return entry;
}

function renderEntry(entry: MergeEntryDraft, renameNeeded = false): string {
  return renderToStaticMarkup(
    <EntryCard
      entry={entry}
      positions={DECK_POSITIONS}
      onPatch={noop}
      onChoose={noop}
      renameNeeded={renameNeeded}
      askHeadingId="ask-h"
      nameInputId="name-i"
    />,
  );
}

const ITEM: InboxItemRow = {
  id: '01J',
  raw_text: 'note',
  source: 'typed',
  status: 'proposed',
  proposal_json: '{}',
  created_at: '2026-10-20T08:00:00.000Z',
  updated_at: '2026-10-20T08:00:00.000Z',
  deleted_at: null,
};

function preview(p: MergePlan): ReactElement {
  return (
    <MergePreview
      item={ITEM}
      plan={p}
      positions={DECK_POSITIONS}
      applying={false}
      onPatchEntry={noop}
      onApply={noop}
      onConvertManually={noop}
      onDiscard={noop}
      totals={planTotals(p, DECK_POSITIONS, DECK_CARDS)}
      cards={63}
      onChooseEntry={() => ({ plan: p, totals: planTotals(p, DECK_POSITIONS, DECK_CARDS) })}
    />
  );
}

const renderPreview = (p: MergePlan): string => renderToStaticMarkup(preview(p));

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const KNEE_CUT: StructureEntry = {
  action: 'new',
  name: 'Knee Cut',
  notesMd: '- Grip pants and knee\n- Put knee on opponent knee',
};
const HIP_BUMP: StructureEntry = { action: 'new', name: 'Hip Bump', notesMd: '- Sit up and post' };

describe('the summary line', () => {
  it('counts what went where, what was already there, and the questions', () => {
    const p = buildMergePlan(
      {
        targets: [
          { positionId: 'half_guard_top', entries: [KNEE_CUT] },
          { positionId: 'closed_guard', entries: [HIP_BUMP] },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      DECK_CARDS,
    );
    expect(checkSummaryText(63, planTotals(p, DECK_POSITIONS, DECK_CARDS))).toBe(
      'Checked against your 63 cards · 1 goes into an existing card · 1 question for you',
    );
  });

  it('nothing similar: "no repeats."', () => {
    const p = plan('turtle_attack', { action: 'new', name: 'Clock Choke', notesMd: '- x' });
    expect(checkSummaryText(63, planTotals(p, DECK_POSITIONS, DECK_CARDS))).toBe(
      'Checked against your 63 cards: no repeats.',
    );
  });
});

describe('each entry says where it goes and why', () => {
  it('an exact repeat: goes into the card (no position repeated), why, the lines left out', () => {
    const html = renderEntry(first(plan('half_guard_top', KNEE_CUT)));
    const words = text(html);
    expect(words).toContain('Add to “Knee Slide”');
    expect(words).not.toContain('Add to “Knee Slide” · Half Guard Top');
    expect(words).toContain('Same name in this position.');
    // The "Goes to" select shows the card, and nothing of it changes: its own
    // name is in the folded details.
    expect(html).toMatch(/<label class="k-field__label" for="[^"]+">Goes to<\/label>/);
    expect(html).toMatch(/<option value="knee_slide" selected="">Knee Slide<\/option>/);
    expect(html).toContain('<option value="">A new card</option>');
    expect(words).toContain('Details No change');
    expect(html).not.toContain('id="name-i"');
  });

  it('a merge’s notes open as the whole note: Apply adds only what the card lacks (round 9)', () => {
    const knee = deckCard('knee_slide');
    const entry = first(
      plan('half_guard_top', {
        action: 'new',
        name: 'Knee Slide',
        notesMd: `${knee.notes_md}\n- Sprawl back`,
        metadata: { cue: 'Hips low' },
      }),
    );
    expect(entry.resolution.kind).toBe('merge');
    expect(entry.notesMd).toBe(`${knee.notes_md.split('\n')[0] ?? ''}\n- Sprawl back`);
    // Nothing new to show: the editor is open on the whole note, said so.
    const edited = {
      ...entry,
      notesMd: '',
      proposed: { ...entry.proposed, notesMd: knee.notes_md },
    };
    const html = renderEntry(edited);
    expect(text(html)).toContain(DEDUP_COPY.editWholeNote('Knee Slide'));
    expect(html).toMatch(/<textarea[^>]*>[^<]*Pin the near knee with a hand/);
  });

  it('a card at the other end names its position', () => {
    const p = plan('half_guard_bottom', {
      action: 'append',
      techniqueId: 'entry_from_half_guard_/_failed_butterfly',
      name: 'Entry from Half Guard / Failed Butterfly',
      notesMd: '- Scoop the far leg',
      metadata: { leadsTo: 'Single Leg X' },
    });
    expect(entryHead(first(p), positionName).title).toBe(
      'Add to “Entry from Half Guard / Failed Butterfly” · Single Leg X',
    );
  });

  it('nothing new: "Already in", why it is off, and no form until it is turned on', () => {
    const p = plan('half_guard_top', {
      action: 'new',
      name: 'Long Step',
      notesMd: '- Weight on the shoulder, switch hips while pressing on the face',
    });
    const html = renderEntry(first(p));
    expect(text(html)).toContain('Already in “Long Step”');
    expect(text(html)).toContain('Nothing new to add, so it starts off.');
    expect(html).toContain('role="switch" aria-checked="false" aria-label="Include Long Step"');
    expect(html).not.toContain('id="name-i"');
    expect(html).toContain('Goes to');
  });

  it('a new card the AI kept apart says why; a kept-apart one says the user’s answer', () => {
    const created = plan('single_leg_x', {
      action: 'new',
      name: 'Shin Hook Sweep',
      notesMd: '- x',
      reason: 'Starts with their weight on the heel, unlike Deep X Sweep.',
    });
    expect(entryHead(first(created), positionName)).toMatchObject({
      title: 'New card',
      lines: ['Starts with their weight on the heel, unlike Deep X Sweep.'],
    });
    const kept = decideEntry(plan('closed_guard', HIP_BUMP), '0.0', 'new', DECK_CARDS);
    expect(entryHead(first(kept), positionName)).toMatchObject({
      title: 'New card',
      lines: ['You said it differs from “Hip Bump Sweep”.'],
    });
  });

  it('a plain new card says only that', () => {
    const p = plan('turtle_attack', { action: 'new', name: 'Clock Choke', notesMd: '- x' });
    expect(entryHead(first(p), positionName)).toMatchObject({ title: 'New card', lines: [] });
  });

  it('what you leave out says only that; what was already there keeps saying why', () => {
    const off = updateEntryInPlan(plan('half_guard_top', KNEE_CUT), '0.0', { accepted: false });
    expect(entryHead(first(off), positionName)).toMatchObject({ title: 'Left out', lines: [] });
    const there = plan('half_guard_top', {
      action: 'new',
      name: 'Long Step',
      notesMd: '- Weight on the shoulder, switch hips while pressing on the face',
    });
    expect(first(there).accepted).toBe(false);
    expect(entryHead(first(there), positionName).title).toBe('Already in “Long Step”');
  });

  it('the same move twice in a note: one entry, and the note says so', () => {
    const p = plan(
      'turtle_attack',
      { action: 'new', name: 'Clock Choke', notesMd: '- Grip' },
      { action: 'new', name: 'clock choke', notesMd: '- Walk' },
    );
    expect(text(renderEntry(first(p)))).toContain(
      'Your note mentions this move twice: every part is here.',
    );
  });

  it('a card’s name that must change opens its details, so the line and the box are there', () => {
    const renamed = updateEntryInPlan(plan('half_guard_top', KNEE_CUT), '0.0', {
      name: 'Long Step',
    });
    const html = renderEntry(first(renamed), true);
    expect(html).toContain('<div class="k-disc k-disc--open ib-details">');
    expect(html).toMatch(/id="name-i"[^>]*value="Long Step"/);
    expect(html).toMatch(/aria-describedby="name-i-repeat"/);
  });

  it('a kept-new name that repeats a card asks for a rename, in words', () => {
    const kept = decideEntry(plan('half_guard_top', KNEE_CUT), '0.0', 'new', DECK_CARDS);
    expect(text(renderEntry(first(kept), true))).toContain(
      '“Knee Slide” is already a card here: rename this one to keep it separate.',
    );
  });
});

describe('the question panel', () => {
  const asked = first(plan('closed_guard', HIP_BUMP));
  const html = renderEntry(asked);

  it('the card itself asks: "Your call" in words and an icon, then the question under it', () => {
    expect(html).toContain('<article class="k-card ib-entry ib-entry--ask k-box">');
    expect(html).toMatch(/lucide-circle-question-mark[\s\S]*?<h3[^>]*>Your call<\/h3>/);
    expect(html).toContain('<section class="dd-ask" aria-labelledby="ask-h">');
    expect(html).toContain('<h4 id="ask-h" class="dd-ask__title" tabindex="-1">');
    expect(text(html)).toContain('Same card as “Hip Bump Sweep”?');
  });

  it('nothing to fill in until it is answered', () => {
    for (const control of ['<input', '<select', '<textarea', 'k-disc']) {
      expect(html, control).not.toContain(control);
    }
  });

  it('side by side: what Review would ask of each, and their first lines', () => {
    const words = text(html);
    expect(words).toContain('Already a card');
    expect(words).toContain('From this note');
    // A card with a When reads as Review asks it; one without says by what name.
    expect(words).toContain('When Posture is upright with hands far apart');
    expect(words).toContain('Review asks: Key points of Hip Bump?');
    expect(words).toContain('Sit up and post');
  });

  it('two answers, secondary, described by the reason; no "Goes to" while asking', () => {
    const buttons = [...html.matchAll(/<button[^>]*class="k-btn k-btn--secondary"[^>]*>([^<]*)</g)];
    expect(buttons.map((b) => b[1])).toEqual(['Yes, add to it', 'No, keep both']);
    const reasonId = /<p id="([^"]+)" class="dd-ask__reason">/.exec(html)?.[1];
    expect(reasonId).toBeDefined();
    expect(html.match(new RegExp(`aria-describedby="${reasonId ?? ''}"`, 'g'))).toHaveLength(2);
    expect(html).not.toContain('Goes to');
  });

  it('why it asks, when the AI gave no reason', () => {
    expect(askWhyText(asked, positionName)).toBe('Their names are close.');
    const both = first(
      plan('half_guard_bottom', {
        action: 'new',
        name: 'Half Guard to SLX',
        notesMd: '- x',
        metadata: { leadsTo: 'Single Leg X' },
      }),
    );
    expect(askWhyText(both, positionName)).toBe(
      'It may be the same move, filed under Single Leg X.',
    );
  });
});

describe('the Apply gate and the one filled button', () => {
  const fills = (html: string): number => (html.match(/\bk-btn--primary\b/g) ?? []).length;

  it('an open question: Apply disabled and described by why, a way to the question', () => {
    const html = renderPreview(plan('closed_guard', HIP_BUMP));
    expect(text(html)).toContain('Answer 1 question to apply.');
    expect(text(html)).toContain('Go to the question');
    const gateId = /<p id="([^"]+)" class="dd-gate__text">/.exec(html)?.[1] ?? '';
    expect(html).toMatch(
      new RegExp(
        `<button[^>]*class="k-btn k-btn--primary[^"]*"[^>]*disabled=""[^>]*aria-describedby="${gateId}"`,
      ),
    );
    expect(fills(html)).toBe(1);
    expect(text(html)).toContain('Checked against your 63 cards · 1 question for you');
  });

  it('answered: no gate, Apply enabled, still the one fill', () => {
    const answered = decideEntry(
      plan('closed_guard', HIP_BUMP),
      '0.0',
      { goTo: 'hip_bump_sweep' },
      DECK_CARDS,
    );
    const html = renderPreview(answered);
    expect(html).not.toContain('dd-gate');
    expect(html).not.toMatch(/k-btn--primary[^"]*"[^>]*disabled=""/);
    expect(fills(html)).toBe(1);
  });

  it('a name to change: the gate says so', () => {
    const kept = decideEntry(plan('half_guard_top', KNEE_CUT), '0.0', 'new', DECK_CARDS);
    expect(text(renderPreview(kept))).toContain('Rename 1 entry to apply.');
  });
});

describe('live: what a tap opens is in view (fake DOM)', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function mount(node: ReactElement) {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLButtonElement', class extends FakeElement {});
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const all = (): FakeElement[] => [...container.walk()];
    Object.assign(dom.document, {
      getElementById: (id: string) => all().find((el) => el.getAttribute('id') === id) ?? null,
    });
    const proto = FakeElement.prototype as unknown as Record<string, unknown>;
    proto.querySelector = function (this: FakeElement, tag: string) {
      return [...this.walk()].find((el) => el.localName === tag) ?? null;
    };
    await act(async () => root.render(node));
    const buttons = (label: string): FakeElement[] =>
      all().filter((el) => el.localName === 'button' && el.textContent === label);
    return {
      all,
      buttons,
      click: async (label: string) => {
        const [el] = buttons(label);
        if (el === undefined) throw new Error(`no "${label}"`);
        await act(async () => (reactProps(el).onClick as () => void)());
      },
      scrolled: () =>
        all().flatMap((el) => el.scrolled.map((how) => [el.textContent, how] as const)),
      close: async () => {
        await act(async () => root.unmount());
        Reflect.deleteProperty(proto, 'querySelector');
        dom.uninstall();
      },
    };
  }

  it('"Go to the question" puts its title at the top, what it asks and its answers under it (3.4)', async () => {
    const page = await mount(preview(plan('closed_guard', HIP_BUMP)));
    try {
      expect(page.scrolled()).toEqual([]);
      await page.click('Go to the question');
      expect(page.scrolled()).toEqual([['Same card as “Hip Bump Sweep”?', { block: 'start' }]]);
    } finally {
      await page.close();
    }
    const css = read('src/app/screens/dedup/dedup.css');
    expect(/\.dd-ask__title \{([^}]*)\}/.exec(css)?.[1]).toContain('scroll-margin-top:');
  });

  it('"Go to the name" stays in the middle: the field and what it repeats around it', async () => {
    const kept = decideEntry(plan('half_guard_top', KNEE_CUT), '0.0', 'new', DECK_CARDS);
    const page = await mount(preview(kept));
    try {
      await page.click(DEDUP_COPY.goToName);
      expect(page.scrolled()).toEqual([['', { block: 'center' }]]);
    } finally {
      await page.close();
    }
  });

  it('"+ 2 more lines" opens them, "Fewer lines" folds them back (3.5)', async () => {
    // The note's own side shows eight of its lines, the card's four.
    const long = {
      ...HIP_BUMP,
      notesMd: Array.from({ length: 10 }, (_, n) => `- Line ${n + 1};`).join('\n'),
    };
    const page = await mount(preview(plan('closed_guard', long)));
    const said = (): string => page.all()[0]?.textContent ?? '';
    const more = DEDUP_COPY.moreLines(2);
    try {
      expect(more).toBe('+ 2 more lines');
      expect(said()).toContain('Line 8;');
      expect(said()).not.toContain('Line 9;');
      expect(page.buttons(more)[0]?.getAttribute('aria-expanded')).toBe('false');
      await page.click(more);
      expect(said()).toMatch(/Line 8;.*Line 9;.*Line 10;/);
      expect(page.buttons(DEDUP_COPY.fewerLines)[0]?.getAttribute('aria-expanded')).toBe('true');
      await page.click(DEDUP_COPY.fewerLines);
      expect(said()).not.toContain('Line 9;');
      expect(page.buttons(more)).toHaveLength(1);
    } finally {
      await page.close();
    }
  });
});

describe('nothing left to apply (3.10)', () => {
  it('the button says so, in place of "Apply 0 changes"', () => {
    const known = plan('closed_guard', {
      action: 'new',
      name: 'Hip Bump Sweep',
      notesMd: deckCard('hip_bump_sweep').notes_md,
    });
    const html = renderPreview(known);
    expect(html).toMatch(/<button[^>]*k-btn--primary[^>]*disabled=""[^>]*>Nothing new to apply</);
    expect(text(html)).not.toContain('Apply 0');
  });
});

describe('review 2026-10-20: what the screen says', () => {
  it('a name to change is in the summary, never beside "no repeats"', () => {
    const kept = decideEntry(plan('half_guard_top', KNEE_CUT), '0.0', 'new', DECK_CARDS);
    expect(checkSummaryText(63, planTotals(kept, DECK_POSITIONS, DECK_CARDS))).toBe(
      'Checked against your 63 cards · 1 name to change',
    );
  });

  it('the rename line names the card the name repeats', () => {
    const renamed = updateEntryInPlan(plan('half_guard_top', KNEE_CUT), '0.0', {
      name: 'Long Step',
    });
    expect(text(renderPreview(renamed))).toContain(
      '“Long Step” is already a card here: rename this one to keep it separate.',
    );
  });

  it('a folded new card keeps its "mentions twice" line beside the AI’s reason', () => {
    const p = plan(
      'turtle_attack',
      { action: 'new', name: 'Clock Choke', notesMd: '- a', reason: 'Not the crucifix.' },
      { action: 'new', name: 'clock choke', notesMd: '- b' },
    );
    const html = text(renderEntry(first(p)));
    expect(html).toContain('Not the crucifix.');
    expect(html).toContain('Your note mentions this move twice');
  });

  it('after an answer: what happened, what Apply needs, and where focus goes', () => {
    // "Same" with nothing new: a skip — Apply has nothing, focus stays on the entry.
    const repeat = plan('closed_guard', {
      action: 'new',
      name: 'Hip Bump',
      notesMd: deckCard('hip_bump_sweep').notes_md,
    });
    const same = decideEntry(repeat, '0.0', { goTo: 'hip_bump_sweep' }, DECK_CARDS);
    const sameTotals = planTotals(same, DECK_POSITIONS, DECK_CARDS);
    expect(
      answerAnnouncement(first(repeat), first(same), { goTo: 'hip_bump_sweep' }, sameTotals),
    ).toBe('Already in “Hip Bump Sweep”: nothing new to add. Nothing new to apply.');
    expect(answerFocus(same, '0.0', sameTotals)).toEqual({ kind: 'entry', key: '0.0' });

    // "Different" on a reference page: a name to change still holds Apply.
    const page = plan('guard_passing', {
      action: 'new',
      name: 'General Principles',
      notesMd: '- x',
    });
    const kept = decideEntry(page, '0.0', 'new', DECK_CARDS);
    const keptTotals = planTotals(kept, DECK_POSITIONS, DECK_CARDS);
    expect(answerAnnouncement(first(page), first(kept), 'new', keptTotals)).toBe(
      'Kept as a new card. Rename 1 entry to apply.',
    );
    expect(answerFocus(kept, '0.0', keptTotals)).toEqual({ kind: 'name', key: '0.0' });

    // "Same" on a card deleted since: said so.
    const gone = DECK_CARDS.map((row) =>
      row.id === 'hip_bump_sweep' ? { ...row, deleted_at: T0 } : row,
    );
    const asked = plan('closed_guard', HIP_BUMP);
    const answered = decideEntry(asked, '0.0', { goTo: 'hip_bump_sweep' }, gone);
    const goneTotals = planTotals(answered, DECK_POSITIONS, gone);
    expect(
      answerAnnouncement(first(asked), first(answered), { goTo: 'hip_bump_sweep' }, goneTotals),
    ).toBe(
      '“Hip Bump Sweep” is no longer in your cards: kept as a new card. No questions left: ready to apply.',
    );
    expect(answerFocus(answered, '0.0', goneTotals)).toEqual({ kind: 'apply' });
  });
});

describe('review 2026-10-20, round 2: what the screen says', () => {
  it('a new card renamed like a review card says where Apply puts it; nothing waits', () => {
    const p = updateEntryInPlan(
      plan('half_guard_top', {
        action: 'new',
        name: 'Leg Weave Pass',
        notesMd: '- Weave my leg through',
      }),
      '0.0',
      { name: 'Knee Cut' },
    );
    const words = text(renderPreview(p));
    expect(words).toContain('“Knee Slide” is already a card here: Apply adds the new lines to it.');
    expect(words).not.toContain('Rename 1 entry to apply.');
    // The summary counts it with the cards Apply adds to (never "no repeats").
    expect(words).toContain('Checked against your 63 cards · 1 goes into an existing card');
  });

  it('two entries ending with one name: the line says it is another entry', () => {
    const p = plan(
      'half_guard_top',
      { action: 'new', name: 'Knee Slide', notesMd: '- New knee slide detail' },
      { action: 'new', name: 'Tripod Pass', notesMd: '- New tripod detail' },
    );
    const both = updateEntryInPlan(updateEntryInPlan(p, '0.0', { name: 'Pressure Pass' }), '0.1', {
      name: 'Pressure Pass',
    });
    const words = text(renderPreview(both));
    expect(words).toContain(
      'Another entry of this note is also called “Pressure Pass”: rename one of them.',
    );
    expect(words).toContain('Rename 2 entries to apply.');
  });

  it('a question under a position this apply creates names that position', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            newPosition: { name: 'Knee on Belly', kind: 'position' },
            entries: [
              {
                action: 'append',
                techniqueId: 'kimura',
                name: 'Kimura',
                notesMd: '- From knee on belly',
              },
            ],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      DECK_CARDS,
    );
    expect(text(renderPreview(p))).toContain('Knee on Belly (new position)');
  });

  it('a "Goes to" pick of a card gone since is said by the card’s name, not the select’s label', () => {
    const p = plan('half_guard_top', KNEE_CUT);
    const before = {
      ...first(p),
      choices: [{ id: 'gone_page', name: 'Foot Position', label: 'Foot Position · page' }],
    };
    const after = first(decideEntry(p, '0.0', { goTo: 'gone_page' }, DECK_CARDS));
    expect(
      answerAnnouncement(
        before,
        after,
        { goTo: 'gone_page' },
        planTotals(p, DECK_POSITIONS, DECK_CARDS),
      ),
    ).toMatch(/^“Foot Position” is no longer in your cards/);
  });
});

describe('review 2026-10-20, round 4: the preview says what it repeats', () => {
  it('kept lines the card says in another place are named', () => {
    const p = plan('half_guard_top', {
      action: 'append',
      techniqueId: 'knee_slide',
      name: 'Knee Slide',
      notesMd: `### Kneeling Approach\n${deckCard('knee_slide').notes_md.split('\n')[1] ?? ''}`,
    });
    expect(text(renderEntry(first(p)))).toContain(
      '1 line here is also in “Knee Slide” in another place: kept, in case it belongs here too.',
    );
  });
});

describe('the parts follow the design rules', () => {
  it('no inline style, no opacity, dd-* classes only, hover only on pointers', () => {
    const parts = read('src/app/screens/dedup/DedupParts.tsx');
    expect(parts).not.toMatch(/style=\{/);
    const css = read('src/app/screens/dedup/dedup.css');
    expect(css).not.toContain('opacity');
    const selectors = [...css.matchAll(/^\s*([.][^{]+)\{/gm)].map((m) => (m[1] ?? '').trim());
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) expect(selector, selector).toMatch(/^\.dd-/);
    const outsideHover = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outsideHover).not.toContain(':hover');
  });
});

describe('review 13: lines the card already has come along', () => {
  it('the note says how many, apart from the lines left out', () => {
    const cards = DECK_CARDS.map((row) =>
      row.id === 'knee_slide' ? { ...row, notes_md: '**If he posts:**\n- Kimura grip' } : row,
    );
    const p = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_top',
            entries: [
              {
                action: 'new',
                name: 'Knee Cut',
                notesMd: '**If he posts:**\n- Kimura grip\n- Armbar',
              },
            ],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      cards,
    );
    const shown = text(renderEntry(first(p)));
    expect(shown).toContain(DEDUP_COPY.comeAlong(1));
    expect(shown).toContain(DEDUP_COPY.leftOut(1));
  });
});

describe('review 14: a skipped entry turned on adds its whole note', () => {
  it('its note no longer says lines are left out', () => {
    const cards = DECK_CARDS.map((row) =>
      row.id === 'knee_slide' ? { ...row, notes_md: '- Grip the pants\n- Knee cut' } : row,
    );
    const p = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_top',
            entries: [{ action: 'new', name: 'Knee Cut', notesMd: '- Grip the pants\n- Knee cut' }],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      cards,
    );
    const skipped = first(p);
    expect(skipped.resolution.kind).toBe('skip');
    const on = first(updateEntryInPlan(p, skipped.key, { accepted: true }));
    expect(on.covered).toEqual([]);
    expect(on.repeated).toEqual([]);
    expect(text(renderEntry(on))).not.toContain('left out');
  });
});

describe('an AI correction the app can only add (review 16)', () => {
  const correction = (notesMd: string): MergeEntryDraft =>
    first(
      buildMergePlan(
        {
          targets: [
            {
              positionId: 'half_guard_top',
              entries: [
                {
                  action: 'update',
                  name: 'Knee Slide',
                  techniqueId: 'knee_slide',
                  notesMd,
                  reason: 'Corrects where the knee goes.',
                },
              ],
            },
          ],
          summary: 's',
        },
        DECK_POSITIONS,
        DECK_CARDS,
      ),
    );

  it('says Apply adds the corrected line and the old one is the user’s to take out', () => {
    const entry = correction('- Knee above the knee, never on it');
    expect(entry.action).toBe('append');
    const shown = text(renderEntry(entry));
    expect(shown).toContain('Corrects where the knee goes.');
    expect(shown).toContain(DEDUP_COPY.correctionAdds);
  });

  it('a correction with nothing new still shows the AI’s reason', () => {
    const card = DECK_CARDS.find((row) => row.id === 'knee_slide');
    const firstLine = (card?.notes_md ?? '').split('\n')[0] ?? '';
    const entry = correction(firstLine);
    expect(entry.resolution.kind).toBe('skip');
    const shown = text(renderEntry(entry));
    expect(shown).toContain('Corrects where the knee goes.');
    expect(shown).toContain(DEDUP_COPY.correctionNothingNew);
  });
});

describe('an AI failure is told for what it is (reviews 16–17)', () => {
  it('only a refusal or a cut-off answer is named; any other failure, none', () => {
    const body = (code: string): string => JSON.stringify({ error: 'x', code });
    expect(aiFailureKind(makeApiError(422, 'x', body('refusal')))).toBe('refusal');
    expect(aiFailureKind(makeApiError(502, 'x', body('cut-off')))).toBe('cut-off');
    // A developer message (no text, malformed JSON, a bad shape) is no user's.
    expect(
      aiFailureKind(
        makeApiError(502, 'x', JSON.stringify({ error: 'The AI returned malformed JSON.' })),
      ),
    ).toBeNull();
    expect(aiFailureKind(makeApiError(500, 'x', 'not json'))).toBeNull();
    expect(aiFailureKind(new Error('offline'))).toBeNull();
  });
});

describe('review 17: what a merge by name and a correction say', () => {
  it('a note the AI filed under another card’s name says which card the AI had picked', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            positionId: 'mount',
            entries: [
              {
                action: 'append',
                name: 'Americana',
                techniqueId: 'armbar_from_mount',
                notesMd: '- Paintbrush the wrist to the mat',
              },
            ],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      DECK_CARDS,
    );
    const shown = text(renderEntry(first(p)));
    expect(shown).toContain('Add to “Americana”');
    expect(shown).toContain(DEDUP_COPY.aiPicked('Armbar from Mount', null));
  });

  it('the AI’s reason and what Apply does are a line each, whatever the reason ends with', () => {
    const p = buildMergePlan(
      {
        targets: [
          {
            positionId: 'half_guard_top',
            entries: [
              {
                action: 'update',
                name: 'Knee Slide',
                techniqueId: 'knee_slide',
                notesMd: '- Knee above the knee, never on it',
                reason: 'Corrects where the knee goes',
              },
            ],
          },
        ],
        summary: 's',
      },
      DECK_POSITIONS,
      DECK_CARDS,
    );
    const html = renderEntry(first(p));
    expect(html).toContain(
      `<p>Corrects where the knee goes</p><p>${DEDUP_COPY.correctionAdds}</p>`,
    );
  });
});

describe('review 18: what corrections, picks and reasons say', () => {
  const planOf = (positionId: string, entry: StructureEntry, cards = DECK_CARDS): MergePlan =>
    buildMergePlan(
      { targets: [{ positionId, entries: [entry] }], summary: 's' },
      DECK_POSITIONS,
      cards,
    );
  const fix: StructureEntry = {
    action: 'update',
    name: 'Americana',
    techniqueId: 'armbar_from_mount',
    notesMd: '- Pin the wrist with the far hand, not the near',
    reason: 'Corrects which hand.',
  };

  it('a correction routed by name still says it only adds, with the AI’s reason', () => {
    const shown = text(renderEntry(first(planOf('mount', fix))));
    expect(shown).toContain(DEDUP_COPY.aiPicked('Armbar from Mount', null));
    expect(shown).toContain('Corrects which hand.');
    expect(shown).toContain(DEDUP_COPY.correctionAdds);
  });

  it('a correction answered "Yes, add to it" still says it only adds', () => {
    const p = planOf('side_control_top', { ...fix, techniqueId: 'americana', name: 'Americana' });
    const asked = first(p);
    expect(asked.resolution.kind).toBe('ask');
    const answered = first(decideEntry(p, asked.key, { goTo: 'americana' }, DECK_CARDS));
    expect(text(renderEntry(answered))).toContain(DEDUP_COPY.correctionAdds);
  });

  it('a correction that only fills blank fields says what it fills', () => {
    const blank = DECK_CARDS.map((row) =>
      row.id === 'americana' ? { ...row, cue: null, priority: null } : row,
    );
    const entry = first(
      planOf(
        'mount',
        {
          action: 'update',
          name: 'Americana',
          techniqueId: 'americana',
          notesMd: '',
          metadata: { cue: 'Paint the floor', priority: 1 },
          reason: 'Sets the cue.',
        },
        blank,
      ),
    );
    const shown = text(renderEntry(entry));
    expect(shown).toContain(DEDUP_COPY.correctionFills('Priority and Cue'));
    expect(shown).not.toContain(DEDUP_COPY.correctionAdds);
  });

  it('the card the AI had picked is named with its position when it is another', () => {
    const entry = first(
      planOf('north_south', {
        action: 'append',
        name: 'Kimura from NS',
        techniqueId: 'kimura',
        notesMd: '- Walk the legs toward the head',
      }),
    );
    expect(entry.existing?.id).toBe('kimura_from_ns');
    expect(text(renderEntry(entry))).toContain(DEDUP_COPY.aiPicked('Kimura', 'Side Control Top'));
  });
});

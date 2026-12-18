/**
 * Rules — ADCC as the app teaches it: the EUROPEAN Opens (owner decision
 * 2026-10-27: he competes in France). The European rules page
 * (adcombat.com, "ADCC Rules for Beginners & Intermediate", pasted by the
 * owner) gives the illegal techniques by level — professionals, advanced /
 * intermediate, beginners — and the clocks; the ADCC Rules and Regulations
 * keep the scoring and the penalties. The Americas Opens' grid is a note.
 * Restated here independently from the page (rules-sources/adcc-europe/).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { RulesProfile } from '../src/shared/rules/types';

vi.mock('../src/app/db/rules', () => ({ recordRuleAnswer: vi.fn(), loadRuleAnswers: vi.fn() }));
vi.mock('../src/app/db/offmat', () => ({ setOffmatEntries: vi.fn(), loadOffmatRows: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { ADCC, ADCC_OPEN_CLOCK } = await import('../src/shared/rules/orgs/adcc');
const { adccBucket, matchClockFor, itemBuckets } = await import('../src/shared/rules/division');
const { verdictFor } = await import('../src/shared/rules/legality');
const { techClassOf } = await import('../src/shared/rules/techClass');
const { RULE_DOCS } = await import('../src/app/screens/rules/content/docs');
const { buildRuleItems } = await import('../src/shared/rules/questions');
const { FederationPage, clockLine } = await import('../src/app/screens/rules/FederationPage');
const orgCopy = await import('../src/app/screens/rules/content/orgCopy');
const { EXPLAINERS } = await import('../src/app/screens/rules/content/explainers');
const { questionView } = await import('../src/app/screens/rules/content/questions');
const labels = await import('../src/app/screens/rules/content/labels');
const { RULES_COPY } = await import('../src/app/screens/rules/rulesCopy');
const { searchTechniques } = await import('../src/app/screens/rules/rulesModel');
const { RulesHub } = await import('../src/app/screens/rules/RulesHub');
const { foldOffmat } = await import('../src/shared/offmatWeek');

const YEAR = 2026;
const athlete = (belt: RulesProfile['belt'], born = 1993, masters = false): RulesProfile => ({
  belt,
  born,
  masters,
});
const at = (bucket: string, tech: Parameters<typeof verdictFor>[2]) =>
  verdictFor('adcc', bucket, tech)?.consequence;

describe('the European Opens: two levels for an amateur', () => {
  it('beginners are white belts; blue to black are intermediate / advanced — masters by the same levels', () => {
    expect(ADCC.buckets).toEqual(['beg', 'ai']);
    expect(adccBucket(athlete('white'))).toBe('beg');
    for (const belt of ['blue', 'purple', 'brown', 'black'] as const) {
      expect(adccBucket(athlete(belt)), belt).toBe('ai');
    }
    // "Masters Beginner categories will use (BEGINNERS rules)"; the others the A/I rules.
    expect(adccBucket(athlete('white', 1980, true))).toBe('beg');
    expect(adccBucket(athlete('blue', 1980, true))).toBe('ai');
    expect(adccBucket(athlete('black', 1980, true))).toBe('ai');
  });

  it('the clock: beginners 5 min (2:30 + 2:30, finals 6), intermediate, advanced and masters 6 (3 + 3, finals 8)', () => {
    expect(ADCC_OPEN_CLOCK.beg.value).toEqual({
      minutes: 5,
      noPointsMinutes: 2.5,
      overtimeMinutes: 2.5,
      finalsMinutes: 6,
    });
    expect(ADCC_OPEN_CLOCK.ai.value).toEqual({
      minutes: 6,
      noPointsMinutes: 3,
      overtimeMinutes: 3,
      finalsMinutes: 8,
    });
    expect(matchClockFor('adcc', athlete('white'), YEAR)?.value.minutes).toBe(5);
    expect(matchClockFor('adcc', athlete('blue'), YEAR)?.value.minutes).toBe(6);
    expect(matchClockFor('adcc', athlete('blue', 1980, true), YEAR)?.value.minutes).toBe(6);
    expect(itemBuckets(athlete('blue'), YEAR).has('adcc:ai')).toBe(true);
    expect(itemBuckets(athlete('blue'), YEAR).has('adcc-clock:ai')).toBe(true);
    expect(itemBuckets(athlete('white'), YEAR).has('adcc-clock:beg')).toBe(true);
  });

  it('a white-belt master’s clock reads both ways ("… & MASTERS" 6 min, "Masters Beginner … BEGINNERS rules" 5): no clock, no clock question, the page says so', () => {
    const master = athlete('white', 1980, true);
    expect(matchClockFor('adcc', master, YEAR)).toBeNull();
    expect([...itemBuckets(master, YEAR)].some((b) => b.startsWith('adcc-clock:'))).toBe(false);
    // The other federations keep theirs.
    expect(matchClockFor('ibjjf', master, YEAR)).not.toBeNull();
    const html = renderToStaticMarkup(
      <FederationPage
        org="adcc"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile: master }}
        year={YEAR}
        attire="nogi"
        onEditDivision={() => undefined}
      />,
    );
    expect(html).toContain(RULES_COPY.clockUnclear.slice(0, 24));
  });

  it('its source is the European rules page, registered as official', () => {
    const doc = RULE_DOCS['adcc-europe-rules'];
    expect(doc.org).toBe('adcc');
    expect(doc.kind).toBe('official');
    expect(doc.url).toBe(
      'https://adcombat.com/adcc-rules-regulations/adcc-rules-for-beginners-intermediate/',
    );
    for (const row of ADCC.legality) {
      if (row.status === 'official') expect(row.src.doc, row.tech).toBe('adcc-europe-rules');
    }
  });
});

describe('what an intermediate (blue belt) may do at a European Open', () => {
  it('banned: heel hooks, knee-twisting foot locks, can openers, crossfaces, crucifixes, the "rape choke"', () => {
    for (const tech of [
      'heel_hook',
      'knee_twisting_lock',
      'can_opener',
      'crossface',
      'crucifix',
      'throat_attack',
      'neck_crank',
      'slam',
      'spiking',
      'small_joint',
    ] as const) {
      expect(at('ai', tech), tech).toBe('illegal');
    }
  });

  it('allowed: straight ankle locks, knee bars, slicers, wrist locks, reaping — and what only the Americas ban (scissor takedown, jumping guard)', () => {
    for (const tech of [
      'straight_ankle_lock',
      'knee_bar',
      'calf_slicer',
      'bicep_slicer',
      'wrist_lock',
      'kidney_squeeze',
      'knee_reaping',
      'jumping_closed_guard',
      'scissor_takedown',
    ] as const) {
      expect(at('ai', tech), tech).toBe('legal');
    }
    // Not listed for beginners either: the Americas' bans are not Europe's.
    expect(at('beg', 'scissor_takedown')).toBe('legal');
    expect(at('beg', 'jumping_closed_guard')).toBe('legal');
  });

  it('a beginner also loses toe holds, knee bars, calf and biceps slicers and twisters', () => {
    for (const tech of [
      'toe_hold',
      'knee_bar',
      'calf_slicer',
      'bicep_slicer',
      'spinal_lock',
    ] as const) {
      expect(at('beg', tech), tech).toBe('illegal');
    }
  });

  it('above beginners, a toe hold and a twister are left open: banned by name for beginners only, yet "No any foot locks that twist the knee" and "No neck cranks" reach higher — unclear, never asked; the beginners’ ban is asked', () => {
    const ids = new Set(buildRuleItems().map((i) => i.id));
    for (const tech of ['toe_hold', 'spinal_lock'] as const) {
      expect(at('ai', tech), tech).toBe('unclear');
      expect(at('beg', tech), tech).toBe('illegal');
      expect(ids.has(`adcc.legal.${tech}.ai`), tech).toBe(false);
      expect(ids.has(`adcc.legal.${tech}.beg`), tech).toBe(true);
    }
  });

  it('what the page leaves open stays unclear, never quizzed: a turning ankle lock or an outward toe hold ("foot locks that twist the knee"?)', () => {
    for (const tech of ['ankle_lock_turning', 'toe_hold_outward'] as const) {
      expect(at('ai', tech), tech).toBe('unclear');
      expect(at('beg', tech), tech).toBe('unclear');
    }
  });
});

describe('crossfaces and crucifixes, new rules', () => {
  it('a card’s name never gets their line: a crossface or a crucifix is mostly the control a move starts from ("Kimura from crossface"), a crank names IBJJF’s spinal-lock row too, and the line names no rule', () => {
    for (const name of [
      'Crucifix',
      'Crucifix armbar',
      'Crucifix neck crank',
      'Crossface choke',
      'Crossface crank',
      'Kimura from crossface',
      'Single leg vs crossface',
      'Getting out of the crucifix',
    ]) {
      expect(techClassOf(name, 'submission'), name).toBeNull();
      expect(techClassOf(name, ''), name).toBeNull();
    }
  });

  it('"Can I…?" finds them; IBJJF and Grappling Industries do not list them', () => {
    expect(searchTechniques('crossface')).toEqual(['crossface']);
    expect(searchTechniques('crucifix')).toEqual(['crucifix']);
    expect(verdictFor('ibjjf', 'c4', 'crossface')).toBeNull();
    expect(verdictFor('grappling', 'c3', 'crucifix')).toBeNull();
  });
});

describe('the wording', () => {
  it('ADCC pages and questions say these are the European Opens rules, and name the Americas differences', () => {
    expect(labels.ORG_RULESET.adcc).toMatch(/European Opens/);
    expect(labels.ADCC_EUROPE).toBe('ADCC Open (Europe)');
    expect(RULES_COPY.adccRegion).toMatch(/European Opens/);
    expect(RULES_COPY.adccRegion).toMatch(/Americas/);
    expect(labels.BUCKET_NAME.adcc['ai']).toMatch(/intermediate/i);
  });

  it('the hub’s "Can I…?" shows a blue belt the heel hook as illegal at ADCC', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <RulesHub
          asked="Heel hook (inside or outside)"
          data={{ answers: new Map(), offmat: foldOffmat([]), profile: athlete('blue') }}
          year={YEAR}
          next={null}
          attire="nogi"
          onAttire={() => undefined}
          onEditDivision={() => undefined}
          onNavigate={() => undefined}
        />
      </MemoryRouter>,
    );
    const row = html.slice(html.indexOf('>Heel hook (inside or outside)<'));
    expect(row.slice(0, row.indexOf('</li>'))).toMatch(/ADCC.*?Illegal/s);
  });
});

describe('the fact-check’s corrections (2026-10-27)', () => {
  const adccPage = (profile: RulesProfile = athlete('blue')) =>
    renderToStaticMarkup(
      <FederationPage
        org="adcc"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile }}
        year={YEAR}
        attire="nogi"
        onEditDivision={() => undefined}
      />,
    );

  it('the clock questions cite the European page, not the Americas clocks', () => {
    for (const item of buildRuleItems().filter((i) => i.kind === 'clock' && i.org === 'adcc')) {
      const level = item.id.split('.').pop() as 'beg' | 'ai';
      expect(questionView(item).src, item.id).toEqual(ADCC_OPEN_CLOCK[level].src);
    }
  });

  it('professionals means ADULT professionals: masters professionals use the advanced / intermediate rules', () => {
    const pro = orgCopy.ADCC_PRO.map((l) => l.text).join(' ');
    expect(pro).toMatch(/^Adult professionals/);
    expect(pro).toMatch(/Masters professionals use the advanced \/ intermediate rules/);
    // The professionals' own neck-crank line, not only the full nelson.
    expect(pro).toMatch(/traps both shoulders/);
    const legLocks = EXPLAINERS.leg_locks.rules.flatMap((b) => b.steps).join(' ');
    expect(legLocks).toMatch(/masters professionals keep the advanced \/ intermediate rules/);
    const all = Object.values(EXPLAINERS)
      .flatMap((e) => [...e.mistakes, ...e.forYourGame, ...e.rules.flatMap((b) => b.steps)])
      .join(' ');
    expect(all).not.toMatch(/(?<!adult )professionals only/);
  });

  it('finals: the clock lines give them, the Match section explains them and the absolute; "Also banned" holds bans only', () => {
    expect(clockLine(ADCC_OPEN_CLOCK.ai.value)).toMatch(/finals 8 min/);
    expect(clockLine(ADCC_OPEN_CLOCK.beg.value)).toMatch(/finals 6 min/);
    expect(orgCopy.ADCC_EUROPE_ALSO.some((l) => /final/i.test(l.text))).toBe(false);
    const html = adccPage();
    expect(html).toMatch(/only minus points count in the first half/);
    expect(html).toMatch(/The absolute: 10 minutes/);
  });

  it('the banner: what the page doesn’t list is read as allowed; scoring from the Rules and Regulations; the Americas’ differences exactly as their rules give them', () => {
    const banner = RULES_COPY.adccRegion;
    expect(banner).toMatch(/what the page doesn’t list as allowed/);
    expect(banner).toMatch(/the page covers neither/);
    expect(banner).not.toMatch(/crossface/);
    expect(banner).toMatch(/masters beginners and intermediates may not heel hook/);
    expect(orgCopy.ADCC_AMERICAS_SRC.doc).toBe('adcc-rules-2026');
    expect(orgCopy.ADCC_AMERICAS_SRC.loc).toMatch(/North & South America rules modification/);
  });

  it('the levels by belt are cited (Rules and Regulations p. 15), and the event decides', () => {
    expect(orgCopy.ADCC_LEVELS.src).toEqual({
      doc: 'adcc-rules-2026',
      loc: 'Belts or training experience for skill levels, p. 15',
    });
    expect(orgCopy.ADCC_LEVELS.text).toMatch(/your event’s page decides/);
    expect(adccPage()).toContain('Belts or training experience for skill levels, p. 15');
  });

  it('jumping guard is legal at ADCC but costs a point once points count: no answer says "no foul"', () => {
    expect(labels.CONSEQUENCE_OPTION.legal).toBe('Legal');
  });

  it('quotes stay verbatim: the Americas’ "NO belly-down CROSS ashi", the beginners’ "No opposite RNC applying pressure on the neck"', () => {
    const reaping = EXPLAINERS.reaping.rules.flatMap((b) => b.steps).join(' ');
    expect(reaping).toContain('“NO belly-down CROSS ashi”');
    expect(orgCopy.ADCC_EUROPE_ALSO.map((l) => l.text).join(' ')).toContain(
      '“No opposite RNC applying pressure on the neck”',
    );
  });

  it('the European page is undated: no publication date, its own title', () => {
    const doc = RULE_DOCS['adcc-europe-rules'];
    expect(doc.published).toBeNull();
    expect(doc.title).toBe('ADCC Rules for Beginners & Intermediate');
  });

  it('the crucifix ban is read literally — and the explainer says so, with the referee', () => {
    const game = EXPLAINERS.adcc_flow.forYourGame.join(' ');
    expect(game).toMatch(/“any crucifix”/);
    expect(game).toMatch(/read literally/);
  });
});

describe('the fact-check’s second pass (2026-10-27)', () => {
  const adccPage = (profile: RulesProfile = athlete('blue')) =>
    renderToStaticMarkup(
      <FederationPage
        org="adcc"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile }}
        year={YEAR}
        attire="nogi"
        onEditDivision={() => undefined}
      />,
    );

  it('no clock line gives every master 6 minutes: a masters beginner’s reads both ways everywhere', () => {
    const flow = EXPLAINERS.adcc_flow.rules.flatMap((b) => b.steps).join(' ');
    expect(flow).not.toMatch(/every masters level/);
    expect(flow).toMatch(/A masters beginner: 5 or 6/);
    expect(RULES_COPY.adccClockOthers).toBe('Advanced and intermediate, adults and masters');
    expect(orgCopy.ADCC_EUROPE_MATCH.map((l) => l.text).join(' ')).not.toMatch(
      /intermediate and masters/,
    );
    // The Match section names the masters beginner's case too.
    const html = adccPage();
    expect(html.split(RULES_COPY.clockUnclear.slice(0, 24)).length - 1).toBeGreaterThanOrEqual(1);
  });

  it('a name that mentions a crossface or a crucifix gets no line, whatever else it names', () => {
    for (const name of [
      'Crucifix wrist lock',
      'Bicep slicer from crossface',
      'Knee bar from the crucifix',
      'Straight ankle lock, crossface first',
    ]) {
      expect(techClassOf(name, 'submission'), name).toBeNull();
    }
    // Without them, the class reads as before.
    expect(techClassOf('Wrist lock', 'submission')).toBe('wrist_lock');
  });

  it('masters professionals use the advanced / intermediate rules, so no line says "below professional"', () => {
    const prose = [
      ...orgCopy.ADCC_EUROPE_ALSO.map((l) => l.text),
      ...orgCopy.ADCC_PRO.map((l) => l.text),
      ...Object.values(EXPLAINERS).flatMap((e) => [
        e.oneLine,
        ...e.mistakes,
        ...e.forYourGame,
        ...e.rules.flatMap((b) => b.steps),
      ]),
      RULES_COPY.adccRegion,
    ].join(' ');
    expect(prose).not.toMatch(/below professional/);
    expect(orgCopy.ADCC_EUROPE_ALSO.map((l) => l.text).join(' ')).toMatch(
      /nose or mouth with your hands — for all but adult professionals/,
    );
  });

  it('the banner says "not listed = allowed" is the app’s reading', () => {
    expect(RULES_COPY.adccRegion).toMatch(/The app reads what the page doesn’t list as allowed/);
  });

  it('a toe hold’s and a twister’s source say what is sure for beginners and what is open above, without a question mark', () => {
    for (const tech of ['toe_hold', 'spinal_lock'] as const) {
      const row = ADCC.legality.find((r) => r.tech === tech);
      expect(row?.src.loc, tech).not.toMatch(/\?$/);
      expect(row?.src.loc, tech).toMatch(/advanced \/ intermediate: unclear/);
    }
    expect(ADCC.legality.find((r) => r.tech === 'spinal_lock')?.src.loc).toMatch(
      /neck cranks banned/,
    );
  });

  it('a tied match ends in a referee decision, judged first on who attacked — one wording', () => {
    expect(EXPLAINERS.adcc_flow.oneLine).toMatch(
      /a referee decision, judged first on who attacked/,
    );
    expect(EXPLAINERS.adcc_flow.oneLine).not.toMatch(/the judges pick/);
  });
});

describe('the fact-check’s third pass (2026-10-27)', () => {
  it('a final’s 4 + 4 is advanced and intermediate’s: professionals and the absolute have 20-minute finals', () => {
    const finals = [
      orgCopy.ADCC_EUROPE_MATCH.map((l) => l.text).join(' '),
      EXPLAINERS.adcc_flow.rules.flatMap((b) => b.steps).join(' '),
    ];
    for (const text of finals) {
      expect(text).not.toMatch(/above beginners/);
      expect(text).toMatch(/advanced and intermediate \(adults and masters\)/);
    }
  });

  it('the control blocker reads plurals and -ing forms too', () => {
    for (const name of [
      'Wrist lock while crossfacing',
      'Knee bar against crossfaces',
      'Crucifixes',
    ]) {
      expect(techClassOf(name, 'submission'), name).toBeNull();
    }
  });

  it('the masters beginner’s line in Match cites both clocks', () => {
    const html = renderToStaticMarkup(
      <FederationPage
        org="adcc"
        data={{ answers: new Map(), offmat: foldOffmat([]), profile: athlete('blue') }}
        year={YEAR}
        attire="nogi"
        onEditDivision={() => undefined}
      />,
    );
    const at = html.indexOf(RULES_COPY.clockUnclear.slice(0, 24));
    expect(at).toBeGreaterThan(-1);
    const item = html.slice(at, html.indexOf('</li>', at));
    expect(item).toContain('Time limits, BEGINNERS');
    expect(item).toContain('Time limits, ADVANCED, INTERMEDIATE &amp; MASTERS');
  });
});

/**
 * Rules content integrity (SPEC §7 "Rules"): every fact cites a document of
 * the registry, official facts cite official documents, secondary explainers
 * are only ever cited as secondary, and the registry itself is well-formed.
 */
import { describe, expect, it } from 'vitest';
import { isRuleDocId, RULE_DOCS, RULES_CHECKED } from '../src/app/screens/rules/content/docs';
import { ENTANGLEMENT_ROWS } from '../src/shared/rules/entanglements';
import { ORG_RULES } from '../src/shared/rules/legality';
import { ADCC_OPEN_CLOCK } from '../src/shared/rules/orgs/adcc';
import { GRAPPLING_CLOCK } from '../src/shared/rules/orgs/grappling';
import { IBJJF, IBJJF_DURATIONS } from '../src/shared/rules/orgs/ibjjf';
import { ORG_IDS, STATUSES, type Sourced } from '../src/shared/rules/types';

/** Every sourced statement of the model, labelled for failure messages. */
function allSourced(): [string, Sourced][] {
  const out: [string, Sourced][] = [];
  for (const org of ORG_IDS) {
    const r = ORG_RULES[org];
    for (const row of r.legality) out.push([`${org}.legal.${row.tech}`, row]);
    for (const [action, fact] of Object.entries(r.scoring)) {
      if (fact !== undefined) out.push([`${org}.score.${action}`, fact]);
    }
    for (const foul of r.fouls) out.push([`${org}.foul.${foul.foul}`, foul]);
    for (const [key, fact] of Object.entries(r.notions)) out.push([`${org}.notion.${key}`, fact]);
    out.push(
      [`${org}.stabilize`, r.stabilizeSeconds],
      [`${org}.accumulation`, r.accumulation],
      [`${org}.bodyTriangle`, r.bodyTriangle],
      [`${org}.advantages`, r.advantages],
      [`${org}.negativePoints`, r.negativePoints],
      [`${org}.overtime`, r.overtime],
      [`${org}.decision`, r.decision],
      [`${org}.mastersAge`, r.mastersAge],
    );
    if (r.ladder !== null) out.push([`${org}.ladder`, r.ladder]);
  }
  for (const row of ENTANGLEMENT_ROWS) out.push([`entanglement.${row.position}`, row]);
  out.push(['adcc.clock.beg', ADCC_OPEN_CLOCK.beg], ['adcc.clock.ai', ADCC_OPEN_CLOCK.ai]);
  out.push(['grappling.clock', GRAPPLING_CLOCK]);
  for (const [group, table] of Object.entries(IBJJF_DURATIONS)) {
    if ('src' in table) out.push([`ibjjf.clock.${group}`, table]);
    else
      for (const [belt, fact] of Object.entries(table))
        out.push([`ibjjf.clock.${group}.${belt}`, fact]);
  }
  return out;
}

describe('sources', () => {
  const sourced = allSourced();

  it('every fact cites a registered document and a place in it', () => {
    for (const [label, fact] of sourced) {
      expect(isRuleDocId(fact.src.doc), `${label} → ${fact.src.doc}`).toBe(true);
      expect(fact.src.loc.trim(), label).not.toBe('');
      expect(STATUSES, label).toContain(fact.status);
    }
  });

  it('official facts cite official documents; secondary documents back only secondary facts', () => {
    for (const [label, fact] of sourced) {
      if (!isRuleDocId(fact.src.doc)) continue;
      const kind = RULE_DOCS[fact.src.doc].kind;
      if (fact.status === 'official') expect(kind, label).toBe('official');
      if (kind === 'secondary') expect(fact.status, label).not.toBe('official');
    }
  });

  it("each federation's facts cite that federation's documents (or an independent explainer)", () => {
    for (const org of ORG_IDS) {
      for (const [label, fact] of sourced.filter(([l]) => l.startsWith(`${org}.`))) {
        if (!isRuleDocId(fact.src.doc)) continue;
        expect(RULE_DOCS[fact.src.doc].org, label).toBe(org);
      }
    }
  });

  it('the saddle is read as a reap past the body limit (IBJJF p. 32 photos: a DQ)', () => {
    const saddle = ENTANGLEMENT_ROWS.find((r) => r.position === 'inside_sankaku');
    expect(saddle?.reading).toBe('yes');
    expect(saddle?.becomes).toBe('foot_past_body_limit');
    expect(saddle?.status).toBe('secondary');
  });

  it('entanglement rows name only real IBJJF reaping cases', () => {
    const cases = new Set(
      (IBJJF.legality.find((r) => r.tech === 'knee_reaping')?.graded ?? []).map((g) => g.case),
    );
    for (const row of ENTANGLEMENT_ROWS) {
      if (row.becomes !== undefined) expect(cases.has(row.becomes), row.position).toBe(true);
    }
  });
});

describe('the document registry', () => {
  it('https URLs, ISO dates, a check date', () => {
    expect(RULES_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const [id, doc] of Object.entries(RULE_DOCS)) {
      expect(doc.url, id).toMatch(/^https:\/\//);
      // adcombat.com's European page carries no date.
      if (doc.published === null) continue;
      expect(doc.published, id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(doc.published <= RULES_CHECKED, id).toBe(true);
      expect(doc.title.trim(), id).not.toBe('');
    }
  });

  it('every registered document is cited somewhere', () => {
    const cited = new Set(allSourced().map(([, fact]) => fact.src.doc));
    for (const id of Object.keys(RULE_DOCS)) {
      // The 2024 update guide and poster are cross-checks of the Rules Book table;
      // the Americas Opens' grid is cited by the ADCC page's notes only (the app
      // teaches the European Opens).
      if (id === 'ibjjf-update-2024' || id === 'ibjjf-poster-2024' || id === 'adcc-grid-2026')
        continue;
      expect(cited.has(id), id).toBe(true);
    }
  });
});

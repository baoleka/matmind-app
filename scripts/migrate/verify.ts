/**
 * Migration hard gate (SPEC §12) — verifies the seeded LOCAL D1 database
 * against the legacy sources. Every count is recomputed from the sources
 * (gameplan.yaml, notes/*.md, concepts.yaml, concepts.md, legacy bjj.db dump)
 * via the same exported logic migrate.ts used — never hardcoded.
 *
 * The data changes allowed on top of the seed are the 0006 content fill
 * (scripts/content/gen-fill.ts) and the 0008 Standing retag
 * (scripts/content/retag-2026-10.ts): the techniques check accepts the rows
 * as seeded, or with either or both applied whole, nothing in between.
 *
 * Usage: npx tsx scripts/migrate/verify.ts   (after applying seed.sql, and
 * optionally `npm run content:fill:local`: 0006 then 0008)
 *        npx tsx scripts/migrate/verify.ts --persist-to <dir>
 *   verifies a scratch local D1 (wrangler's own `--persist-to`) instead of the
 *   shared `.wrangler/state` one, whose review_log also holds the app's and the
 *   smoke's reviews (the review_log check then fails; re-seeding keeps them).
 * Exits non-zero on any mismatch.
 */

import { pathToFileURL } from 'node:url';
import type { TechniqueRow } from '../../src/shared/types';
import { d1Query as localD1Query, persistArgs, type D1Row } from '../lib/d1';
import { applyFill, loadFill } from '../content/gen-fill';
import { applyRetag } from '../content/retag-2026-10';
import {
  buildSeed,
  loadInputs,
  parisNaiveToUtc,
  parisNaiveToUtcOrNull,
  type MigrationInputs,
  type MigrationReport,
  type Seed,
} from './migrate';

const ISO_Z_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

// ─── D1 access (wrangler d1 execute --local --json, scripts/lib/d1.ts) ───────

/** Re-exported: the tests import it from here (review 8). */
export { persistArgs };

const PERSIST_ARGS = persistArgs(process.argv.slice(2));

function d1Query(sql: string): D1Row[] {
  return localD1Query(sql, PERSIST_ARGS);
}

// ─── Assertion harness ───────────────────────────────────────────────────────

let failures = 0;
let passes = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passes += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${name}${detail === '' ? '' : ` — ${detail}`}`);
  }
}

function str(row: D1Row, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  return String(value);
}

function num(row: D1Row, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : Number(value);
}

function setEq(a: ReadonlySet<string>, b: ReadonlySet<string>): { ok: boolean; detail: string } {
  const missing = [...a].filter((x) => !b.has(x));
  const extra = [...b].filter((x) => !a.has(x));
  return {
    ok: missing.length === 0 && extra.length === 0,
    detail: `missing: [${missing.join(', ')}] extra: [${extra.join(', ')}]`,
  };
}

// ─── The §12 assertions ──────────────────────────────────────────────────────

function verify(inputs: MigrationInputs, expected: Seed, report: MigrationReport): void {
  const dbPositions = d1Query('SELECT * FROM positions ORDER BY id');
  const dbTechniques = d1Query('SELECT * FROM techniques ORDER BY id');
  const dbConcepts = d1Query('SELECT * FROM concepts ORDER BY id');
  const dbTechniqueConcepts = d1Query(
    'SELECT * FROM technique_concepts ORDER BY technique_id, concept_id',
  );
  const dbSrs = d1Query('SELECT * FROM srs_state ORDER BY technique_id');
  const dbReviewLog = d1Query('SELECT * FROM review_log ORDER BY id');
  const dbMeta = d1Query("SELECT value FROM meta WHERE key = 'change_seq'");

  // Positions: 13 gameplan + expected thematics, ids exact, ZERO ghosts.
  const expectedPositionIds = new Set(expected.positions.map((p) => p.id));
  const dbPositionIds = new Set(dbPositions.map((r) => str(r, 'id') ?? ''));
  {
    const { ok, detail } = setEq(expectedPositionIds, dbPositionIds);
    check(
      `positions: ${expected.positions.length} rows (${report.counts.gameplanPositions} gameplan + ${report.counts.thematicPositions} thematic), ids exact`,
      ok && dbPositions.length === expected.positions.length,
      detail,
    );
  }
  const expectedPositionById = new Map(expected.positions.map((p) => [p.id, p]));
  check(
    'positions: kind/name/sort_order/notes_md match sources',
    dbPositions.every((r) => {
      const e = expectedPositionById.get(str(r, 'id') ?? '');
      return (
        e !== undefined &&
        str(r, 'kind') === e.kind &&
        str(r, 'name') === e.name &&
        num(r, 'sort_order') === e.sort_order &&
        (str(r, 'notes_md') ?? '') === e.notes_md
      );
    }),
  );
  {
    const techByPosition = new Map<string, number>();
    for (const r of dbTechniques) {
      const pid = str(r, 'position_id') ?? '';
      techByPosition.set(pid, (techByPosition.get(pid) ?? 0) + 1);
    }
    const ghosts = dbPositions.filter(
      (r) =>
        (techByPosition.get(str(r, 'id') ?? '') ?? 0) === 0 && (str(r, 'notes_md') ?? '') === '',
    );
    check(
      'positions: ZERO empty ghost positions',
      ghosts.length === 0,
      ghosts.map((g) => str(g, 'id') ?? '?').join(', '),
    );
  }
  {
    // Files whose H1 matched nothing and created nothing must NOT exist as
    // positions (half-guard.md, turtle.md, side-control.md in the real data).
    const forbidden = report.unmatched.noteFilesWithoutPosition;
    check(
      `positions: no ghosts for ${forbidden.join(', ')}`,
      forbidden.length > 0 &&
        forbidden.every((file) => {
          const text = inputs.noteFiles.find((f) => f.name === file)?.text ?? '';
          const h1 = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? '';
          const id = h1.toLowerCase().replaceAll(' ', '_').replaceAll('-', '_').replaceAll("'", '');
          return !dbPositionIds.has(id);
        }),
    );
  }

  // Techniques: gameplan + orphans, metadata + notes verbatim.
  {
    const { ok, detail } = setEq(
      new Set(expected.techniques.map((t) => t.id)),
      new Set(dbTechniques.map((r) => str(r, 'id') ?? '')),
    );
    check(
      `techniques: ${expected.techniques.length} rows (${report.counts.gameplanTechniques} gameplan + ${report.counts.orphanTechniques} orphans), ids exact`,
      ok && dbTechniques.length === expected.techniques.length,
      detail,
    );
  }
  {
    // The 0006 content fill (§12) writes trigger/type of the rows it targets
    // on top of the seed, and the 0008 retag retypes three Standing rows, so
    // the local D1 is as seeded (`npm run migrate`), or seeded then filled and
    // retagged (`npm run content:fill:local`), or with one of the two only (a
    // `migrations apply --local` that met a seeded database): each all or
    // nothing, every field checked, both recomputed by the migrations' own
    // guards (`applyFill`, `applyRetag`).
    const mismatches = (against: ReadonlyMap<string, TechniqueRow>): string[] => {
      const bad: string[] = [];
      for (const r of dbTechniques) {
        const id = str(r, 'id') ?? '';
        const e = against.get(id);
        if (e === undefined) continue; // already reported by set equality
        const fieldsOk =
          str(r, 'position_id') === e.position_id &&
          str(r, 'name') === e.name &&
          str(r, 'type') === e.type &&
          str(r, 'leads_to') === e.leads_to &&
          str(r, 'trigger') === e.trigger &&
          (r['priority'] === null ? e.priority === null : num(r, 'priority') === e.priority) &&
          str(r, 'cue') === e.cue &&
          num(r, 'gi_only') === e.gi_only &&
          num(r, 'in_gameplan') === e.in_gameplan &&
          (str(r, 'notes_md') ?? '') === e.notes_md &&
          num(r, 'sort_order') === e.sort_order;
        if (!fieldsOk) bad.push(id);
      }
      return bad;
    };
    const filled = applyFill(expected.techniques, loadFill().entries);
    const states: [string, readonly TechniqueRow[]][] = [
      ['as seeded', expected.techniques],
      ['with the 0006 fill', filled],
      ['with the 0008 retag', applyRetag(expected.techniques)],
      ['with the 0006 fill and the 0008 retag', applyRetag(filled)],
    ];
    const results = states.map(
      ([name, rows]) => [name, mismatches(new Map(rows.map((t) => [t.id, t])))] as const,
    );
    const state = results.find(([, bad]) => bad.length === 0)?.[0] ?? null;
    check(
      `techniques: metadata + notes_md verbatim vs sources (${state ?? 'none of the seeded states'})`,
      state !== null,
      results.map(([name, bad]) => `${name}: [${bad.join(', ')}]`).join(' '),
    );
  }
  {
    const pos = (id: string): string | null => {
      const row = dbTechniques.find((r) => str(r, 'id') === id);
      return row === undefined ? null : str(row, 'position_id');
    };
    check(
      'techniques: entry_to_slx bare id belongs to Half Guard Bottom',
      pos('entry_to_slx') === 'half_guard_bottom',
      `got ${pos('entry_to_slx') ?? 'missing'}`,
    );
    check(
      'techniques: entry_to_slx__de_la_riva suffix exists under De La Riva',
      pos('entry_to_slx__de_la_riva') === 'de_la_riva',
      `got ${pos('entry_to_slx__de_la_riva') ?? 'missing'}`,
    );
    check(
      'techniques: general_principles collision — competition.md keeps bare id',
      pos('general_principles') === 'competition_&_progression' &&
        pos('general_principles__guard_passing') === 'guard_passing',
    );
  }
  {
    const positionIdSet = new Set(dbPositions.map((r) => str(r, 'id') ?? ''));
    const dangling = dbTechniques.filter((r) => !positionIdSet.has(str(r, 'position_id') ?? ''));
    check(
      "techniques: every technique's position exists",
      dangling.length === 0,
      dangling.map((r) => str(r, 'id') ?? '?').join(', '),
    );
  }

  // Concepts: ALL from notes/concepts.md, exactly the yaml universals.
  {
    const { ok, detail } = setEq(
      new Set(expected.concepts.map((c) => c.id)),
      new Set(dbConcepts.map((r) => str(r, 'id') ?? '')),
    );
    check(
      `concepts: ${expected.concepts.length} rows imported from notes/concepts.md`,
      ok && dbConcepts.length === expected.concepts.length,
      detail,
    );
  }
  {
    const expectedUniversals = new Set(
      expected.concepts.filter((c) => c.universal === 1).map((c) => c.id),
    );
    const dbUniversals = new Set(
      dbConcepts.filter((r) => num(r, 'universal') === 1).map((r) => str(r, 'id') ?? ''),
    );
    const { ok, detail } = setEq(expectedUniversals, dbUniversals);
    check(
      `concepts: exactly ${expectedUniversals.size} universal (overlay from concepts.yaml)`,
      ok && expectedUniversals.size === 5,
      detail,
    );
  }
  {
    const expectedConceptById = new Map(expected.concepts.map((c) => [c.id, c]));
    const bad = dbConcepts.filter((r) => {
      const e = expectedConceptById.get(str(r, 'id') ?? '');
      return (
        e === undefined ||
        str(r, 'name') !== e.name ||
        num(r, 'layer') !== e.layer ||
        (str(r, 'description') ?? '') !== e.description
      );
    });
    check(
      'concepts: name/layer/description verbatim vs concepts.md',
      bad.length === 0,
      bad.map((r) => str(r, 'id') ?? '?').join(', '),
    );
  }

  // technique_concepts: exact pairs, zero dangling, non-empty descriptions.
  {
    const expectedPairs = new Set(
      expected.technique_concepts.map((tc) => `${tc.technique_id}→${tc.concept_id}`),
    );
    const dbPairs = new Set(
      dbTechniqueConcepts.map(
        (r) => `${str(r, 'technique_id') ?? ''}→${str(r, 'concept_id') ?? ''}`,
      ),
    );
    const { ok, detail } = setEq(expectedPairs, dbPairs);
    check(
      `technique_concepts: ${expectedPairs.size} mapping rows exact`,
      ok && dbTechniqueConcepts.length === expected.technique_concepts.length,
      detail,
    );
  }
  {
    const conceptIdSet = new Set(dbConcepts.map((r) => str(r, 'id') ?? ''));
    const techniqueIdSet = new Set(dbTechniques.map((r) => str(r, 'id') ?? ''));
    const danglingConcept = dbTechniqueConcepts.filter(
      (r) => !conceptIdSet.has(str(r, 'concept_id') ?? ''),
    );
    const danglingTechnique = dbTechniqueConcepts.filter(
      (r) => !techniqueIdSet.has(str(r, 'technique_id') ?? ''),
    );
    check(
      'technique_concepts: zero rows referencing a missing concept or technique',
      danglingConcept.length === 0 && danglingTechnique.length === 0,
    );
  }
  {
    const descByConcept = new Map(
      dbConcepts.map((r) => [str(r, 'id') ?? '', str(r, 'description') ?? '']),
    );
    const emptyMapped = [
      ...new Set(dbTechniqueConcepts.map((r) => str(r, 'concept_id') ?? '')),
    ].filter((cid) => (descByConcept.get(cid) ?? '') === '');
    check(
      'concepts: zero empty descriptions among mapped concepts',
      emptyMapped.length === 0,
      emptyMapped.join(', '),
    );
  }

  // SRS: srs_state per technique; legacy rows verbatim-with-tz-conversion.
  check(
    `srs_state: count equals techniques count (${dbTechniques.length})`,
    dbSrs.length === dbTechniques.length && dbSrs.length === expected.srs_state.length,
    `srs_state=${dbSrs.length}`,
  );
  {
    const srsByTechnique = new Map(dbSrs.map((r) => [str(r, 'technique_id') ?? '', r]));
    const freshIds = new Set(report.techniquesWithoutLegacyCard);
    const expectedSrsByTechnique = new Map(expected.srs_state.map((s) => [s.technique_id, s]));

    // Recompute the card → technique join independently through the expected
    // seed: an imported row is one whose technique is NOT in the fresh list.
    const importedRows = expected.srs_state.filter((s) => !freshIds.has(s.technique_id));
    const bad: string[] = [];
    for (const e of importedRows) {
      const r = srsByTechnique.get(e.technique_id);
      if (
        r === undefined ||
        num(r, 'ease_factor') !== e.ease_factor ||
        num(r, 'interval_days') !== e.interval_days ||
        num(r, 'repetitions') !== e.repetitions ||
        str(r, 'next_review') !== e.next_review ||
        str(r, 'last_review') !== e.last_review ||
        num(r, 'seed_ease_factor') !== e.seed_ease_factor ||
        num(r, 'seed_interval_days') !== e.seed_interval_days ||
        num(r, 'seed_repetitions') !== e.seed_repetitions ||
        str(r, 'seed_next_review') !== e.seed_next_review ||
        str(r, 'seed_last_review') !== e.seed_last_review
      ) {
        bad.push(e.technique_id);
      }
    }
    check(
      `srs_state: ${inputs.legacyDb.cards.length} legacy rows verbatim with Europe/Paris → UTC Z conversion`,
      importedRows.length === inputs.legacyDb.cards.length && bad.length === 0,
      bad.join(', '),
    );

    // §9 fold-base guard: with no legacy reviews, every imported row's seed_*
    // must equal its state — the fold restarts from exactly the imported
    // history instead of wiping it (the bug this seed design exists to stop).
    const seedBad = importedRows.filter(
      (e) =>
        e.seed_ease_factor !== e.ease_factor ||
        e.seed_interval_days !== e.interval_days ||
        e.seed_repetitions !== e.repetitions,
    );
    check(
      'srs_state: imported rows seed verbatim (fold base preserves legacy history)',
      inputs.legacyDb.review_log.length > 0 || seedBad.length === 0,
      seedBad.map((e) => e.technique_id).join(', '),
    );

    // Spot check straight from the raw legacy dump (not via expected seed).
    const spotBad = inputs.legacyDb.cards.filter((card) => {
      const converted = parisNaiveToUtc(card.next_review);
      const convertedLast = parisNaiveToUtcOrNull(card.last_review);
      return ![...srsByTechnique.values()].some(
        (r) =>
          str(r, 'next_review') === converted &&
          str(r, 'last_review') === convertedLast &&
          num(r, 'ease_factor') === card.ease_factor &&
          num(r, 'interval_days') === card.interval_days &&
          num(r, 'repetitions') === card.repetitions,
      );
    });
    check(
      'srs_state: every legacy card has a matching converted row (raw-dump spot check)',
      spotBad.length === 0,
      spotBad.map((c) => `${c.source_file}:${c.section_id}`).join(', '),
    );

    const legacyEaseSum = inputs.legacyDb.cards.reduce((sum, c) => sum + c.ease_factor, 0);
    const dbImportedEaseSum = importedRows.reduce((sum, e) => {
      const r = srsByTechnique.get(e.technique_id);
      return sum + (r === undefined ? 0 : num(r, 'ease_factor'));
    }, 0);
    check(
      `srs_state: imported ease factors sum to the legacy sum (${legacyEaseSum})`,
      Math.abs(dbImportedEaseSum - legacyEaseSum) < 1e-9,
      `got ${dbImportedEaseSum}`,
    );

    const freshBad = [...freshIds].filter((id) => {
      const r = srsByTechnique.get(id);
      return (
        r === undefined ||
        num(r, 'ease_factor') !== 2.5 ||
        num(r, 'interval_days') !== 0 ||
        num(r, 'repetitions') !== 0 ||
        str(r, 'last_review') !== null ||
        !ISO_Z_RE.test(str(r, 'next_review') ?? '')
      );
    });
    check(
      `srs_state: fresh default rows for card-less techniques (${[...freshIds].join(', ')})`,
      freshIds.size > 0 && freshBad.length === 0,
      freshBad.join(', '),
    );
    // Sanity that the expected map is exhaustive.
    check(
      'srs_state: every technique has a row',
      dbTechniques.every((r) => expectedSrsByTechnique.has(str(r, 'id') ?? '')),
    );
  }

  // review_log: imported count matches the legacy dump (0 today).
  check(
    `review_log: ${inputs.legacyDb.review_log.length} rows imported`,
    dbReviewLog.length === inputs.legacyDb.review_log.length &&
      dbReviewLog.length === expected.review_log.length,
    `got ${dbReviewLog.length}` +
      (PERSIST_ARGS.length === 0 && dbReviewLog.length > inputs.legacyDb.review_log.length
        ? ' (a used local D1 keeps app and smoke reviews across re-seeds: verify a scratch one with --persist-to <dir>)'
        : ''),
  );

  // Sync bookkeeping: seqs assigned and change_seq advanced past them.
  {
    const allSeqs = [
      ...dbPositions,
      ...dbTechniques,
      ...dbConcepts,
      ...dbTechniqueConcepts,
      ...dbSrs,
      ...dbReviewLog,
    ].map((r) => num(r, 'updated_seq'));
    const maxSeq = allSeqs.length > 0 ? Math.max(...allSeqs) : 0;
    const changeSeq = Number(str(dbMeta[0] ?? {}, 'value') ?? '0');
    check(
      'sync: every row has updated_seq >= 1 and meta.change_seq >= max(updated_seq)',
      allSeqs.every((s) => Number.isInteger(s) && s >= 1) && changeSeq >= maxSeq,
      `change_seq=${changeSeq} maxSeq=${maxSeq}`,
    );
  }
}

function main(): void {
  const inputs = loadInputs();
  const { seed: expected, report } = buildSeed(inputs);
  verify(inputs, expected, report);

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
}

// Run only as the CLI: a test imports `persistArgs` without running the verify.
const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();

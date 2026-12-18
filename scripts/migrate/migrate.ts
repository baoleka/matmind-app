/**
 * Legacy migration (SPEC §12) — ordered algorithm, verified against the real
 * data at ~/bjj-study-tools.
 *
 * Inputs:  gameplan/gameplan.yaml, notes/*.md, gameplan/concepts.yaml,
 *          scripts/migrate/legacy-db.json (produced by dump_db.py).
 * Outputs: scripts/migrate/{seed.json, seed.sql, migration-report.json}.
 *
 * seed.json matches the POST /api/import/seed body shape (rows WITHOUT
 * updated_seq); seed.sql assigns updated_seq 1..N itself and bumps
 * meta.change_seq so it can be applied directly with
 * `wrangler d1 execute matmind --local --file seed.sql`.
 *
 * All pure steps are exported so verify.ts and tests reuse the exact same
 * logic against the legacy sources.
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { conceptId, sanitizeId } from '../../src/shared/ids';
import {
  conceptMutationRowSchema,
  positionMutationRowSchema,
  reviewLogMutationRowSchema,
  srsStateRowSchema,
  techniqueConceptMutationRowSchema,
  techniqueMutationRowSchema,
} from '../../src/shared/schemas';
import type {
  ConceptRow,
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../../src/shared/types';

// ─── Paths ───────────────────────────────────────────────────────────────────

export const LEGACY_DIR = process.env.LEGACY_DIR ?? path.join(homedir(), 'bjj-study-tools');
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const LEGACY_DB_JSON = path.join(SCRIPT_DIR, 'legacy-db.json');
export const SEED_JSON = path.join(SCRIPT_DIR, 'seed.json');
export const SEED_SQL = path.join(SCRIPT_DIR, 'seed.sql');
export const REPORT_JSON = path.join(SCRIPT_DIR, 'migration-report.json');

// ─── Input schemas (zod narrows the yaml/json `unknown`s) ────────────────────

const gameplanOptionSchema = z.object({
  name: z.string().min(1),
  type: z.string().optional(),
  leads_to: z.string().optional(),
  trigger: z.string().optional(),
  priority: z.number().int().optional(),
  cue: z.string().optional(),
  gi_only: z.boolean().optional(),
});

const gameplanSchema = z.object({
  title: z.string().optional(),
  positions: z.array(
    z.object({
      name: z.string().min(1),
      type: z.string().optional(),
      options: z.array(gameplanOptionSchema).optional(),
    }),
  ),
});

const conceptsYamlSchema = z.object({
  definitions: z.record(
    z.string(),
    z.object({ layer: z.number().int(), universal: z.boolean().optional() }),
  ),
  mapping: z.record(z.string(), z.array(z.string())),
});

const legacyDbSchema = z.object({
  cards: z.array(
    z.object({
      id: z.number().int(),
      source_file: z.string(),
      section_id: z.string(),
      technique_name: z.string(),
      position_name: z.string(),
      ease_factor: z.number(),
      interval_days: z.number().int(),
      repetitions: z.number().int(),
      next_review: z.string(),
      last_review: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
  review_log: z.array(
    z.object({
      id: z.number().int(),
      card_id: z.number().int(),
      quality: z.number().int(),
      reviewed_at: z.string(),
    }),
  ),
});

export type LegacyDb = z.infer<typeof legacyDbSchema>;
export type LegacyCard = LegacyDb['cards'][number];

// ─── Timezone conversion: naive Europe/Paris → UTC ISO Z (§12.6) ─────────────

const PARIS_TZ = 'Europe/Paris';
const NAIVE_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/;

const parisFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PARIS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Offset (ms) of Europe/Paris from UTC at the given UTC instant. */
function parisOffsetAt(utcMs: number): number {
  const parts = new Map<string, string>();
  for (const part of parisFormatter.formatToParts(new Date(utcMs))) {
    parts.set(part.type, part.value);
  }
  const wall = Date.UTC(
    Number(parts.get('year')),
    Number(parts.get('month')) - 1,
    Number(parts.get('day')),
    Number(parts.get('hour')),
    Number(parts.get('minute')),
    Number(parts.get('second')),
  );
  return wall - utcMs;
}

/**
 * Convert a naive Europe/Paris timestamp (legacy `datetime.now().isoformat()`)
 * to a UTC ISO-8601 string with Z. The sub-second fraction is preserved
 * verbatim (offsets are whole minutes, so it never changes). Ambiguous
 * fall-back times resolve deterministically (fixed-point iteration).
 */
export function parisNaiveToUtc(naive: string): string {
  const match = NAIVE_RE.exec(naive.trim());
  if (match === null) throw new Error(`unparseable naive timestamp: ${naive}`);
  const [, y, mo, d, h, mi, s, frac] = match;
  const wallMs = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  // Fixed-point: guess the instant, look up the real offset there, re-derive.
  let utcMs = wallMs - parisOffsetAt(wallMs);
  utcMs = wallMs - parisOffsetAt(utcMs);
  const base = new Date(utcMs).toISOString().slice(0, 19);
  return frac !== undefined ? `${base}.${frac}Z` : `${base}Z`;
}

/** Same conversion for nullable columns. */
export function parisNaiveToUtcOrNull(naive: string | null): string | null {
  return naive === null ? null : parisNaiveToUtc(naive);
}

// ─── Notes parsing — same H1/H2 split semantics as legacy parse_notes_file ───

export interface NotesSection {
  /** H2 heading, trimmed. */
  name: string;
  /** sanitizeId(name) — the legacy section_id. */
  id: string;
  /** Body from H2 end to next H2 (or EOF), trimmed. Includes H3+ children. */
  content: string;
}

export interface ParsedNotesFile {
  /** H1 heading, trimmed. */
  positionName: string;
  /** Body between H1 and first H2 (or EOF), trimmed. */
  intro: string;
  sections: NotesSection[];
}

export function parseNotesFile(text: string): ParsedNotesFile | null {
  const h1 = /^#\s+(.+)$/m.exec(text);
  if (h1 === null) return null;
  const positionName = (h1[1] ?? '').trim();
  const h1End = h1.index + h1[0].length;

  const h2Matches = [...text.matchAll(/^##\s+(.+)$/gm)];
  const firstH2Start = h2Matches[0]?.index ?? text.length;
  const intro = text.slice(h1End, firstH2Start).trim();

  const sections: NotesSection[] = h2Matches.map((match, i) => {
    const name = (match[1] ?? '').trim();
    const start = (match.index ?? 0) + match[0].length;
    const end = h2Matches[i + 1]?.index ?? text.length;
    return { name, id: sanitizeId(name), content: text.slice(start, end).trim() };
  });

  return { positionName, intro, sections };
}

// ─── Concepts markdown (H2 = `Layer N — Title`, H3 = concept) ────────────────

export interface ParsedConcept {
  id: string;
  name: string;
  layer: number;
  description: string;
}

const LAYER_RE = /^Layer\s+(\d+)\s*[—–-]/;

export function parseConceptsMd(text: string): ParsedConcept[] {
  interface Heading {
    level: 2 | 3;
    name: string;
    start: number;
    end: number;
  }
  const headings: Heading[] = [];
  for (const match of text.matchAll(/^##\s+(.+)$/gm)) {
    const start = match.index ?? 0;
    headings.push({ level: 2, name: (match[1] ?? '').trim(), start, end: start + match[0].length });
  }
  for (const match of text.matchAll(/^###\s+(.+)$/gm)) {
    const start = match.index ?? 0;
    headings.push({ level: 3, name: (match[1] ?? '').trim(), start, end: start + match[0].length });
  }
  headings.sort((a, b) => a.start - b.start);

  const concepts: ParsedConcept[] = [];
  let currentLayer: number | null = null;
  for (const [i, heading] of headings.entries()) {
    if (heading.level === 2) {
      const layerMatch = LAYER_RE.exec(heading.name);
      if (layerMatch === null) {
        throw new Error(`concepts.md H2 is not a "Layer N — Title" heading: ${heading.name}`);
      }
      currentLayer = Number(layerMatch[1]);
      continue;
    }
    if (currentLayer === null) {
      throw new Error(`concepts.md H3 before any layer H2: ${heading.name}`);
    }
    const contentEnd = headings[i + 1]?.start ?? text.length;
    concepts.push({
      id: conceptId(heading.name),
      name: heading.name,
      layer: currentLayer,
      description: text.slice(heading.end, contentEnd).trim(),
    });
  }
  return concepts;
}

// ─── Inputs ──────────────────────────────────────────────────────────────────

export interface NoteFile {
  name: string;
  text: string;
}

export interface MigrationInputs {
  gameplanYaml: string;
  conceptsYaml: string;
  conceptsMd: string;
  /** notes/*.md excluding concepts.md, sorted by filename (legacy order). */
  noteFiles: NoteFile[];
  legacyDb: LegacyDb;
  /** Migration timestamp — every created_at/updated_at and fresh next_review. */
  now: string;
}

export function loadInputs(
  legacyDir: string = LEGACY_DIR,
  legacyDbJsonPath: string = LEGACY_DB_JSON,
): MigrationInputs {
  const notesDir = path.join(legacyDir, 'notes');
  const noteFiles = readdirSync(notesDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'concepts.md')
    .map((e) => e.name)
    .sort()
    .map((name) => ({ name, text: readFileSync(path.join(notesDir, name), 'utf8') }));

  let legacyDbRaw: string;
  try {
    legacyDbRaw = readFileSync(legacyDbJsonPath, 'utf8');
  } catch {
    throw new Error(
      `missing ${legacyDbJsonPath} — run \`python3 scripts/migrate/dump_db.py\` first`,
    );
  }

  return {
    gameplanYaml: readFileSync(path.join(legacyDir, 'gameplan', 'gameplan.yaml'), 'utf8'),
    conceptsYaml: readFileSync(path.join(legacyDir, 'gameplan', 'concepts.yaml'), 'utf8'),
    conceptsMd: readFileSync(path.join(legacyDir, 'notes', 'concepts.md'), 'utf8'),
    noteFiles,
    legacyDb: legacyDbSchema.parse(JSON.parse(legacyDbRaw)),
    now: new Date().toISOString(),
  };
}

// ─── Seed & report shapes ────────────────────────────────────────────────────

/** Matches the POST /api/import/seed body (rows without updated_seq). */
export interface Seed {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
  review_log: ReviewLogRow[];
}

export interface Suffixing {
  baseId: string;
  techniqueId: string;
  positionId: string;
  source: 'gameplan' | 'orphan';
}

export interface OrphanRecord {
  file: string;
  heading: string;
  techniqueId: string;
  positionId: string;
}

export interface MigrationReport {
  migratedAt: string;
  counts: {
    positions: number;
    gameplanPositions: number;
    thematicPositions: number;
    techniques: number;
    gameplanTechniques: number;
    orphanTechniques: number;
    concepts: number;
    universalConcepts: number;
    techniqueConcepts: number;
    srsStateRows: number;
    srsImportedFromCards: number;
    srsFreshDefaults: number;
    reviewLogRows: number;
  };
  suffixings: Suffixing[];
  orphans: OrphanRecord[];
  thematicPositionsCreated: { id: string; name: string; file: string }[];
  /** Mapping keys that are POSITION nodes — no technique_concepts home (§12.5 deviation note). */
  positionConceptMappingsSkipped: string[];
  /** Gameplan techniques no notes H2 joined (e.g. ankle_pick, guard_pull). */
  techniquesWithoutNotes: string[];
  /** Techniques with no legacy card → fresh default srs_state rows. */
  techniquesWithoutLegacyCard: string[];
  unmatched: {
    /** Legacy cards whose (source_file, section_id) joined no technique. */
    cards: string[];
    /** notes files whose H1 matched no position and created no thematic. */
    noteFilesWithoutPosition: string[];
  };
}

// ─── The ordered algorithm (§12.1–12.6) ──────────────────────────────────────

const SECTION_KEY_SEP = '\u0000';

export function buildSeed(inputs: MigrationInputs): { seed: Seed; report: MigrationReport } {
  const now = inputs.now;
  const gameplan = gameplanSchema.parse(parseYaml(inputs.gameplanYaml));
  const conceptsOverlay = conceptsYamlSchema.parse(parseYaml(inputs.conceptsYaml));

  // 1. Positions from gameplan.yaml (kind 'position', yaml order = sort_order).
  const positions: PositionRow[] = gameplan.positions.map((p, i) => ({
    id: sanitizeId(p.name),
    name: p.name,
    kind: 'position',
    type: p.type ?? null,
    notes_md: '',
    sort_order: i,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  }));
  const positionById = new Map(positions.map((p) => [p.id, p]));
  const gameplanPositionCount = positions.length;

  // 2. Techniques from gameplan options. Collision: FIRST yaml occurrence
  //    keeps the bare id, later ones get `__<position_id>`.
  const techniques: TechniqueRow[] = [];
  const byBaseId = new Map<string, TechniqueRow[]>();
  const techniqueCountByPosition = new Map<string, number>();
  const suffixings: Suffixing[] = [];

  const claimId = (baseId: string, positionId: string, source: Suffixing['source']): string => {
    const claimants = byBaseId.get(baseId);
    if (claimants === undefined || claimants.length === 0) return baseId;
    const id = `${baseId}__${positionId}`;
    if (techniques.some((t) => t.id === id)) {
      throw new Error(`suffixed id collides too: ${id}`);
    }
    suffixings.push({ baseId, techniqueId: id, positionId, source });
    return id;
  };

  const addTechnique = (row: TechniqueRow, baseId: string): TechniqueRow => {
    techniques.push(row);
    const list = byBaseId.get(baseId);
    if (list === undefined) byBaseId.set(baseId, [row]);
    else list.push(row);
    techniqueCountByPosition.set(
      row.position_id,
      (techniqueCountByPosition.get(row.position_id) ?? 0) + 1,
    );
    return row;
  };

  for (const [pi, p] of gameplan.positions.entries()) {
    const positionId = positions[pi]?.id ?? sanitizeId(p.name);
    for (const [oi, option] of (p.options ?? []).entries()) {
      const baseId = sanitizeId(option.name);
      const id = claimId(baseId, positionId, 'gameplan');
      addTechnique(
        {
          id,
          position_id: positionId,
          name: option.name,
          type: option.type ?? null,
          leads_to: option.leads_to ?? null,
          trigger: option.trigger ?? null,
          priority: option.priority ?? null,
          cue: option.cue ?? null,
          gi_only: option.gi_only === true ? 1 : 0,
          in_gameplan: 1,
          notes_md: '',
          sort_order: oi,
          created_at: now,
          updated_at: now,
          deleted_at: null,
        },
        baseId,
      );
    }
  }
  const gameplanTechniqueCount = techniques.length;

  // 3+4. Notes join (global by sanitizeId(H2); per-file scoping only for
  //      collided ids) + orphan H2s → in_gameplan=0 techniques, with thematic
  //      positions created ONLY for qualifying files.
  const joinedTechniqueByFileSection = new Map<string, TechniqueRow>();
  const orphans: OrphanRecord[] = [];
  const thematicPositionsCreated: MigrationReport['thematicPositionsCreated'] = [];
  const noteFilesWithoutPosition: string[] = [];

  for (const file of inputs.noteFiles) {
    const parsed = parseNotesFile(file.text);
    if (parsed === null) continue;
    const filePositionId = sanitizeId(parsed.positionName);
    const filePosition = positionById.get(filePositionId) ?? null;
    let parentForOrphans: PositionRow | null = filePosition;

    // Thematic position: created lazily, only when this file needs a home
    // (orphan H2 or non-empty intro) and its H1 matches no gameplan position.
    const ensureParent = (): PositionRow => {
      if (parentForOrphans !== null) return parentForOrphans;
      const thematic: PositionRow = {
        id: filePositionId,
        name: parsed.positionName,
        kind: 'thematic',
        type: null,
        notes_md: '',
        sort_order: positions.length,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      positions.push(thematic);
      positionById.set(thematic.id, thematic);
      thematicPositionsCreated.push({ id: thematic.id, name: thematic.name, file: file.name });
      parentForOrphans = thematic;
      return thematic;
    };

    // H1 intro → position notes (existing position, or a thematic if needed).
    if (parsed.intro !== '') {
      ensureParent().notes_md = parsed.intro;
    }

    for (const section of parsed.sections) {
      // Join only techniques that came from gameplan.yaml: orphan-created
      // techniques from OTHER files never absorb this file's section (each
      // legacy card is per (source_file, section_id) and needs its own row).
      const gameplanCandidates = (byBaseId.get(section.id) ?? []).filter(
        (t) => t.in_gameplan === 1,
      );
      let target: TechniqueRow;
      if (gameplanCandidates.length > 0) {
        // Collided id: prefer the technique whose position matches the file's
        // H1 (de-la-riva.md → entry_to_slx__de_la_riva); otherwise the bare-id
        // holder (half-guard.md → Half Guard Bottom's entry_to_slx).
        target =
          gameplanCandidates.length === 1
            ? (gameplanCandidates[0] as TechniqueRow)
            : (gameplanCandidates.find((t) => t.position_id === filePositionId) ??
              (gameplanCandidates[0] as TechniqueRow));
        target.notes_md = section.content;
      } else {
        // Orphan H2 → new technique, in_gameplan=0, same suffix rule.
        const parent = ensureParent();
        const id = claimId(section.id, parent.id, 'orphan');
        target = addTechnique(
          {
            id,
            position_id: parent.id,
            name: section.name,
            type: null,
            leads_to: null,
            trigger: null,
            priority: null,
            cue: null,
            gi_only: 0,
            in_gameplan: 0,
            notes_md: section.content,
            sort_order: techniqueCountByPosition.get(parent.id) ?? 0,
            created_at: now,
            updated_at: now,
            deleted_at: null,
          },
          section.id,
        );
        orphans.push({
          file: file.name,
          heading: section.name,
          techniqueId: id,
          positionId: parent.id,
        });
      }
      joinedTechniqueByFileSection.set(`${file.name}${SECTION_KEY_SEP}${section.id}`, target);
    }

    if (filePosition === null && parentForOrphans === null) {
      // e.g. half-guard.md, turtle.md, side-control.md — H2s joined globally,
      // empty intro, no orphans: NO ghost position.
      noteFilesWithoutPosition.push(file.name);
    }
  }

  // 5. Concepts: ALL from notes/concepts.md; overlay yaml universal flags and
  //    the node→concept mapping. Dangling ids = hard error.
  const parsedConcepts = parseConceptsMd(inputs.conceptsMd);
  const conceptIds = new Set(parsedConcepts.map((c) => c.id));
  if (conceptIds.size !== parsedConcepts.length) {
    throw new Error('duplicate concept ids derived from notes/concepts.md');
  }

  const universalIds = new Set(
    Object.entries(conceptsOverlay.definitions)
      .filter(([, def]) => def.universal === true)
      .map(([id]) => id),
  );
  for (const id of universalIds) {
    if (!conceptIds.has(id)) throw new Error(`universal concept id not in concepts.md: ${id}`);
  }
  for (const id of Object.keys(conceptsOverlay.definitions)) {
    if (!conceptIds.has(id))
      throw new Error(`concepts.yaml definition id not in concepts.md: ${id}`);
  }

  const concepts: ConceptRow[] = parsedConcepts.map((c) => ({
    id: c.id,
    name: c.name,
    layer: c.layer,
    universal: universalIds.has(c.id) ? 1 : 0,
    description: c.description,
    updated_at: now,
    deleted_at: null,
  }));

  const techniqueIdSet = new Set(techniques.map((t) => t.id));
  const technique_concepts: TechniqueConceptRow[] = [];
  const positionConceptMappingsSkipped: string[] = [];
  for (const [nodeId, mappedConceptIds] of Object.entries(conceptsOverlay.mapping)) {
    for (const cid of mappedConceptIds) {
      if (!conceptIds.has(cid)) {
        throw new Error(`dangling concept id in mapping for ${nodeId}: ${cid}`);
      }
    }
    if (techniqueIdSet.has(nodeId)) {
      const seen = new Set<string>();
      for (const cid of mappedConceptIds) {
        if (seen.has(cid)) continue;
        seen.add(cid);
        technique_concepts.push({
          technique_id: nodeId,
          concept_id: cid,
          updated_at: now,
          deleted_at: null,
        });
      }
    } else if (positionById.has(nodeId)) {
      // Position-level mappings have no technique_concepts home in the new
      // schema — recorded, not silently dropped.
      positionConceptMappingsSkipped.push(nodeId);
    } else {
      throw new Error(`dangling mapping node id (neither technique nor position): ${nodeId}`);
    }
  }

  // 6. SRS: legacy cards by (source_file, section_id) → the joined technique
  //    (suffix mapping respected via the join map). Verbatim ease/interval/
  //    reps; ALL timestamps naive Europe/Paris → UTC Z. Card-less techniques
  //    get fresh default rows.
  const srs_state: SrsStateRow[] = [];
  const srsByTechniqueId = new Map<string, LegacyCard>();
  const unmatchedCards: string[] = [];
  const cardByLegacyId = new Map<number, { card: LegacyCard; techniqueId: string }>();
  // §9 fold base: a card's state becomes the seed ONLY when no legacy reviews
  // exist for it — otherwise the state is the fold of those reviews and the
  // seed must stay at defaults or the fold would double-count them. (Legacy
  // has 0 review rows today, so every card seeds verbatim.)
  const cardsWithReviews = new Set(inputs.legacyDb.review_log.map((entry) => entry.card_id));

  for (const card of inputs.legacyDb.cards) {
    const key = `${card.source_file}${SECTION_KEY_SEP}${card.section_id}`;
    const technique = joinedTechniqueByFileSection.get(key);
    if (technique === undefined) {
      unmatchedCards.push(`${card.source_file}:${card.section_id}`);
      continue;
    }
    if (srsByTechniqueId.has(technique.id)) {
      throw new Error(`two legacy cards joined one technique: ${technique.id}`);
    }
    srsByTechniqueId.set(technique.id, card);
    cardByLegacyId.set(card.id, { card, techniqueId: technique.id });
    // The card's `created` timestamp survives as the technique's created_at.
    technique.created_at = parisNaiveToUtc(card.created_at);
    const seedsVerbatim = !cardsWithReviews.has(card.id);
    srs_state.push({
      technique_id: technique.id,
      ease_factor: card.ease_factor,
      interval_days: card.interval_days,
      repetitions: card.repetitions,
      next_review: parisNaiveToUtc(card.next_review),
      last_review: parisNaiveToUtcOrNull(card.last_review),
      seed_ease_factor: seedsVerbatim ? card.ease_factor : 2.5,
      seed_interval_days: seedsVerbatim ? card.interval_days : 0,
      seed_repetitions: seedsVerbatim ? card.repetitions : 0,
      seed_next_review: seedsVerbatim ? parisNaiveToUtc(card.next_review) : null,
      seed_last_review: seedsVerbatim ? parisNaiveToUtcOrNull(card.last_review) : null,
      updated_at: now,
    });
  }
  if (unmatchedCards.length > 0) {
    throw new Error(`legacy cards joined no technique: ${unmatchedCards.join(', ')}`);
  }

  const techniquesWithoutLegacyCard: string[] = [];
  for (const technique of techniques) {
    if (srsByTechniqueId.has(technique.id)) continue;
    techniquesWithoutLegacyCard.push(technique.id);
    srs_state.push({
      technique_id: technique.id,
      ease_factor: 2.5,
      interval_days: 0,
      repetitions: 0,
      next_review: now,
      last_review: null,
      seed_ease_factor: 2.5,
      seed_interval_days: 0,
      seed_repetitions: 0,
      seed_next_review: now,
      seed_last_review: null,
      updated_at: now,
    });
  }

  // review_log (legacy has 0 rows today — still implemented). Deterministic
  // ids keep re-runs idempotent.
  const review_log: ReviewLogRow[] = inputs.legacyDb.review_log.map((entry) => {
    const joined = cardByLegacyId.get(entry.card_id);
    if (joined === undefined) {
      throw new Error(`legacy review_log row ${entry.id} references unknown card ${entry.card_id}`);
    }
    return {
      id: `legacy_review_${String(entry.id).padStart(8, '0')}`,
      technique_id: joined.techniqueId,
      quality: entry.quality,
      advances: 1,
      recalled_text: null,
      ai_suggested_quality: null,
      reviewed_at: parisNaiveToUtc(entry.reviewed_at),
    };
  });

  const seed: Seed = { positions, techniques, concepts, technique_concepts, srs_state, review_log };
  const report: MigrationReport = {
    migratedAt: now,
    counts: {
      positions: positions.length,
      gameplanPositions: gameplanPositionCount,
      thematicPositions: positions.length - gameplanPositionCount,
      techniques: techniques.length,
      gameplanTechniques: gameplanTechniqueCount,
      orphanTechniques: techniques.length - gameplanTechniqueCount,
      concepts: concepts.length,
      universalConcepts: concepts.filter((c) => c.universal === 1).length,
      techniqueConcepts: technique_concepts.length,
      srsStateRows: srs_state.length,
      srsImportedFromCards: srsByTechniqueId.size,
      srsFreshDefaults: techniquesWithoutLegacyCard.length,
      reviewLogRows: review_log.length,
    },
    suffixings,
    orphans,
    thematicPositionsCreated,
    positionConceptMappingsSkipped,
    techniquesWithoutNotes: techniques
      .filter((t) => t.in_gameplan === 1 && t.notes_md === '')
      .map((t) => t.id),
    techniquesWithoutLegacyCard,
    unmatched: { cards: unmatchedCards, noteFilesWithoutPosition },
  };
  return { seed, report };
}

// ─── seed.sql generation ─────────────────────────────────────────────────────

/**
 * A value as a SQL literal: NULL, a bare number, or a single-quoted string
 * with `'` doubled. Shared with scripts/content/gen-fill.ts (the 0006 fill).
 */
export function sqlLit(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Row → column-value tuples per table, matching migrations/0001_init.sql.
 * updated_seq is assigned 1..N across the whole seed; meta.change_seq is
 * bumped (never lowered) at the end so post-migration syncs get fresh seqs.
 */
export function seedToSql(seed: Seed): string {
  let seq = 0;
  const statements: string[] = ['-- Generated by scripts/migrate/migrate.ts — do not edit.'];

  const emit = (table: string, columns: string[], rows: (string | number | null)[][]): void => {
    for (const row of rows) {
      seq += 1;
      statements.push(
        `INSERT OR REPLACE INTO ${table} (${columns.join(', ')}, updated_seq) VALUES (${[
          ...row.map(sqlLit),
          seq,
        ].join(', ')});`,
      );
    }
  };

  emit(
    'positions',
    [
      'id',
      'name',
      'kind',
      'type',
      'notes_md',
      'sort_order',
      'created_at',
      'updated_at',
      'deleted_at',
    ],
    seed.positions.map((p) => [
      p.id,
      p.name,
      p.kind,
      p.type,
      p.notes_md,
      p.sort_order,
      p.created_at,
      p.updated_at,
      p.deleted_at,
    ]),
  );
  emit(
    'techniques',
    [
      'id',
      'position_id',
      'name',
      'type',
      'leads_to',
      'trigger',
      'priority',
      'cue',
      'gi_only',
      'in_gameplan',
      'notes_md',
      'sort_order',
      'created_at',
      'updated_at',
      'deleted_at',
    ],
    seed.techniques.map((t) => [
      t.id,
      t.position_id,
      t.name,
      t.type,
      t.leads_to,
      t.trigger,
      t.priority,
      t.cue,
      t.gi_only,
      t.in_gameplan,
      t.notes_md,
      t.sort_order,
      t.created_at,
      t.updated_at,
      t.deleted_at,
    ]),
  );
  emit(
    'concepts',
    ['id', 'name', 'layer', 'universal', 'description', 'updated_at', 'deleted_at'],
    seed.concepts.map((c) => [
      c.id,
      c.name,
      c.layer,
      c.universal,
      c.description,
      c.updated_at,
      c.deleted_at,
    ]),
  );
  emit(
    'technique_concepts',
    ['technique_id', 'concept_id', 'updated_at', 'deleted_at'],
    seed.technique_concepts.map((tc) => [
      tc.technique_id,
      tc.concept_id,
      tc.updated_at,
      tc.deleted_at,
    ]),
  );
  emit(
    'srs_state',
    [
      'technique_id',
      'ease_factor',
      'interval_days',
      'repetitions',
      'next_review',
      'last_review',
      'seed_ease_factor',
      'seed_interval_days',
      'seed_repetitions',
      'seed_next_review',
      'seed_last_review',
      'updated_at',
    ],
    seed.srs_state.map((s) => [
      s.technique_id,
      s.ease_factor,
      s.interval_days,
      s.repetitions,
      s.next_review,
      s.last_review,
      s.seed_ease_factor,
      s.seed_interval_days,
      s.seed_repetitions,
      s.seed_next_review,
      s.seed_last_review,
      s.updated_at,
    ]),
  );
  emit(
    'review_log',
    [
      'id',
      'technique_id',
      'quality',
      'advances',
      'recalled_text',
      'ai_suggested_quality',
      'reviewed_at',
    ],
    seed.review_log.map((r) => [
      r.id,
      r.technique_id,
      r.quality,
      r.advances,
      r.recalled_text,
      r.ai_suggested_quality,
      r.reviewed_at,
    ]),
  );

  statements.push(
    `UPDATE meta SET value = CAST(MAX(CAST(value AS INTEGER), ${seq}) AS TEXT) WHERE key = 'change_seq';`,
  );
  return `${statements.join('\n')}\n`;
}

// ─── Safety net: validate the seed against the shared zod row schemas ────────

function validateSeed(seed: Seed): void {
  const check = (label: string, schema: z.ZodType, rows: readonly unknown[]): void => {
    for (const row of rows) {
      const result = schema.safeParse(row);
      if (!result.success) {
        const issue = result.error.issues[0];
        throw new Error(
          `seed validation failed in ${label}: ${issue?.path.join('.') ?? '?'}: ${issue?.message ?? '?'} — row ${JSON.stringify(row)}`,
        );
      }
    }
  };
  check('positions', positionMutationRowSchema, seed.positions);
  check('techniques', techniqueMutationRowSchema, seed.techniques);
  check('concepts', conceptMutationRowSchema, seed.concepts);
  check('technique_concepts', techniqueConceptMutationRowSchema, seed.technique_concepts);
  check('srs_state', srsStateRowSchema.omit({ updated_seq: true }), seed.srs_state);
  check('review_log', reviewLogMutationRowSchema, seed.review_log);
}

// ─── CLI entry ───────────────────────────────────────────────────────────────

function main(): void {
  const inputs = loadInputs();
  const { seed, report } = buildSeed(inputs);
  validateSeed(seed);

  writeFileSync(SEED_JSON, `${JSON.stringify(seed, null, 2)}\n`);
  writeFileSync(SEED_SQL, seedToSql(seed));
  writeFileSync(REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`);

  const c = report.counts;
  console.log(`seed written: ${SEED_JSON}, ${SEED_SQL}`);
  console.log(`report written: ${REPORT_JSON}`);
  console.log(
    [
      `positions ${c.positions} (${c.gameplanPositions} gameplan + ${c.thematicPositions} thematic)`,
      `techniques ${c.techniques} (${c.gameplanTechniques} gameplan + ${c.orphanTechniques} orphans)`,
      `concepts ${c.concepts} (${c.universalConcepts} universal)`,
      `technique_concepts ${c.techniqueConcepts}`,
      `srs_state ${c.srsStateRows} (${c.srsImportedFromCards} imported + ${c.srsFreshDefaults} fresh)`,
      `review_log ${c.reviewLogRows}`,
      `suffixings: ${report.suffixings.map((s) => s.techniqueId).join(', ') || 'none'}`,
    ].join('\n'),
  );
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();

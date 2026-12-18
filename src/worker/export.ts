/**
 * Pure builders for GET /api/export (SPEC §5): regenerate the legacy on-disk
 * format — notes/*.md (one per position: H1 + intro + H2 sections with
 * metadata comments), gameplan.yaml (in_gameplan=1 techniques of graph
 * positions), concepts.yaml (definitions + technique mapping) — plus
 * techniques.json (every card as stored) and videos.yaml and offmat.json,
 * NEW files over the legacy format (the last two when there is anything to
 * put in them).
 *
 * Pure functions over row arrays so they unit-test without a database.
 */
import { stringify } from 'yaml';
import { sanitizeId } from '../shared/ids';
import { offmatScopeKind, readOffmatValue, type OffmatValue } from '../shared/offmatEntry';
import type {
  ConceptRow,
  MediaRow,
  OffmatEntryRow,
  PositionRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../shared/types';

/** Legacy notes files are kebab-case (`half-guard.md`) — derive from the name. */
export function notesFileName(positionName: string): string {
  const base = positionName
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'position'}.md`;
}

/**
 * Metadata comment for a technique H2 section. Gameplan techniques also carry
 * this metadata in gameplan.yaml, but the comment makes every notes file
 * self-describing — without it, orphan (in_gameplan=0) technique metadata
 * would not survive a round trip. Defaults (gi_only=0, in_gameplan=1) and
 * null fields are omitted; a technique with nothing to record gets no comment
 * (closest to the legacy files, which have none).
 */
export function techniqueMetadataComment(t: TechniqueRow): string | null {
  const parts: string[] = [];
  if (t.type !== null) parts.push(`type: ${t.type}`);
  if (t.leads_to !== null) parts.push(`leads_to: ${t.leads_to}`);
  if (t.trigger !== null) parts.push(`trigger: ${t.trigger}`);
  if (t.priority !== null) parts.push(`priority: ${t.priority}`);
  if (t.cue !== null) parts.push(`cue: ${t.cue}`);
  if (t.gi_only === 1) parts.push('gi_only: true');
  if (t.in_gameplan === 0) parts.push('in_gameplan: false');
  if (parts.length === 0) return null;
  return `<!-- matmind ${parts.join(' | ')} -->`;
}

/** One notes file: `# Position` + intro + `## Technique` sections. */
export function buildNotesMarkdown(
  position: PositionRow,
  techniques: readonly TechniqueRow[],
): string {
  const chunks: string[] = [`# ${position.name}`];
  const intro = position.notes_md.trim();
  if (intro) chunks.push(intro);
  for (const t of techniques) {
    const section: string[] = [`## ${t.name}`];
    const comment = techniqueMetadataComment(t);
    if (comment) section.push(comment);
    const notes = t.notes_md.trim();
    if (notes) section.push(notes);
    chunks.push(section.join('\n\n'));
  }
  return `${chunks.join('\n\n')}\n`;
}

interface GameplanOption {
  name: string;
  type?: string;
  leads_to?: string;
  trigger?: string;
  priority?: number;
  cue?: string;
  gi_only?: boolean;
}

/**
 * gameplan.yaml — kind='position' rows only, options = in_gameplan=1
 * techniques, key order matching the legacy file.
 */
export function buildGameplanYaml(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): string {
  const doc = {
    title: 'My BJJ Game Plan',
    positions: positions
      .filter((p) => p.kind === 'position')
      .map((p) => {
        const options = techniques
          .filter((t) => t.position_id === p.id && t.in_gameplan === 1)
          .map((t) => {
            const option: GameplanOption = { name: t.name };
            if (t.type !== null) option.type = t.type;
            if (t.leads_to !== null) option.leads_to = t.leads_to;
            if (t.trigger !== null) option.trigger = t.trigger;
            if (t.priority !== null) option.priority = t.priority;
            if (t.cue !== null) option.cue = t.cue;
            if (t.gi_only === 1) option.gi_only = true;
            return option;
          });
        return p.type !== null
          ? { name: p.name, type: p.type, options }
          : { name: p.name, options };
      }),
  };
  return stringify(doc);
}

/**
 * concepts.yaml — `definitions` (id → layer / universal flag / description)
 * and `mapping` (technique node → concept ids). The description key is a
 * deliberate addition over the legacy file (legacy kept descriptions only in
 * notes/concepts.md); legacy readers ignore unknown keys.
 *
 * A card's node is keyed as a legacy reader derives it — `sanitizeId` of the
 * name gameplan.yaml and notes/*.md give it — not by its stored id, which
 * stays put across a rename and may carry a creation suffix: a renamed
 * card's links pointed at no node (build.py warned, migrate.ts aborted on a
 * "dangling mapping node id": max review run 4, export.ts:143). Two cards
 * whose names sanitize alike (one per position) share the format's one node,
 * so their links are joined; a link to a card the export leaves out (under a
 * deleted position) goes with it. techniques.json keeps every card's id.
 */
export function buildConceptsYaml(
  concepts: readonly ConceptRow[],
  techniqueConcepts: readonly TechniqueConceptRow[],
  techniques: readonly Pick<TechniqueRow, 'id' | 'name'>[],
): string {
  const definitions: Record<string, { layer: number; universal?: boolean; description?: string }> =
    {};
  const sorted = [...concepts].sort((a, b) => a.layer - b.layer || a.id.localeCompare(b.id));
  for (const concept of sorted) {
    const def: { layer: number; universal?: boolean; description?: string } = {
      layer: concept.layer,
    };
    if (concept.universal === 1) def.universal = true;
    if (concept.description.trim()) def.description = concept.description;
    definitions[concept.id] = def;
  }
  const nodeOf = new Map(techniques.map((t) => [t.id, sanitizeId(t.name)]));
  const nodes = new Map<string, Set<string>>();
  for (const link of techniqueConcepts) {
    const node = nodeOf.get(link.technique_id);
    if (node === undefined) continue;
    let ids = nodes.get(node);
    if (ids === undefined) nodes.set(node, (ids = new Set()));
    ids.add(link.concept_id);
  }
  const mapping: Record<string, string[]> = {};
  for (const node of [...nodes.keys()].sort((a, b) => a.localeCompare(b))) {
    mapping[node] = [...(nodes.get(node) ?? [])].sort((a, b) => a.localeCompare(b));
  }
  return stringify({ definitions, mapping });
}

/**
 * videos.yaml — video attachments grouped by owner kind then owner id, each
 * `{url, title?}` in sort_order. A NEW file over the legacy format (which
 * has no media concept); legacy readers ignore unknown files, and dropping
 * user-attached videos from the export would be silent data loss.
 */
export function buildVideosYaml(media: readonly MediaRow[]): string {
  const grouped: Record<
    'positions' | 'techniques',
    Record<string, { url: string; title?: string }[]>
  > = {
    positions: {},
    techniques: {},
  };
  const sorted = [...media].sort(
    (a, b) =>
      a.owner_id.localeCompare(b.owner_id) ||
      a.sort_order - b.sort_order ||
      a.id.localeCompare(b.id),
  );
  for (const row of sorted) {
    const bucket = row.owner_kind === 'position' ? grouped.positions : grouped.techniques;
    const entry: { url: string; title?: string } = { url: row.url };
    if (row.title.trim() !== '') entry.title = row.title;
    (bucket[row.owner_id] ??= []).push(entry);
  }
  return stringify(grouped);
}

/** An off-mat row as the export reads it: its scope, key and stored text. */
export type OffmatExportRow = Pick<OffmatEntryRow, 'scope' | 'key' | 'value'>;

type OffmatFields = Record<string, OffmatValue>;

/**
 * offmat.json (SPEC §5): Off the mat's inputs as plain data — the profile,
 * each week by its Monday, each competition by id — with keys sorted, cleared
 * and invalid inputs left out, deleted competitions left out. Null when
 * nothing is set (the file is then not written).
 */
export function buildOffmatJson(rows: readonly OffmatExportRow[]): string | null {
  const profile: OffmatFields = {};
  const weeks = new Map<string, OffmatFields>();
  const comps = new Map<string, OffmatFields>();
  for (const row of rows) {
    const kind = offmatScopeKind(row.scope);
    const value = readOffmatValue(row.scope, row.key, row.value);
    if (kind === null || value === null) continue;
    const bucket =
      kind === 'profile'
        ? profile
        : kind === 'week'
          ? (weeks.get(row.scope) ?? weeks.set(row.scope, {}).get(row.scope))
          : (comps.get(row.scope) ?? comps.set(row.scope, {}).get(row.scope));
    if (bucket !== undefined) bucket[row.key] = value;
  }
  const sorted = (fields: OffmatFields): OffmatFields =>
    Object.fromEntries(Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1)));
  const competitions = [...comps.entries()]
    .filter(([, fields]) => fields.state !== 'deleted')
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([scope, fields]) => ({ id: scope.slice('comp:'.length), ...sorted(fields) }));
  const weekEntries = [...weeks.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  if (Object.keys(profile).length === 0 && weekEntries.length === 0 && competitions.length === 0) {
    return null;
  }
  const data = {
    format: 'matmind-offmat',
    version: 1,
    profile: sorted(profile),
    weeks: Object.fromEntries(weekEntries.map(([monday, fields]) => [monday, sorted(fields)])),
    competitions,
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

export interface ExportFiles {
  [path: string]: string;
}

/** One card in techniques.json: as stored, notes byte for byte. */
export interface TechniqueExportRow {
  id: string;
  name: string;
  position_id: string;
  position_name: string;
  type: string | null;
  notes_md: string;
  updated_at: string;
}

/**
 * techniques.json (SPEC §5, card steps amendment): every card the export
 * holds, its notes exactly as stored. The notes files are the legacy format
 * — a card per `##`, its notes trimmed — so a card whose notes hold a `## `
 * line, or a position intro with one, cannot be read back from them; this
 * file can (`npm run notes:audit -- --backup`). A NEW file over the legacy
 * format, like videos.yaml and offmat.json.
 */
export function buildTechniquesJson(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): string {
  const names = new Map(positions.map((p) => [p.id, p.name] as const));
  const rows: TechniqueExportRow[] = techniques.map((t) => ({
    id: t.id,
    name: t.name,
    position_id: t.position_id,
    position_name: names.get(t.position_id) ?? t.position_id,
    type: t.type,
    notes_md: t.notes_md,
    updated_at: t.updated_at,
  }));
  return `${JSON.stringify(rows, null, 2)}\n`;
}

/**
 * The full export tree: notes/*.md + gameplan.yaml + concepts.yaml +
 * techniques.json (+ videos.yaml and offmat.json when any).
 */
export function buildExportFiles(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
  concepts: readonly ConceptRow[],
  techniqueConcepts: readonly TechniqueConceptRow[],
  media: readonly MediaRow[] = [],
  offmat: readonly OffmatExportRow[] = [],
): ExportFiles {
  const files: ExportFiles = {};
  const usedNames = new Set<string>();
  for (const position of positions) {
    let name = notesFileName(position.name);
    for (let i = 2; usedNames.has(name); i += 1) {
      name = notesFileName(position.name).replace(/\.md$/, `-${i}.md`);
    }
    usedNames.add(name);
    const own = techniques.filter((t) => t.position_id === position.id);
    files[`notes/${name}`] = buildNotesMarkdown(position, own);
  }
  files['gameplan.yaml'] = buildGameplanYaml(positions, techniques);
  files['concepts.yaml'] = buildConceptsYaml(concepts, techniqueConcepts, techniques);
  files['techniques.json'] = buildTechniquesJson(positions, techniques);
  if (media.length > 0) files['videos.yaml'] = buildVideosYaml(media);
  const offmatJson = buildOffmatJson(offmat);
  if (offmatJson !== null) files['offmat.json'] = offmatJson;
  return files;
}

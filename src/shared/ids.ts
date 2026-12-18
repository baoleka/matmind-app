/**
 * Content-id derivation (SPEC §3, §12.5).
 *
 * `sanitizeId` is an EXACT port of legacy `sanitize_id` in
 * ~/bjj-study-tools/tools/quiz.py:
 *
 *     return name.lower().replace(" ", "_").replace("-", "_").replace("'", "")
 *
 * Lowercase, ALL spaces/hyphens → `_`, ALL apostrophes stripped — everything
 * else (including `/`, `&`, `.`, `,` and leading digits) is kept verbatim.
 * Real ids depend on this: `entry_from_half_guard_/_failed_butterfly`,
 * `stance_&_grip_fighting`, `3_joint_rule`.
 */
export function sanitizeId(name: string): string {
  return name.toLowerCase().replaceAll(' ', '_').replaceAll('-', '_').replaceAll("'", '');
}

/**
 * The id of a NEW content row, a position or a technique: sanitizeId of the
 * trimmed name, with `_2` (`_3`, …) while it collides. ONE taken set holds
 * both tables — the graph keys positions and techniques by bare id — and it
 * must include tombstoned ids: a tombstone still owns its id (reusing it would
 * silently revive the dead row's history). '' for a blank name (callers
 * validate); a name with nothing left for an id (only apostrophes) gets
 * "untitled". The Inbox apply and both Library editors derive through this.
 */
export function deriveContentId(name: string, takenIds: ReadonlySet<string>): string {
  const trimmed = name.trim();
  if (trimmed === '') return '';
  const base = sanitizeId(trimmed) || 'untitled';
  if (!takenIds.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}_${n}`;
    if (!takenIds.has(candidate)) return candidate;
  }
}

/**
 * Concept-name normalization applied BEFORE sanitizeId when deriving concept
 * ids from notes/concepts.md H3 headings (SPEC §12.5): ` vs. ` → ` vs `,
 * then strip remaining periods. This is what makes mapping ids like
 * `single_vs_double_lever_control` ("Single vs. Double Lever Control")
 * resolve.
 */
export function normalizeConceptName(name: string): string {
  return name.replaceAll(' vs. ', ' vs ').replaceAll('.', '');
}

/** Concept id = sanitizeId of the normalized concept name (SPEC §12.5). */
export function conceptId(name: string): string {
  return sanitizeId(normalizeConceptName(name));
}

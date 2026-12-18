/**
 * A slice of the real deck (scripts/migrate/seed.json + the 0006 fill) for the
 * weekly theme tests: Single Leg X's 12 own cards and its 2 entries, Back
 * Control's 2 finishes and its 7 back takes (one of them, Deep X Back Take,
 * is also an SLX card), a few neighbours, a thematic page, a reference page,
 * a tombstoned card and a card of a tombstoned position. `leads_to` holds the
 * raw position NAME, as the seed does — the rule resolves it with sanitizeId.
 */
import type {
  PositionKind,
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../src/shared/types';

export const T0 = '2026-07-01T10:00:00.000Z';

export function position(
  id: string,
  name: string,
  kind: PositionKind = 'position',
  over: Partial<PositionRow> = {},
): PositionRow {
  return {
    id,
    name,
    kind,
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

export function technique(
  id: string,
  positionId: string,
  over: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name: id,
    type: 'sweep',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

export function srs(techniqueId: string, over: Partial<SrsStateRow> = {}): SrsStateRow {
  return {
    technique_id: techniqueId,
    ease_factor: 2.5,
    interval_days: 0,
    repetitions: 0,
    next_review: T0,
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: T0,
    ...over,
  };
}

export function review(id: string, techniqueId: string, reviewedAt: string): ReviewLogRow {
  return {
    id,
    technique_id: techniqueId,
    quality: 4,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

export function themeRow(
  weekStart: string,
  positionIds: readonly string[],
  updatedAt: string = `${weekStart}T08:00:00.000Z`,
): WeeklyThemeRow {
  return {
    week_start: weekStart,
    position_ids: JSON.stringify([...new Set(positionIds)].sort()),
    updated_at: updatedAt,
  };
}

export const POSITIONS: PositionRow[] = [
  position('single_leg_x', 'Single Leg X'),
  position('half_guard_bottom', 'Half Guard Bottom'),
  position('half_guard_top', 'Half Guard Top'),
  position('de_la_riva', 'De La Riva'),
  position('butterfly_guard', 'Butterfly Guard'),
  position('mount', 'Mount'),
  position('side_control_top', 'Side Control Top'),
  position('turtle_attack', 'Turtle Attack'),
  position('back_control', 'Back Control'),
  position('closed_guard', 'Closed Guard'),
  position('escapes', 'Escapes', 'thematic'),
  position('old_position', 'Old Position', 'position', { deleted_at: T0 }),
];

/** Single Leg X's own review cards (12). */
export const SLX_OWN = [
  technique('classic_sweep', 'single_leg_x', { leads_to: 'Half Guard Top' }),
  technique('deep_x_sweep', 'single_leg_x', { leads_to: 'Side Control Top' }),
  technique('deep_x_back_take', 'single_leg_x', { type: 'transition', leads_to: 'Back Control' }),
  technique('s_sweep', 'single_leg_x', { leads_to: 'Half Guard Top' }),
  technique('technical_stand_up', 'single_leg_x', { leads_to: 'Standing' }),
  technique('ankle_lock', 'single_leg_x', { type: 'submission' }),
  technique('entry_from_half_guard_/_failed_butterfly', 'single_leg_x', { type: 'transition' }),
  technique('sweep_when_opponent_pressures_back', 'single_leg_x', { in_gameplan: 0 }),
  technique('go_to_shin_to_shin', 'single_leg_x', { type: 'transition', in_gameplan: 0 }),
  technique('sleeve_sweep', 'single_leg_x', { in_gameplan: 0 }),
  technique('tap_sweep', 'single_leg_x', { in_gameplan: 0 }),
  technique('waiter_/_back_take', 'single_leg_x', { type: 'transition', in_gameplan: 0 }),
];

/** The cards elsewhere that lead INTO Single Leg X (2). */
export const SLX_ENTRIES = [
  technique('entry_to_slx', 'half_guard_bottom', { type: 'transition', leads_to: 'Single Leg X' }),
  technique('entry_to_slx__de_la_riva', 'de_la_riva', {
    type: 'transition',
    leads_to: 'Single Leg X',
  }),
];

/** Back Control's own finishes (2). */
export const BACK_OWN = [
  technique('rear_naked_choke', 'back_control', { type: 'submission' }),
  technique('bow_and_arrow', 'back_control', { type: 'submission' }),
];

/** The back takes leading INTO Back Control, Deep X Back Take (an SLX card) excluded here (6). */
export const BACK_ENTRIES_ELSEWHERE = [
  technique('back_take_from_butterfly', 'butterfly_guard', {
    type: 'transition',
    leads_to: 'Back Control',
  }),
  technique('collar_drag', 'de_la_riva', { leads_to: 'Back Control' }),
  technique('dogfight', 'half_guard_bottom', { type: 'transition', leads_to: 'Back Control' }),
  technique('gift_wrap_to_back', 'mount', { type: 'transition', leads_to: 'Back Control' }),
  technique('americana_to_gift_wrap', 'side_control_top', {
    type: 'transition',
    // The editor writes the resolved position ID once it resolves the name.
    leads_to: 'back_control',
  }),
  technique('belt_grip_back_take', 'turtle_attack', {
    type: 'transition',
    leads_to: 'Back Control',
  }),
];

/** Cards in no theme used below (neighbours, a thematic page's card). */
export const OTHERS = [
  technique('knee_shield_recovery', 'half_guard_bottom', { leads_to: 'Closed Guard' }),
  technique('underhook_reversal', 'half_guard_bottom', { leads_to: 'Side Control Top' }),
  technique('knee_slide', 'half_guard_top', { type: 'pass', leads_to: 'Side Control Top' }),
  technique('underhook_sweep', 'butterfly_guard', { leads_to: 'Half Guard Top' }),
  technique('back_escape_system', 'escapes', { type: 'escape' }),
];

/** Never theme cards: a reference page, a tombstoned card, a card of a dead position. */
export const NOT_CARDS = [
  technique('slx_overview', 'single_leg_x', { type: 'reference' }),
  technique('old_slx_sweep', 'single_leg_x', { deleted_at: T0 }),
  technique('orphan_entry', 'old_position', { leads_to: 'Single Leg X' }),
];

export const TECHNIQUES: TechniqueRow[] = [
  ...SLX_OWN,
  ...SLX_ENTRIES,
  ...BACK_OWN,
  ...BACK_ENTRIES_ELSEWHERE,
  ...OTHERS,
  ...NOT_CARDS,
];

export const ids = (rows: readonly TechniqueRow[]): string[] => rows.map((t) => t.id).sort();

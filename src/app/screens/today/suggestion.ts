/**
 * THE rehearse suggestion (SPEC §7): the weakest due A-game technique, pure.
 * Today's drill card, Rehearse's default picker, Review, the graph's Tonight
 * tab (all through todayLogic / todayHooks) and the graph's home camera
 * (graphData `homeSuggestion`, plan §4.3 "or the Today suggestion's
 * position") call this one function, so every surface names the same
 * technique in every state, the zero-due one included. With a weekly theme
 * (§7 "Weekly theme") it drills the theme: every pool is its cards.
 *
 * Its own module, like ./dueCount (follow-up A6): the graph derives its home
 * from it on every view, and todayLogic (weeks on track, fading areas, drill
 * copy) must stay off the graph's load path (plan §7 bundle budget). Imports
 * ./dueCount and shared/weeklyTheme (both already in the entry chunk) and one
 * constant.
 */
import { SM2_DEFAULT_EASE } from '../../../shared/constants';
import type { PositionRow, SrsStateRow, TechniqueRow, WeeklyThemeRow } from '../../../shared/types';
import { activeTheme, inTheme } from '../../../shared/weeklyTheme';
import { isDue, livePositionIds, reviewCards } from './dueCount';

export interface RehearseSuggestion {
  technique: TechniqueRow;
  positionName: string | null;
  ease: number;
  due: boolean;
  /** True when it came from the A-game (priority 1) pool. */
  aGame: boolean;
}

/** What pickSuggestion actually reads — lets hooks load only these tables. */
export interface SuggestionInputs {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  srsStates: readonly SrsStateRow[];
  /**
   * The weekly_themes rows (§7 "Weekly theme"): with a theme in force that
   * holds cards, the suggestion is drawn from its cards only. Absent or no
   * theme = the whole deck.
   */
  weeklyThemes?: readonly WeeklyThemeRow[];
}

/** The review cards the suggestion draws from: the weekly theme's, when it holds any. */
function suggestionPool(inputs: SuggestionInputs, nowIso: string): TechniqueRow[] {
  const cards = reviewCards(inputs);
  const theme = activeTheme(
    inputs.weeklyThemes ?? [],
    livePositionIds(inputs.positions),
    new Date(nowIso),
  );
  if (theme === null) return cards;
  const positions = new Set(theme.positionIds);
  const themed = cards.filter((t) => inTheme(t, positions));
  return themed.length > 0 ? themed : cards;
}

/**
 * Weakest due A-game technique (priority 1, lowest ease). Falls back so the
 * suggestion survives the zero-due state (§7): A-game due → A-game → due → any
 * — every pool inside the weekly theme when one is in force (`suggestionPool`).
 * Only review cards are suggested: a reference page (`reviewCards`) is never
 * drilled, rehearsed by default nor the graph's home.
 */
export function pickSuggestion(
  inputs: SuggestionInputs,
  nowIso: string,
): RehearseSuggestion | null {
  const alive = suggestionPool(inputs, nowIso);
  if (alive.length === 0) return null;
  const srsByTech = new Map(inputs.srsStates.map((s) => [s.technique_id, s]));
  const easeOf = (t: TechniqueRow) => srsByTech.get(t.id)?.ease_factor ?? SM2_DEFAULT_EASE;
  const dueOf = (t: TechniqueRow) => isDue(srsByTech.get(t.id), nowIso);

  const aGame = alive.filter((t) => t.priority === 1);
  const pools: TechniqueRow[][] = [aGame.filter(dueOf), aGame, alive.filter(dueOf), alive];
  const pool = pools.find((p) => p.length > 0);
  if (pool === undefined) return null;

  const weakest = [...pool].sort((a, b) => {
    const d = easeOf(a) - easeOf(b);
    if (d !== 0) return d;
    const na = srsByTech.get(a.id)?.next_review ?? '';
    const nb = srsByTech.get(b.id)?.next_review ?? '';
    if (na !== nb) return na < nb ? -1 : 1;
    return a.name.localeCompare(b.name);
  })[0];
  if (weakest === undefined) return null;

  const position = inputs.positions.find((p) => p.id === weakest.position_id);
  return {
    technique: weakest,
    positionName: position?.name ?? null,
    ease: easeOf(weakest),
    due: dueOf(weakest),
    aGame: weakest.priority === 1,
  };
}

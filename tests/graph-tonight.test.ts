/**
 * Quick-nav Tonight presenter (Phase 2 spec §3.11, REQ-tonight-*): the same
 * suggestion Today names (`pickSuggestion`), where its chain would finish,
 * the training-day / rest-day headline, and "This week's theme" (the weekly
 * theme's `buildFocusAreas` positions — never Phase 3's "What's fading").
 */
import { describe, expect, it } from 'vitest';
import { QUICK_NAV_EMPTY } from '../src/app/screens/graph/learn/lists';
import { TONIGHT_COPY, drillRoute, tonightModel } from '../src/app/screens/graph/learn/tonight';
import {
  buildFocusAreas,
  isTrainingDay,
  pickSuggestion,
  type FocusAreaModel,
  type RehearseSuggestion,
} from '../src/app/screens/today/todayLogic';
import { weekKeyOf } from '../src/shared/day';
import { whenLine } from '../src/shared/trigger';
import { SEED, T0, seedTechnique, seedView } from './helpers/graphHarness';

const view = seedView();
const inputs = {
  positions: SEED.positions,
  techniques: SEED.techniques,
  srsStates: SEED.srs_state,
  reviews: [],
  rehearsals: [],
};
const suggestion = pickSuggestion(inputs, T0);
/** This week's theme in the seed's week: Half Guard Bottom and a thematic page. */
const THEMED = {
  ...inputs,
  weeklyThemes: [
    {
      week_start: weekKeyOf(new Date(T0)),
      position_ids: JSON.stringify(['escapes', 'half_guard_bottom']),
      updated_at: T0,
    },
  ],
};
const areas = buildFocusAreas(THEMED, T0);

describe('tonightModel', () => {
  it('the drill is Today’s suggestion, with its position and the chain that drills it', () => {
    expect(suggestion).not.toBeNull();
    const m = tonightModel(suggestion, areas, true, view);
    const t = (suggestion as RehearseSuggestion).technique;
    expect(m.drill).toMatchObject({
      techniqueId: t.id,
      name: t.name,
      positionId: t.position_id,
      positionName: (suggestion as RehearseSuggestion).positionName,
      aGame: (suggestion as RehearseSuggestion).aGame,
      due: (suggestion as RehearseSuggestion).due,
      onMap: true,
      finishId: drillRoute(view, t.id)?.targetId,
      steps: drillRoute(view, t.id)?.steps,
    });
    // The drilled technique is the chain's first step (its log names it).
    expect(m.drill?.steps?.[0]?.tech).toBe(t.id);
    // The trigger said once, mid-sentence ("When threaten americana, …").
    expect(t.trigger).not.toBeNull();
    expect(m.drill?.when).toBe(whenLine(t.trigger ?? ''));
    expect(m.drill?.when).toMatch(/^When [a-z]/);
  });

  it('training day vs rest day headline (Mon / Wed / Thu / Sat)', () => {
    expect(tonightModel(suggestion, areas, true, view).headline).toBe('Training day: drill plan');
    expect(tonightModel(suggestion, areas, false, view).headline).toBe('Rest day: light review');
    expect(isTrainingDay(new Date(2026, 8, 21))).toBe(true); // a Monday
    expect(isTrainingDay(new Date(2026, 8, 22))).toBe(false); // a Tuesday
  });

  it('no suggestion: no drill card, the empty line instead', () => {
    const m = tonightModel(null, areas, true, view);
    expect(m.drill).toBeNull();
    expect(m.emptyLine).toBe(QUICK_NAV_EMPTY.tonight);
  });

  it('a suggestion that leads nowhere (or not on the map) has no chain', () => {
    const sink: RehearseSuggestion = {
      technique: seedTechnique('rear_naked_choke'),
      positionName: 'Back Control',
      ease: 2.5,
      due: true,
      aGame: true,
    };
    expect(tonightModel(sink, areas, true, view).drill).toMatchObject({
      positionId: 'back_control',
      finishId: null,
      steps: null,
      onMap: true,
    });
    const offMap: RehearseSuggestion = {
      ...sink,
      technique: { ...seedTechnique('rear_naked_choke'), id: 'not_on_graph', in_gameplan: 0 },
    };
    expect(tonightModel(offMap, areas, true, view).drill).toMatchObject({
      onMap: false,
      finishId: null,
      steps: null,
    });
  });

  it('"This week\'s theme": the theme positions, a thematic page among them, empty ones muted', () => {
    const m = tonightModel(suggestion, areas, true, view);
    expect(m.areasTitle).toBe("This week's theme");
    expect(TONIGHT_COPY.areasTitle).toBe("This week's theme");
    expect(m.areas.map((a) => a.positionId)).toEqual(['escapes', 'half_guard_bottom']);
    const hgb = m.areas.find((a) => a.positionId === 'half_guard_bottom');
    expect(hgb).toMatchObject({ name: 'Half Guard Bottom', empty: false });
    expect(hgb?.line).toBe(`${hgb?.dueCount} due · ${hgb?.totalCount} total`);
    // The thematic page is listed too (the row is static: the map does not draw it).
    expect(view.nodes.get('escapes')).toBeUndefined();
    expect(m.areas.find((a) => a.positionId === 'escapes')?.totalCount).toBeGreaterThan(0);
    const none: FocusAreaModel = {
      name: 'Nothing Here',
      positionId: 'nothing_here',
      dueCount: 0,
      totalCount: 0,
    };
    expect(tonightModel(null, [none], false, view).areas[0]).toMatchObject({
      empty: true,
      line: 'no techniques yet',
    });
  });

  it('no theme ever chosen: no rows, the line that sends to Today instead', () => {
    const m = tonightModel(suggestion, buildFocusAreas(inputs, T0), true, view);
    expect(m.areas).toEqual([]);
    expect(m.areasEmptyLine).toBe(TONIGHT_COPY.noTheme);
    expect(TONIGHT_COPY.noTheme).toBe('No theme yet: pick one on Today');
  });
});

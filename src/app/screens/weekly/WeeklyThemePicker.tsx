/**
 * The weekly theme picker (SPEC §7 "Weekly theme"; owner decision
 * 2026-10-08) — a modal sheet opened from Today and from Review's empty
 * states and summary, never from the card flow (GradeRow's digit keys are
 * document-level: a key pressed on a row here would grade the card behind).
 *
 * Multi-select rows (`role="checkbox"` buttons, like the kit's `role="switch"`
 * Toggle), grouped Positions / Thematic pages, each with its score
 * (`candidateDetail`). It opens on the theme in force — a carried theme too,
 * so "Set theme" on an unchanged selection is the same as Today's Keep — and
 * the sticky footer saves through `repo.setWeeklyTheme` (this week's row).
 *
 * It owns its own live query (Today keeps exactly one; Review's emission
 * stays tagged), so nothing it reads can stall the screen behind it.
 */
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/dexie';
import { setWeeklyTheme } from '../../db/repo';
import { haptic } from '../../pwa/haptics';
import { Check, Icon } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Sheet } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { useWallClock } from '../../ui/useWallClock';
import { MAX_THEME_POSITIONS } from '../../../shared/weeklyTheme';
import {
  WEEKLY_THEME_COPY,
  candidateDetail,
  candidateGroups,
  draftFor,
  initialSelection,
  selectionCardCount,
  themeCandidates,
  toggleThemePosition,
  type CandidateGroup,
  type PickerDraft,
  type PickerInputs,
} from './weeklyThemeLogic';
import './weekly.css';

/**
 * The default focus target when a pick removed the button that opened the
 * picker: the routed page's first action — scoped to `.k-page`, so a button
 * of the hidden graph Activity never wins. Today and Review pass their own.
 */
function pageAction(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.k-page .k-btn');
}

async function loadPickerInputs(): Promise<PickerInputs> {
  const db = getDb();
  const [positions, techniques, srsStates, weeklyThemes] = await Promise.all([
    db.positions.toArray(),
    db.techniques.toArray(),
    db.srs_state.toArray(),
    db.weekly_themes.toArray(),
  ]);
  return { positions, techniques, srsStates, weeklyThemes };
}

export interface WeeklyThemePickerBodyProps {
  groups: readonly CandidateGroup[];
  selected: readonly string[];
  onToggle: (positionId: string) => void;
  /** The deduped card count of the selection (the footer's number). */
  cardCount: number;
  onSave: () => void;
  saving: boolean;
  error: string | null;
}

/** The sheet's content, hook-free (markup tests render it directly). */
export function WeeklyThemePickerBody({
  groups,
  selected,
  onToggle,
  cardCount,
  onSave,
  saving,
  error,
}: WeeklyThemePickerBodyProps) {
  if (groups.length === 0) return <p className="wt-empty">{WEEKLY_THEME_COPY.empty}</p>;
  const on = new Set(selected);
  const atMax = selected.length >= MAX_THEME_POSITIONS;
  return (
    <div className="wt-picker">
      <p className="wt-intro">{WEEKLY_THEME_COPY.intro}</p>
      {groups.map((group) => (
        <section key={group.key} className="wt-group" aria-labelledby={`wt-group-${group.key}`}>
          <SectionLabel as="h2" id={`wt-group-${group.key}`}>
            {group.title}
          </SectionLabel>
          <div className="k-card k-card--flush k-list--wrap wt-list">
            {group.items.map((candidate) => {
              const checked = on.has(candidate.positionId);
              return (
                <button
                  key={candidate.positionId}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={!checked && atMax}
                  className={`k-row k-row--tappable wt-row${checked ? ' is-checked' : ''}`}
                  onClick={() => {
                    haptic('tick');
                    onToggle(candidate.positionId);
                  }}
                >
                  <span className="wt-check" aria-hidden="true">
                    {checked && <Icon icon={Check} size={16} />}
                  </span>
                  <span className="k-row__body">
                    <span className="k-row__primary">{candidate.name}</span>
                    <span className="k-row__secondary">{candidateDetail(candidate)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <div className="wt-footer">
        {atMax && <p className="wt-hint">{WEEKLY_THEME_COPY.max}</p>}
        {selected.length === 0 && <p className="wt-hint">{WEEKLY_THEME_COPY.pickOne}</p>}
        {error !== null && (
          <p className="wt-error" role="alert">
            {error}
          </p>
        )}
        <Button full onClick={onSave} loading={saving} disabled={selected.length === 0}>
          {selected.length === 0 ? WEEKLY_THEME_COPY.setShort : WEEKLY_THEME_COPY.set(cardCount)}
        </Button>
      </div>
    </div>
  );
}

export interface WeeklyThemePickerProps {
  open: boolean;
  onClose: () => void;
  /** Where focus lands when a pick removed the opener (default: the page's first action). */
  returnFocus?: () => HTMLElement | null;
}

export function WeeklyThemePicker({
  open,
  onClose,
  returnFocus = pageAction,
}: WeeklyThemePickerProps) {
  const inputs = useLiveQuery(loadPickerInputs, []);
  const now = useWallClock();
  // The draft — the selection (null = not touched: the theme in force) and
  // the last save error — starts over at every opening (`draftFor`).
  const [stored, setDraft] = useState<PickerDraft>({
    open,
    ids: null,
    error: null,
    opening: open ? 1 : 0,
  });
  const draft = draftFor(stored, open);
  if (draft !== stored) setDraft(draft);
  const [saving, setSaving] = useState(false);
  // The opening on screen, read by a save that resolves after a Close and
  // a reopening: it answers only the opening that started it (round-2 F6).
  const openingRef = useRef(draft.opening);
  useEffect(() => {
    openingRef.current = draft.opening;
  }, [draft.opening]);

  const candidates = inputs === undefined ? [] : themeCandidates(inputs, now);
  const selected =
    draft.ids ?? (inputs === undefined ? [] : initialSelection(inputs, candidates, now));

  const save = async (): Promise<void> => {
    if (selected.length === 0 || saving) return;
    const opening = draft.opening;
    setSaving(true);
    setDraft({ ...draft, error: null });
    try {
      // Untouched (`draft.ids === null`): a Keep of the theme in force, never
      // a pick that could beat the other device's (repo `setWeeklyTheme`).
      await setWeeklyTheme(selected, new Date(), { keep: draft.ids === null });
      if (openingRef.current !== opening) return;
      haptic('success');
      onClose();
    } catch {
      if (openingRef.current !== opening) return;
      setDraft((prev) => ({ ...prev, error: WEEKLY_THEME_COPY.saveFailed }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => onClose()}
      title={WEEKLY_THEME_COPY.title}
      initialSnap="full"
      draggable={false}
      historyKey="weekly-theme"
      returnFocus={returnFocus}
    >
      {inputs === undefined ? (
        <Spinner />
      ) : (
        <WeeklyThemePickerBody
          groups={candidateGroups(candidates)}
          selected={selected}
          onToggle={(id) => setDraft({ ...draft, ids: toggleThemePosition(selected, id) })}
          cardCount={selectionCardCount(inputs, selected)}
          onSave={() => void save()}
          saving={saving}
          error={draft.error}
        />
      )}
    </Sheet>
  );
}

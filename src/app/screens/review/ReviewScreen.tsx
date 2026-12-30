/**
 * [F5] Review (SPEC §7; Phase 3 spec §3.1): due session ordered by
 * overdue-ness, ?position= filter, ?all=1 review-ahead (soonest next_review
 * first), the Phase 3 queue options (?mix interleaving, ?cap, repeated ?ids),
 * the situation-first card flow (ReviewCard), 0-5 grading via
 * repo.recordReview (shared canAdvanceSrs semantics), the zero-due
 * EmptyState and the session summary (what strengthened / faded, the drill
 * for tonight, weeks on track).
 *
 * The session queue is FROZEN when it starts: grading updates srs_state,
 * which would otherwise reorder/drain the live query mid-session. Its
 * identity is `sessionKeyFor` over the whole URL state (position, all, the
 * effective mix, cap, ids) — a change to any part re-plans, the same state
 * never does, and nothing else gates the freeze (D20).
 *
 * A frozen card is still checked LIVE while it is on show (`isReviewCardId`,
 * a tagged live read): one that stopped being a review card mid-session (made
 * a reference page or deleted, on another device or in another tab, §3) is
 * skipped with a toast, never asked. `recordReview` refuses one that changes
 * between that read and the grade (`NotAReviewCardError`): the refusal is
 * recorded and the card is skipped the same way, through the one decision
 * (`skipPlan`), which waits for the live card list to drop it — a reference
 * page is never graded (§3), and never re-frozen from a stale list.
 *
 * Interleaving (D10, OQ-11): the effective mix (`effectiveMix`) is the Mix
 * pick of a re-plan in place when the URL's query holds one, else `?mix`
 * when present, else the stored `reviewMix` preference — RE-READ WHENEVER THE
 * URL'S QUERY CHANGES, never on its own, and never written to the URL on
 * mount (`useMixChoice`). Not a live read: the summary's "Mix positions" switch
 * toggles the preference without touching the URL, so the finished session
 * is not re-keyed (and so discarded) under the learner's feet; the chip's
 * choice travels to the next session through "Keep going", which writes
 * `?mix` explicitly, and through ANY other URL-driven re-plan (the Review
 * tab, a filter change): the screen stays mounted across those, and a
 * per-mount read would plan them with the stale preference while the chip
 * flipped back. A re-plan IN PLACE (a stale summary on the plain URL, the
 * summary's "Review today's queue") writes no URL, so it carries the chip's
 * choice itself: a pick that wins over `?mix` too, and that the first change
 * of the URL's query drops for good. The zero-due chip has no session to
 * lose: it toggles the preference AND writes `?mix`, replacing any pick.
 *
 * Weekly theme (owner decision 2026-10-08, SPEC §7 "Weekly theme"): the queue
 * holds this week's theme cards only — due OR not yet asked this week — and
 * every other way in (`?all=1`, `?ids`, `?position`) stays inside the theme.
 * The theme's raw inputs ride in the SAME tagged emission as the cards, and
 * the rule is computed at render time for the week in force
 * (`reviewThemeFor`), so the session key and the queue always come from one
 * read. The key holds the theme's position ids, not its week: Keep and the
 * Monday rollover never discard a running session; a real change does. The
 * picker opens from the empty states and the summary only, never from the
 * card flow: GradeRow's digit keys are document-level, so a key pressed in
 * the sheet would grade the card behind it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/dexie';
import {
  isReviewCardId,
  loadReviewCards,
  NotAReviewCardError,
  recordReview,
  type CardEntry,
} from '../../db/repo';
import { useRehearseSuggestion, useWeekProgress } from '../today/todayHooks';
import { weekLine } from '../today/todayLogic';
import { haptic } from '../../pwa/haptics';
import { useOnline } from '../../ui/hooks/useOnline';
import { CircleCheck, ClipboardCheck } from '../../ui/icons';
import { springs } from '../../ui/motion';
import { Badge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { Chip } from '../../ui/kit/Chip';
import { CountUp } from '../../ui/kit/CountUp';
import { Dock } from '../../ui/kit/Dock';
import { EmptyState } from '../../ui/kit/EmptyState';
import { Screen } from '../../ui/kit/Screen';
import { ListRow } from '../../ui/kit/ListRow';
import { SessionBar } from '../../ui/kit/SessionBar';
import { Spinner } from '../../ui/kit/Spinner';
import { StatRing } from '../../ui/kit/StatRing';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { TextLink } from '../../ui/kit/TextLink';
import { TitledCard } from '../../ui/kit/TitledCard';
import { toast } from '../../ui/kit/Toast';
import { useClockWake, useWallClock } from '../../ui/useWallClock';
import { localDayKey, localMidnightOf, nextLocalWeekStart, weekKeyOf } from '../../../shared/day';
import { isOnMap } from '../../../shared/graph';
import { countNoun } from '../../../shared/plural';
import { isQuality } from '../../../shared/srs';
import { reviewMix, useAiEnabled } from '../settings/settingsStore';
import { LOGGED_ONLY } from '../technique/techniqueLogic';
import { DrillCard } from '../today/DrillCard';
import { queueLogSince } from '../today/dueCount';
import { LazyWeeklyThemePicker } from '../weekly/LazyWeeklyThemePicker';
import { ReviewCard, type GradePayload } from './ReviewCard';
import {
  agreement,
  appendResult,
  buildQueue,
  effectiveMix,
  finishedDay,
  formatNextDue,
  idsEmptyModel,
  isThemeCard,
  nextThemeReviewIso,
  parseCap,
  planSession,
  replansStaleSummary,
  reviewThemeFor,
  SESSION_COPY,
  sessionCount,
  sessionInsights,
  sessionKeyFor,
  sessionLabel,
  sessionNote,
  sessionParams,
  sessionView,
  situationGaps,
  skipPlan,
  summarizeSession,
  summaryQueueModel,
  SUMMARY_COPY,
  themeLabel,
  type CardsEmission,
  type InsightRow,
  type QueueOptions,
  type ReviewThemeInputs,
  type SessionInsights,
  type SessionResult,
  type SessionResults,
  type SituationGaps,
  withMixParam,
} from './reviewLogic';
import { forgetOpenCard } from './reviewDraft';
import './review.css';

// ─── The map's rule, read live for one technique ─────────────────────────────

/** Whether the graph shows `techniqueId` as a node right now (`isOnMap`, shared/graph.ts). */
async function isOnMapId(techniqueId: string): Promise<boolean> {
  const db = getDb();
  const technique = await db.techniques.get(techniqueId);
  if (technique === undefined) return false;
  const position = await db.positions.get(technique.position_id);
  return position !== undefined && isOnMap(technique, position);
}

// ─── The weekly theme's inputs ───────────────────────────────────────────────

/** The cards' emission plus the weekly theme's raw inputs: ONE tagged read. */
type ReviewEmission = CardsEmission<CardEntry> & { theme: ReviewThemeInputs };

/** No theme chosen yet: the session key's theme part (stable identity). */
const NO_THEME_IDS: readonly string[] = [];

/**
 * The weekly theme's raw inputs: every weekly_themes row, the positions (live
 * ids and names) and the review_log rows since the local Monday of the
 * QUERY's time — a superset for any later `now` (the asked cut is made at
 * render time, `reviewThemeFor`).
 */
async function loadThemeInputs(): Promise<ReviewThemeInputs> {
  const db = getDb();
  const since = queueLogSince(new Date().toISOString());
  const [rows, positions, reviews] = await Promise.all([
    db.weekly_themes.toArray(),
    db.positions.toArray(),
    db.review_log.where('reviewed_at').aboveOrEqual(since).toArray(),
  ]);
  return { rows, positions, reviews };
}

/**
 * Where focus lands after a pick removed the button that opened the picker —
 * a pick from an empty state or the summary starts a session, or changes the
 * empty state: the card's action (Reveal) or the empty state's first action.
 * Scoped to the routed page (never the hidden graph); the position filter
 * chip, which would clear the filter, is never picked.
 */
function reviewFocusTarget(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.k-page .k-dock .k-btn, .k-page .k-empty .k-btn');
}

// ─── The Mix choice ──────────────────────────────────────────────────────────

/** What the session plan reads for Mix (`effectiveMix`), for one URL query. */
export interface MixChoice {
  /** The stored `reviewMix` preference, as read for this query. */
  preference: boolean;
  /** This query's in-place re-plan pick, or null. */
  pick: boolean | null;
  /** Sets this query's pick (null clears it). */
  setPick: (pick: boolean | null) => void;
}

/**
 * The Mix choice the session plan reads, kept per URL query (`search`): the
 * stored `reviewMix` preference — read once at mount, then again each time
 * the query changes, and ONLY then (see the header comment) — and the pick
 * of a re-plan IN PLACE, which wins until the query next changes. Both live
 * in ONE state keyed by the query: the render that sees a new query re-reads
 * the preference and drops the pick, so the re-plan it feeds never uses the
 * old values, and a pick never comes back on a later return to its query —
 * the Review tab, Back (review round 5).
 */
export function useMixChoice(search: string): MixChoice {
  const [state, setState] = useState(() => ({
    search,
    preference: reviewMix.get(),
    pick: null as boolean | null,
  }));
  const setPick = useCallback(
    (pick: boolean | null): void => {
      setState((prev) => (prev.search === search ? { ...prev, pick } : prev));
    },
    [search],
  );
  if (state.search === search) return { preference: state.preference, pick: state.pick, setPick };
  const preference = reviewMix.get();
  setState({ search, preference, pick: null });
  return { preference, pick: null, setPick };
}

// ─── Session state ───────────────────────────────────────────────────────────

interface Session {
  /** The URL state it was frozen for (`sessionKeyFor`). */
  key: string;
  /**
   * This freeze, unique per mount: the same URL state frozen again (A → B →
   * A) is another session, so a grade still in flight from the first A never
   * lands in the second one's results. A skip keeps it (same session).
   */
  freezeId: string;
  /**
   * When its last skip landed (`skipPlan`): a skip that ends the session
   * ends it then, and that is the day it finished (`finishedDay`).
   */
  skippedAt?: string;
  cards: CardEntry[];
}

const NO_RESULTS: SessionResults = { key: null, list: [] };

export default function ReviewScreen() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // useSearchParams already returns decoded values (§7 URL safety).
  const positionId = searchParams.get('position') ?? undefined;
  const all = searchParams.get('all') === '1';
  const mixParam = searchParams.get('mix');
  const cap = parseCap(searchParams.get('cap'));
  // `searchParams` is memoised per location.search, so `ids` is too.
  const ids = useMemo(() => searchParams.getAll('ids'), [searchParams]);
  // The stored preference and an in-place re-plan's pick, per URL query (the header).
  const { search } = useLocation();
  const mixChoice = useMixChoice(search);
  const setMixPick = mixChoice.setPick;
  const mix = effectiveMix(mixParam, mixChoice.preference, mixChoice.pick);
  const positionKey = positionId ?? '';
  const reviewAhead = all || ids.length > 0;

  // Always load ALL review cards (position-filtered); buildQueue applies §7
  // due-vs-review-ahead semantics. Zero-due UI needs the full set anyway.
  // `loadReviewCards` never returns a reference page (§3), so the queue,
  // `?ids` and every count here are review cards only.
  // Each emission is TAGGED with the position it was loaded for:
  // dexie-react-hooks keeps returning the previous filter's result while the
  // new query runs, and a stale set must never freeze into a session. The
  // weekly theme's raw inputs ride in the same emission (see the header).
  const emission = useLiveQuery(async (): Promise<ReviewEmission> => {
    const loaded = await loadReviewCards(positionId);
    const theme = await loadThemeInputs();
    return { positionKey: positionId ?? '', cards: loaded, theme };
  }, [positionId]);
  const cards =
    emission !== undefined && emission.positionKey === positionKey ? emission.cards : undefined;

  // The weekly theme for the week in force, from the emission it plans with.
  // The shared wall clock re-renders the screen at local midnight, on a
  // refocus and after a sleep, so the Monday rollover (a new week's whole
  // theme) shows up here when it reaches Today's ring and the tab badge
  // (review #4).
  // ONE instant for every render branch and for the freeze plan below (the
  // plan re-runs when it moves), so a card that comes due while the "theme
  // done" state is on show freezes into a session — never a stuck spinner.
  // The screen freezes its plan as it mounts: from the wall clock itself.
  const now = useWallClock({ freshOnMount: true });
  const nowIso = now.toISOString();
  const todayKey = localDayKey(now);
  const weekStart = weekKeyOf(now);
  const themeInputs = emission?.theme;
  const reviewTheme = useMemo(
    () => reviewThemeFor(themeInputs, weekStart),
    [themeInputs, weekStart],
  );
  const queueTheme = reviewTheme.theme;
  const themeIds = reviewTheme.active?.positionIds ?? NO_THEME_IDS;
  const sessionKey = sessionKeyFor({ positionKey, all, mix, cap, ids, theme: themeIds });
  const options = useMemo<QueueOptions>(
    () => ({
      interleave: mix,
      confusables: mix,
      cap: cap ?? undefined,
      // An empty `ids` list is "no ids" — `ids: []` would empty the queue.
      ids: ids.length > 0 ? ids : undefined,
      // Always set: an empty theme queues nothing (never the whole deck).
      theme: queueTheme,
    }),
    [mix, cap, ids, queueTheme],
  );
  const online = useOnline();
  const aiEnabled = useAiEnabled();
  // Filter-chip label source when the filter matches zero cards (empty
  // position, or tombstoned on another device) — never show the raw id.
  const filterPosition = useLiveQuery(async () => {
    if (positionId === undefined) return null;
    return (await getDb().positions.get(positionId)) ?? null;
  }, [positionId]);

  const [session, setSession] = useState<Session | null>(null);
  // Tagged with the session they belong to: a grade that resolves after a
  // re-plan never lands in the new session (`appendResult`).
  const [resultsState, setResultsState] = useState<SessionResults>(NO_RESULTS);
  const freezes = useRef(0);
  const [grading, setGrading] = useState(false);
  // The card on show whose grade recordReview refused, keyed by its session.
  const [refused, setRefused] = useState<{ key: string; id: string } | null>(null);
  // The summary chip's pick for the NEXT session (null = the effective mix).
  const [nextMix, setNextMix] = useState<boolean | null>(null);
  // The weekly theme picker (empty states and summary only, see the header).
  const [pickerOpen, setPickerOpen] = useState(false);

  // A frozen session is only valid for the URL state it was built for — an
  // in-place URL change discards it on the spot (render falls back to the
  // spinner until a matching emission arrives).
  const activeSession = session !== null && session.key === sessionKey ? session : null;
  const results =
    activeSession !== null && resultsState.key === activeSession.freezeId
      ? resultsState.list
      : NO_RESULTS.list;

  // Freeze the queue once matching data is known. planSession (pure, tested)
  // enforces the §7 guards: never freeze from a stale-filter emission, never
  // freeze an EMPTY queue — the live zero/empty states stay in charge and
  // un-stick when data arrives (mid-bootstrap). The last session's grades
  // are laid over a read that lags them (`sessionView`, the view every state
  // below reads too), so a card just graded never joins a due queue again —
  // and the plan never waits for the read. No other hook gates it (D20).
  const graded = resultsState.list;
  const askedSinceIso = reviewTheme.askedSinceIso;
  useEffect(() => {
    const plan = planSession({
      emission,
      positionKey,
      sessionKey,
      activeSessionKey: activeSession?.key ?? null,
      nowIso,
      all,
      options,
      graded,
      askedSinceIso,
    });
    if (plan === null) return;
    freezes.current += 1;
    const freezeId = `${plan.key}#${freezes.current}`;
    setSession({ key: plan.key, freezeId, cards: plan.cards });
    setResultsState({ key: freezeId, list: [] });
    setNextMix(null);
  }, [
    emission,
    positionKey,
    sessionKey,
    activeSession,
    all,
    options,
    nowIso,
    graded,
    askedSinceIso,
  ]);

  const total = activeSession?.cards.length ?? 0;
  const done = activeSession !== null && total > 0 && results.length >= total;
  // The day a finished session belongs to: the day it ended — its last
  // grade's own instant, or a later skip's — never the render clock's
  // (`finishedDay`). A summary from an earlier day is stale
  // (`finishedSessionIsStale`): on the plain URL it gives way to today's
  // queue (`replansStaleSummary`), elsewhere it stays and offers it.
  const finishedOn = done ? finishedDay(results, activeSession.skippedAt) : undefined;

  // When the weekly queue holds every theme card again: next local Monday.
  const nextWeekIso = useMemo(
    () => nextLocalWeekStart(localMidnightOf(weekStart)).toISOString(),
    [weekStart],
  );
  // Today's queue as the summary sees it — the session's own grades over a
  // live read that may lag them (`summaryQueueModel`). Memoized: the summary
  // re-renders on every chip tap, sheet and network change.
  const queueNow = useMemo(
    () =>
      done && cards !== undefined
        ? summaryQueueModel({
            cards,
            results,
            nowIso,
            cap,
            theme: queueTheme,
            askedSinceIso: reviewTheme.askedSinceIso,
            nextWeekIso,
          })
        : null,
    [done, cards, results, nowIso, cap, queueTheme, reviewTheme.askedSinceIso, nextWeekIso],
  );
  // ONE view of the queue for every state shown without a session — the
  // plan reads the same one (`sessionView`): the live cards with the last
  // session's grades laid over them where the read lags (a query not re-run
  // yet). A gate on the raw cards would show a spinner for a queue the plan
  // sees empty.
  const view = useMemo(
    () => (cards === undefined ? undefined : sessionView(cards, queueTheme, graded, askedSinceIso)),
    [cards, queueTheme, graded, askedSinceIso],
  );
  // When the weekly queue next changes — a theme card comes due, or next
  // Monday — the clock wakes the screen (`useClockWake`): a card that comes
  // due while the summary or "Theme done for today" is on show shows up then.
  const nextReviewIso = useMemo(
    () =>
      queueNow !== null
        ? queueNow.nextReviewIso
        : view === undefined
          ? null
          : nextThemeReviewIso(view.cards, nowIso, view.theme, nextWeekIso),
    [queueNow, view, nowIso, nextWeekIso],
  );
  useClockWake(nextReviewIso);

  // The one completion moment (§7, R-10): 20 ms, once.
  useEffect(() => {
    if (done) haptic('complete');
  }, [done]);

  const currentCard = activeSession !== null ? activeSession.cards[results.length] : undefined;
  const currentId = currentCard?.technique.id;

  // Is the card on show still a review card, and does the map show it? Tagged
  // with the id it was read for (the hook returns the previous card's answer
  // while re-querying). The map answer drives the back's graph link: the
  // frozen card may have moved, or its position turned thematic, mid-session.
  const currentRead = useLiveQuery(
    async () =>
      currentId === undefined
        ? undefined
        : {
            id: currentId,
            isCard: await isReviewCardId(currentId),
            onMap: await isOnMapId(currentId),
          },
    [currentId],
  );
  // Until its read lands, the card links its own page (always valid).
  const currentOnMap =
    currentRead !== undefined && currentRead.id === currentId && currentRead.onMap;

  // The card `recordReview` refused in this session (NotAReviewCardError): one
  // sign for `skipPlan`, like the live read, never a skip on its own.
  const refusedId =
    refused !== null && activeSession !== null && refused.key === activeSession.freezeId
      ? refused.id
      : null;
  const listed = cards?.some((entry) => entry.technique.id === currentId) ?? false;
  const skip = useMemo(
    () =>
      activeSession === null
        ? null
        : skipPlan({
            cards: activeSession.cards,
            index: results.length,
            read: currentRead,
            refusedId,
            listed,
            grading,
          }),
    [activeSession, results.length, currentRead, refusedId, listed, grading],
  );
  // Apply a skip and say so (§7: only when a card left). No re-plan can race
  // it: a skip needs an active session, and `planSession` never re-plans the
  // URL state an active session was frozen for.
  useEffect(() => {
    if (skip === null || activeSession === null) return;
    // The skip's own instant, like a grade's: never the render clock's.
    const skippedAt = new Date().toISOString();
    setSession(
      skip.cards === null ? null : { ...activeSession, cards: [...skip.cards], skippedAt },
    );
    setRefused(null);
    toast(SESSION_COPY.skipped);
  }, [skip, activeSession]);

  const handleGrade = async (payload: GradePayload): Promise<void> => {
    // §5: only integer grades 0–5 ever reach recordReview.
    if (currentCard === undefined || grading || !isQuality(payload.quality)) return;
    // Everything the summary needs comes from the FROZEN card: its
    // before-state is the honest one (the live query moves on after a write).
    const card = currentCard;
    const key = activeSession?.freezeId;
    if (key === undefined) return;
    setGrading(true);
    try {
      const outcome = await recordReview(card.technique.id, payload.quality, {
        recalledText: payload.recalledText,
        aiSuggestedQuality: payload.aiSuggestedQuality,
      });
      forgetOpenCard();
      if (!outcome.advanced) {
        toast(LOGGED_ONLY);
      }
      const result: SessionResult = {
        techniqueId: card.technique.id,
        techniqueName: card.technique.name,
        quality: payload.quality,
        advanced: outcome.advanced,
        nextReview: outcome.nextReview,
        reviewedAt: outcome.reviewedAt,
        aiSuggestedQuality: payload.aiSuggestedQuality,
        before: { status: card.status, intervalDays: card.srs?.interval_days ?? 0 },
        trigger: card.technique.trigger,
        type: card.technique.type,
        priority: card.technique.priority,
        cue: card.technique.cue,
        positionName: card.position.name,
        positionId: card.position.id,
        repetitions: outcome.repetitions,
      };
      setResultsState((prev) => appendResult(prev, key, result));
    } catch (error) {
      // Refused, nothing written: it stopped being a review card since it showed.
      // Recorded, not skipped here: `skipPlan` skips it once the live list agrees.
      if (error instanceof NotAReviewCardError) {
        setRefused({ key, id: card.technique.id });
      } else {
        toast('Could not save the review. Try again', { kind: 'error' });
      }
    } finally {
      setGrading(false);
    }
  };

  // The empty states' ways on (`sessionParams`): review ahead over the whole
  // (position-filtered) theme, or its plain due session — `ids` dropped
  // either way, and no Mix pick written (their chip writes its own).
  const startReviewAhead = (): void => {
    setSearchParams((prev) => sessionParams(prev, { all: true }));
  };
  const startDueSession = (): void => {
    setSearchParams((prev) => sessionParams(prev, { all: false }));
  };

  const clearPositionFilter = (): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('position');
      return next;
    });
  };

  // Zero-due chip: no session exists, so the preference AND the URL change,
  // and its choice replaces a re-plan's pick (the URL may already say it).
  const toggleMixHere = (): void => {
    const value = !mix;
    setMixPick(null);
    reviewMix.set(value);
    setSearchParams((prev) => withMixParam(prev, value), { replace: true });
  };

  // Summary chip: the preference only; "Keep going" carries it (OQ-11).
  const summaryMix = nextMix ?? mix;

  // Today's queue again, IN PLACE: the session goes and the freeze effect
  // plans the same URL anew, with the summary's Mix pick. No URL is written —
  // the picker's history entry may be current.
  const replanInPlace = (mixValue: boolean): void => {
    setMixPick(mixValue);
    setSession(null);
  };

  // A summary finished on an earlier day gives way to today's queue — a new
  // week's whole theme included — when the URL is the plain one, whose
  // re-plan IS today's queue. A review-ahead or `ids` summary stays (its own
  // URL would re-ask the same pool) and offers today's queue instead. A
  // running session is never dropped.
  const staleHere = replansStaleSummary({ reviewAhead, finishedOn, todayKey });
  useEffect(() => {
    if (!staleHere) return;
    setMixPick(summaryMix);
    setSession(null);
  }, [staleHere, summaryMix, setMixPick]);

  // The summary's way to today's queue: in place on the plain URL, else the
  // plain URL with the summary's Mix pick written, as "Keep going" does — a
  // tap, so no sheet is open over it.
  const reviewToday = (): void => {
    if (reviewAhead)
      setSearchParams((prev) => sessionParams(prev, { all: false, mix: summaryMix }));
    else replanInPlace(summaryMix);
  };
  const toggleSummaryMix = (): void => {
    const value = !summaryMix;
    setNextMix(value);
    reviewMix.set(value);
  };

  // The weekly theme picker sits at ONE position in every state below — the
  // second child of each state's fragment, after its <Screen> — so a state
  // change (a pick that starts a session, a pulled card) never re-creates it:
  // its selection, its exit and its lazy chunk survive (review #1).
  const page = (screen: ReactNode): ReactNode => (
    <>
      {screen}
      <LazyWeeklyThemePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        returnFocus={reviewFocusTarget}
      />
    </>
  );
  const openPicker = (): void => setPickerOpen(true);

  // ── Loading (no matching emission yet — incl. an in-place filter change) ──
  if (cards === undefined || view === undefined) {
    return page(
      <Screen title="Review">
        <Spinner />
      </Screen>,
    );
  }

  const positionName =
    positionId !== undefined ? (cards[0]?.position.name ?? filterPosition?.name) : undefined;
  const filterChip =
    positionId !== undefined ? (
      <div className="rv-filter">
        <Chip removes={SESSION_COPY.clearFilter(positionName)} onClick={clearPositionFilter}>
          {positionName ?? SESSION_COPY.anyFilter}
        </Chip>
      </div>
    ) : null;

  // The order of the session the buttons above it would start.
  const mixHere = (
    <div className="k-card rv-mix">
      <MixRow on={mix} onChange={toggleMixHere} />
    </div>
  );

  // ── Empty deck / empty queue (LIVE — nothing frozen, so a mid-bootstrap or
  // freshly-synced card un-sticks these states on its own) ──────────────────
  if (activeSession === null) {
    if (cards.length === 0) {
      // A filtered list speaks of its position: the deck itself may hold many cards.
      const filtered = positionId !== undefined;
      return page(
        <Screen title="Review">
          {filterChip}
          <EmptyState
            icon={ClipboardCheck}
            title={filtered ? SESSION_COPY.noPositionCardsTitle : SESSION_COPY.noCardsTitle}
            body={filtered ? SESSION_COPY.noPositionCardsBody : SESSION_COPY.noCardsBody}
            action={<Button onClick={() => navigate('/capture')}>Capture a note</Button>}
          />
        </Screen>,
      );
    }
    // No weekly theme was ever chosen: the only state that asks first (§7),
    // before any other empty state but the empty deck — `?ids=` too, whose
    // counts would all be 0 without a theme (review #5).
    if (reviewTheme.active === null) {
      return page(
        <Screen title="Review">
          {filterChip}
          <EmptyState
            icon={ClipboardCheck}
            title={SESSION_COPY.noThemeTitle}
            body={SESSION_COPY.noThemeBody}
            action={<Button onClick={openPicker}>{SESSION_COPY.pickTheme}</Button>}
          />
        </Screen>,
      );
    }
    const noIds = ids.length > 0;
    const idSet = new Set(ids);
    // `?ids=` that name no review card at all (unknown ids, reference pages):
    // "nothing due" or "not in the theme" would both be wrong. Its way on is
    // the plain theme session when theme cards are due (review ahead second);
    // both ways on keep `?cap`, so both counts are capped.
    if (noIds && !cards.some((card) => idSet.has(card.technique.id))) {
      const idsModel = idsEmptyModel(view.cards, nowIso, cap, positionId !== undefined, view.theme);
      return page(
        <Screen title="Review">
          {filterChip}
          <EmptyState
            icon={ClipboardCheck}
            title={SESSION_COPY.noIdsTitle}
            body={idsModel.body}
            action={
              <div className="rv-empty-actions">
                {idsModel.dueCount > 0 && (
                  <Button onClick={startDueSession}>
                    {SESSION_COPY.reviewDue(idsModel.dueCount)}
                  </Button>
                )}
                <Button
                  variant={idsModel.dueCount > 0 ? 'secondary' : 'primary'}
                  onClick={startReviewAhead}
                >
                  Review ahead ({countNoun(idsModel.aheadCount, 'card')})
                </Button>
                {mixHere}
              </div>
            }
          />
        </Screen>,
      );
    }
    const label = themeLabel(reviewTheme.names);
    // Nothing in view belongs to the theme: an empty theme, a filter on a
    // position outside it, or `?ids` of review cards outside it. Their cards
    // wait for a week whose theme holds them — no way around the theme.
    const themeCards = cards.filter((card) => isThemeCard(card, queueTheme));
    if (themeCards.length === 0 || (noIds && !themeCards.some((c) => idSet.has(c.technique.id)))) {
      const filtered = positionId !== undefined;
      const themeDue = noIds ? sessionCount(view.cards, nowIso, false, cap, view.theme) : 0;
      return page(
        <Screen title="Review" subtitle={label}>
          {filterChip}
          <EmptyState
            icon={ClipboardCheck}
            title={
              noIds
                ? SESSION_COPY.noIdsTitle
                : filtered
                  ? SESSION_COPY.notInThemeTitle
                  : SESSION_COPY.noThemeCardsTitle
            }
            body={
              noIds
                ? SESSION_COPY.noIdsInThemeBody
                : filtered
                  ? SESSION_COPY.notInThemeBody
                  : SESSION_COPY.noThemeCardsBody
            }
            action={
              <div className="rv-empty-actions">
                {themeDue > 0 && (
                  <Button onClick={startDueSession}>{SESSION_COPY.reviewDue(themeDue)}</Button>
                )}
                <Button variant={themeDue > 0 ? 'secondary' : 'primary'} onClick={openPicker}>
                  {SESSION_COPY.changeTheme}
                </Button>
              </div>
            }
          />
        </Screen>,
      );
    }
    if (buildQueue(view.cards, nowIso, all, { ...options, theme: view.theme }).length > 0) {
      // Non-empty queue: the effect above freezes the session momentarily.
      return page(
        <Screen title="Review">
          <Spinner />
        </Screen>,
      );
    }
    // The weekly queue is empty for today: review ahead stays inside the theme.
    const next = nextReviewIso;
    const aheadCount = sessionCount(view.cards, nowIso, true, cap, view.theme);
    return page(
      <Screen title="Review" subtitle={label}>
        {filterChip}
        <EmptyState
          icon={CircleCheck}
          title={SESSION_COPY.themeDoneTitle}
          body={
            next !== null ? SESSION_COPY.themeDoneBody(label, formatNextDue(next, nowIso)) : label
          }
          action={
            <div className="rv-empty-actions">
              <Button onClick={startReviewAhead}>
                Review ahead ({countNoun(aheadCount, 'card')})
              </Button>
              {mixHere}
              <Button variant="ghost" onClick={openPicker}>
                {SESSION_COPY.changeTheme}
              </Button>
            </div>
          }
        />
      </Screen>,
    );
  }

  // ── Session summary ────────────────────────────────────────────────────────
  // (`queueNow` is set exactly while the session is done: today's queue as it
  // stands, offered while it holds cards — and then "Next due" is today.)
  if (queueNow !== null) {
    return page(
      <Screen title="Review" subtitle={reviewAhead ? 'Review ahead' : undefined}>
        <SessionSummary
          results={results}
          nextDue={queueNow.nextDueIso !== null ? formatNextDue(queueNow.nextDueIso, nowIso) : null}
          todayCount={queueNow.todayCount}
          onReviewToday={reviewToday}
          showKeepGoing={!all}
          mix={summaryMix}
          onMix={toggleSummaryMix}
          onKeepGoing={() =>
            setSearchParams((prev) => sessionParams(prev, { all: true, mix: summaryMix }))
          }
          onChangeTheme={openPicker}
        />
      </Screen>,
    );
  }

  // ── Card flow ──────────────────────────────────────────────────────────────
  return page(
    <Screen variant="session" pageTitle="Review">
      <SessionBar
        title="Review"
        done={results.length}
        total={total}
        label={sessionLabel(themeLabel(reviewTheme.names), reviewAhead)}
        note={sessionNote(themeLabel(reviewTheme.names), reviewAhead)}
        closeLabel={SESSION_COPY.close}
        onClose={() => void navigate('/')}
      />
      {filterChip}
      <CardStage cardKey={currentCard?.technique.id ?? null}>
        {currentCard !== undefined && (
          <ReviewCard
            card={currentCard}
            aiAvailable={online && aiEnabled}
            nowIso={nowIso}
            onGrade={(payload) => void handleGrade(payload)}
            grading={grading}
            onMap={currentOnMap}
          />
        )}
      </CardStage>
    </Screen>,
  );
}

// ─── Card stage: the card-to-card slide ──────────────────────────────────────

/** A card's slide-in, from the right (every card after the stage's first). */
export const CARD_ENTER = { x: 72, opacity: 0, scale: 0.98 } as const;

/** The stage's memory: the card on show, and how many cards it showed before it. */
export interface StageCount {
  key: string | null;
  index: number;
}

/**
 * The count after a render showing `key`: unchanged for the same card, + 1
 * once a shown card is replaced (an empty stage — `null` — was no card).
 */
export function stageCountFor(prev: StageCount, key: string | null): StageCount {
  if (prev.key === key) return prev;
  return { key, index: prev.key === null ? prev.index : prev.index + 1 };
}

/**
 * The card-to-card stage: `springs.ui` slide, `mode="wait"`. The FIRST card
 * the stage shows appears in place; every later card slides in from the
 * right while the graded one leaves to the left.
 *
 * Deliberately NOT `<AnimatePresence initial={false}>` (follow-up A5): that
 * flag rides on the first child's presence context for the child's whole
 * life, so every motion component that mounted inside the first card later
 * — the back's Reveal enter, the GradeRow rise — had its enter blocked
 * too, on the first card of every session. Here only the stage's own
 * motion.div skips its enter; everything inside it enters as usual, with
 * the kit's reduced-motion variants.
 */
export function CardStage({ cardKey, children }: { cardKey: string | null; children: ReactNode }) {
  // "Store info from previous renders": how many cards this stage has shown.
  const [count, setCount] = useState<StageCount>({ key: cardKey, index: 0 });
  const next = stageCountFor(count, cardKey);
  if (next !== count) setCount(next);
  const first = next.index === 0;
  return (
    <AnimatePresence mode="wait">
      {cardKey !== null && (
        <motion.div
          key={cardKey}
          className="rv-stage"
          initial={first ? false : CARD_ENTER}
          animate={{ x: 0, opacity: 1, scale: 1 }}
          exit={{ x: -72, opacity: 0, scale: 0.98 }}
          transition={springs.ui}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** "Mix positions": the order of the NEXT session, wherever one is offered. */
function MixRow({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <SwitchRow label={SUMMARY_COPY.mix} hint={SUMMARY_COPY.mixHint} on={on} onChange={onChange} />
  );
}

// ─── Session summary (R-10, R-11) ────────────────────────────────────────────

interface SessionSummaryProps {
  results: readonly SessionResult[];
  nextDue: string | null;
  todayCount: number;
  onReviewToday: () => void;
  showKeepGoing: boolean;
  mix: boolean;
  onMix: () => void;
  onKeepGoing: () => void;
  onChangeTheme: () => void;
}

/**
 * The summary's live reads — the week line and Today's suggestion (the
 * drill fallback when nothing scored < 3) — mount with the summary only.
 * Everything else renders at once from the local results (REQ-summary-6):
 * the two reads fill in when they land and never hold the summary back.
 */
function SessionSummary({
  results,
  nextDue,
  todayCount,
  onReviewToday,
  showKeepGoing,
  mix,
  onMix,
  onKeepGoing,
  onChangeTheme,
}: SessionSummaryProps) {
  const navigate = useNavigate();
  const week = useWeekProgress();
  const suggestion = useRehearseSuggestion(useWallClock().toISOString());
  const insights = useMemo(
    () => sessionInsights(results, suggestion ?? null),
    [results, suggestion],
  );
  // Does the map show the drill's technique? Its "See on the map" link waits for the answer.
  const drillId = insights.drill?.techniqueId;
  // Tagged with the drill it was read for: the hook returns the previous
  // drill's answer while re-querying (like `currentRead`).
  const drillRead = useLiveQuery(
    async () => ({ id: drillId, onMap: drillId === undefined ? false : await isOnMapId(drillId) }),
    [drillId],
  );
  const drillOnMap = drillRead !== undefined && drillRead.id === drillId && drillRead.onMap;
  return (
    <ReviewSummaryView
      results={results}
      insights={insights}
      drillOnMap={drillOnMap}
      nextDue={nextDue}
      weekLine={week !== undefined ? weekLine(week) : null}
      todayCount={todayCount}
      onReviewToday={onReviewToday}
      showKeepGoing={showKeepGoing}
      mix={mix}
      onMix={onMix}
      onKeepGoing={onKeepGoing}
      onChangeTheme={onChangeTheme}
      onNavigate={(to) => navigate(to)}
    />
  );
}

export interface ReviewSummaryViewProps {
  results: readonly SessionResult[];
  insights: SessionInsights;
  /**
   * The graph shows the drill's technique (`isOnMap`): only then does the drill
   * offer "See on the map" (`/graph#<id>` to anything else opens the bare map).
   */
  drillOnMap: boolean;
  /** Formatted soonest next review ("tomorrow"), or null. */
  nextDue: string | null;
  /** The weeks-on-track line; null while it loads (the line is omitted). */
  weekLine: string | null;
  /**
   * Today's queue as it stands (`summaryQueueModel`): "Review today's queue"
   * shows while it holds cards and `onReviewToday` is set.
   */
  todayCount?: number;
  onReviewToday?: () => void;
  /** "Keep going — review ahead" (not in an ?all=1 session; it stays inside the theme). */
  showKeepGoing: boolean;
  /** The Mix switch's state. */
  mix: boolean;
  onMix: () => void;
  onKeepGoing: () => void;
  /** Opens the weekly theme picker; omitted = no "Change theme" action. */
  onChangeTheme?: () => void;
  onNavigate: (to: string) => void;
}

/**
 * The summary, presentational (R-10/R-11): the ring counts the session up
 * (≤ 600 ms, instant under reduced motion; its accessible name carries the
 * final count), then what strengthened, what faded, tonight's drill, the
 * cards that had no situation to ask ("Add a trigger" → the editor), the
 * stats, the logged-only note, the self-vs-AI line, the week line and the
 * ways on as the rows of one card. One main action, docked: "Done".
 */
export function ReviewSummaryView({
  results,
  insights,
  drillOnMap,
  nextDue,
  weekLine: week,
  todayCount = 0,
  onReviewToday,
  showKeepGoing,
  mix,
  onMix,
  onKeepGoing,
  onChangeTheme,
  onNavigate,
}: ReviewSummaryViewProps) {
  const summary = summarizeSession(results);
  const agreed = agreement(results);
  const gaps = situationGaps(results);
  const { drill } = insights;
  return (
    <motion.div
      className="rv-summary"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.ui}
    >
      <div className="rv-summary__head">
        <StatRing
          size={132}
          progress={1}
          color="var(--positive)"
          label={<CountUp value={summary.count} />}
          labelClassName="rv-summary__num k-numeral"
          sublabel={SUMMARY_COPY.reviewed}
          ariaLabel={`${summary.count} ${SUMMARY_COPY.reviewed}`}
        />
        <h2 className="rv-summary__title">{SUMMARY_COPY.title}</h2>
      </div>

      <InsightList
        tone="strengthened"
        title={SUMMARY_COPY.strengthened}
        rows={insights.strengthened}
        more={insights.strengthenedMore}
      />
      <InsightList
        tone="faded"
        title={SUMMARY_COPY.faded}
        rows={insights.faded}
        more={insights.fadedMore}
      />

      {drill !== null && (
        <DrillCard
          title={SUMMARY_COPY.drill}
          titleAs="h3"
          drill={drill}
          mapHref={drillOnMap ? drill.hrefs.graphHref : null}
          onNavigate={onNavigate}
        />
      )}

      <SituationGapList gaps={gaps} />

      <div className="rv-summary__stats">
        <div className="rv-stat">
          <span className="rv-stat__label">{SUMMARY_COPY.average}</span>
          <span className="rv-stat__value k-num">
            {summary.avgQuality !== null ? summary.avgQuality.toFixed(1) : '—'}
          </span>
        </div>
        {summary.weakest !== null && (
          <div className="rv-stat">
            <span className="rv-stat__label">{SUMMARY_COPY.weakest}</span>
            <TextLink
              className="rv-stat__link"
              onClick={() =>
                summary.weakest !== null &&
                onNavigate(`/technique/${encodeURIComponent(summary.weakest.techniqueId)}`)
              }
            >
              {summary.weakest.techniqueName} ({summary.weakest.quality})
            </TextLink>
          </div>
        )}
        <div className="rv-stat">
          <span className="rv-stat__label">{SUMMARY_COPY.nextDue}</span>
          <span className="rv-stat__value">{nextDue ?? '—'}</span>
        </div>
        {summary.loggedOnlyCount > 0 && (
          <div className="rv-summary__note">{SUMMARY_COPY.loggedOnly(summary.loggedOnlyCount)}</div>
        )}
      </div>

      {agreed !== null && <p className="rv-summary__agreement">{SUMMARY_COPY.agreement(agreed)}</p>}
      {week !== null && <p className="rv-week">{week}</p>}

      <TitledCard title={SUMMARY_COPY.whatNext} titleAs="h3" className="rv-summary__next">
        <div className="k-titled__rows k-list--wrap">
          {todayCount > 0 && onReviewToday !== undefined && (
            <ListRow primary={SUMMARY_COPY.reviewToday(todayCount)} onClick={onReviewToday} />
          )}
          {showKeepGoing && <ListRow primary={SUMMARY_COPY.keepGoing} onClick={onKeepGoing} />}
          {onChangeTheme !== undefined && (
            <ListRow primary={SESSION_COPY.changeTheme} onClick={onChangeTheme} />
          )}
          <MixRow on={mix} onChange={onMix} />
        </div>
      </TitledCard>

      <Dock plain>
        <Button full size="lg" onClick={() => onNavigate('/')}>
          {SUMMARY_COPY.done}
        </Button>
      </Dock>
    </motion.div>
  );
}

/**
 * "Give these a situation": the session's trigger-less cards, each with a
 * quiet link to the editor where its trigger is set (no fill: "Done" is
 * the summary's one filled button). Renders nothing when every card had a trigger.
 */
function SituationGapList({ gaps }: { gaps: SituationGaps }) {
  if (gaps.rows.length === 0) return null;
  return (
    <section className="rv-insights rv-insights--situation">
      <h3 className="rv-insights__title">{SUMMARY_COPY.situationTitle}</h3>
      <p className="rv-insights__hint">{SUMMARY_COPY.situationHint}</p>
      <ul className="rv-insights__list">
        {gaps.rows.map((row) => (
          <li key={row.techniqueId} className="rv-insights__row">
            <span className="rv-insights__name">{row.name}</span>
            <TextLink
              className="rv-gap-link"
              to={row.href}
              ariaLabel={SUMMARY_COPY.addTriggerLabel(row.name)}
            >
              {SUMMARY_COPY.addTrigger}
            </TextLink>
          </li>
        ))}
      </ul>
      {gaps.more > 0 && <p className="rv-insights__more">{SUMMARY_COPY.more(gaps.more)}</p>}
    </section>
  );
}

/** "What strengthened" / "What faded": names in session order, "+k more" past the cut. */
function InsightList({
  tone,
  title,
  rows,
  more,
}: {
  tone: 'strengthened' | 'faded';
  title: string;
  rows: readonly InsightRow[];
  more: number;
}) {
  if (rows.length === 0) return null;
  return (
    <section className={`rv-insights rv-insights--${tone}`}>
      <h3 className="rv-insights__title">{title}</h3>
      <ul className="rv-insights__list">
        {rows.map((row) => (
          <li key={row.techniqueId} className="rv-insights__row">
            {/* Name + tags wrap as one block: at phone width the tags drop under the
                name, together, instead of squeezing it (the two are ~250 px). */}
            <span className="rv-insights__main">
              <span className="rv-insights__name">{row.name}</span>
              {tone === 'strengthened' && (
                <span className="rv-insights__tags">
                  {row.firstReview && <Badge size="sm">{SUMMARY_COPY.firstReview}</Badge>}
                  {/* P12 (Phase 5 spec §7): hidden once met, and on faded rows — a lapse just reset it. */}
                  {row.mastery !== null && !row.mastery.met && (
                    <Badge size="sm">{SUMMARY_COPY.towardMastered(row.mastery)}</Badge>
                  )}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="rv-insights__more">{SUMMARY_COPY.more(more)}</p>}
    </section>
  );
}

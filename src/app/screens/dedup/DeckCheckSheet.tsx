/**
 * "Find duplicates", the deck check (SPEC §7 Library; owner decision
 * 2026-10-20): a full-height modal sheet opened from the end of the Library
 * list. Opening it runs the check (deckRun.ts): a sync that has to finish
 * (`syncCompleted`, ≤ 20 s), the pairs of cards that could be one move, the
 * AI judge for the close calls, then the certain repeats merged on this
 * device, one at a time — none when the sync did not finish (they are asked
 * instead, owner decision 2026-10-30).
 *
 * The results, in one list that never reorders (deckCheckLogic.ts):
 * - "Merged for you" items, each with Undo right there (a timed toast would
 *   fail WCAG 2.2.1 for a change this size);
 * - "Your call" items: both cards side by side with their review history,
 *   "Merge into" either card, or "Keep both" (stored server-side, never
 *   asked again);
 * - an Undo turns a merge back into its question, in place.
 * Then "Recently merged": the merges made on this device before, each still
 * undoable. When the AI fails or is off, only the strong signals are shown;
 * offline, or with the sync unfinished, nothing is merged for the user; the
 * summary says which.
 *
 * One line says what a merge does, by its buttons; the rest is under "How it
 * works". Design rules (SPEC §8): no filled button (each answer is one of several),
 * words and an icon for every state, only the open question tinted
 * (`--info`), nothing dimmed. Focus stays where the user acted: an item that
 * changes takes focus on its new heading.
 */
import { useEffect, useId, useReducer, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isApiError } from '../../api/client';
import { getDb } from '../../db/dexie';
import {
  mergeTechniques,
  undoMergeChain,
  type MergeExpect,
  type UndoneMerge,
} from '../../db/merge';
import { haptic } from '../../pwa/haptics';
import { syncCompleted } from '../../sync/syncBeforeAi';
import { getAiEnabled } from '../settings/settingsStore';
import {
  Check,
  CircleAlert,
  CircleQuestionMark,
  CopyCheck,
  Icon,
  Info,
  Merge,
  type LucideIcon,
} from '../../ui/icons';
import { Badge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { EmptyState } from '../../ui/kit/EmptyState';
import { HowItWorks } from '../../ui/kit/HowItWorks';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Sheet } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { useWallClock } from '../../ui/useWallClock';
import type { MergeSnapshot, UndoPartial } from '../../../shared/cardMerge';
import type { TechniqueRow } from '../../../shared/types';
import { pairKey } from '../../../shared/deckCheck';
import { apiAiDedupDeck, apiPatchKeepPairs, keptPairsForCheck } from './deckApi';
import {
  deckItems,
  deckItemsReducer,
  deckSummaryText,
  deckTally,
  itemShown,
  itemWhy,
  mergedWhen,
  type DeckItem,
} from './deckCheckLogic';
import { DECK_COPY } from './deckCopy';
import {
  loadRecentMerges,
  markMergesUndone,
  mergesInEffect,
  rememberMerge,
  undoneMergePairs,
  type RecentMerge,
} from './deckMemory';
import {
  applyAutoMerges,
  askInstead,
  runDeckCheck,
  type DeckData,
  type JudgeOutcome,
} from './deckRun';
import { CardCompare, compareSide, positionNameOf, type PositionName } from './DedupParts';
import './deck.css';

/** Where the check is. */
export type DeckRunState =
  | { phase: 'reading' }
  | { phase: 'judging'; pairs: number }
  | { phase: 'merging' }
  /**
   * `judge` 'off': AI features are off in Settings, so it was not asked.
   * `synced` false: the sync did not finish (offline, a timeout, an error), so
   * nothing was merged for the user — every repeat is asked.
   */
  | { phase: 'done'; cards: number; judge: JudgeOutcome | 'off'; synced: boolean }
  | { phase: 'failed' };

/** The progress line while the check runs ('' once it is done or failed). */
export function progressText(run: DeckRunState): string {
  switch (run.phase) {
    case 'reading':
      return DECK_COPY.reading;
    case 'judging':
      return DECK_COPY.judging(run.pairs);
    case 'merging':
      return DECK_COPY.merging;
    case 'done':
    case 'failed':
      return '';
  }
}

/** What the sheet shows of the live deck: every card by id, the position names, the review counts. */
export interface DeckView {
  cards: ReadonlyMap<string, TechniqueRow>;
  positionName: PositionName;
  /** Reviews logged per card id (the cards of the open questions). */
  reviews: ReadonlyMap<string, number>;
}

export interface DeckItemHandlers {
  onMerge: (item: DeckItem, survivorId: string, absorbedId: string) => void;
  onKeep: (item: DeckItem) => void;
  onUndo: (item: DeckItem) => void;
  onUnkeep: (item: DeckItem) => void;
}

// ─── One pair ────────────────────────────────────────────────────────────────

type DeckItemBack = Extract<DeckItem['state'], { kind: 'ask' }>['back'];

/** What an undo left, in words: both back, or what the card that stayed kept. */
export function backText(back: DeckItemBack, survivor: string, absorbed: string): string | null {
  switch (back) {
    case null:
      return null;
    case 'full':
      return DECK_COPY.backFull;
    case 'edited':
      return DECK_COPY.backPartial(survivor);
    case 'shared':
      return DECK_COPY.backShared(survivor);
    case 'gone':
      return DECK_COPY.backGone(absorbed, survivor);
    case 'already':
      return DECK_COPY.alreadyUndone;
  }
}

function cardName(view: DeckView, id: string, fallback: string): string {
  return view.cards.get(id)?.name ?? fallback;
}

function ItemHead({
  icon,
  badge,
  info,
  headingId,
  title,
}: {
  icon: LucideIcon;
  badge: string;
  /** The open question: the one hued badge. */
  info?: boolean;
  headingId: string;
  title: string;
}) {
  return (
    <>
      <Badge variant={info === true ? 'info' : 'neutral'} className="dk-item__badge">
        <Icon icon={icon} size={16} />
        {badge}
      </Badge>
      <h2 id={headingId} className="dk-item__title" tabIndex={-1}>
        {title}
      </h2>
    </>
  );
}

/** A line saying what did not go through: words and an icon, announced. */
function ErrorLine({ children }: { children: string }) {
  return (
    <p className="dk-item__error" role="alert">
      <Icon icon={CircleAlert} size={16} className="dk-item__error-icon" />
      <span>{children}</span>
    </p>
  );
}

function ItemError({ item }: { item: DeckItem }) {
  if (item.error === null) return null;
  const text =
    item.error === 'merge'
      ? DECK_COPY.errorMerge
      : item.error === 'keep'
        ? DECK_COPY.errorKeep
        : item.error === 'keep-full'
          ? DECK_COPY.errorKeepFull
          : DECK_COPY.errorUndo;
  return <ErrorLine>{text}</ErrorLine>;
}

function MergedItem({
  item,
  snapshot,
  auto,
  view,
  headingId,
  busy,
  onUndo,
}: {
  item: DeckItem;
  snapshot: MergeSnapshot;
  auto: boolean;
  view: DeckView;
  headingId: string;
  busy: boolean;
  onUndo: () => void;
}) {
  const survivor = cardName(view, snapshot.survivorBefore.id, snapshot.survivorBefore.name);
  const where = view.positionName(snapshot.survivorBefore.position_id);
  return (
    <div className="k-box dk-item">
      <ItemHead
        icon={Merge}
        badge={auto ? DECK_COPY.badgeMergedForYou : DECK_COPY.badgeMerged}
        headingId={headingId}
        title={DECK_COPY.mergedTitle(snapshot.absorbedBefore.name, survivor)}
      />
      <p className="dk-item__meta">{where}</p>
      {auto && <p className="dk-item__why">{itemWhy(item)}</p>}
      <ItemError item={item} />
      <div className="dk-item__actions">
        <Button variant="secondary" loading={busy} onClick={onUndo}>
          {DECK_COPY.undo}
        </Button>
      </div>
    </div>
  );
}

function AskItem({
  item,
  back,
  view,
  headingId,
  busy,
  handlers,
}: {
  item: DeckItem;
  back: DeckItemBack;
  view: DeckView;
  headingId: string;
  busy: boolean;
  handlers: DeckItemHandlers;
}) {
  const whyId = useId();
  const survivor = view.cards.get(item.survivorId);
  const absorbed = view.cards.get(item.absorbedId);
  if (survivor === undefined || absorbed === undefined) return null;
  const side = (card: TechniqueRow) =>
    compareSide(
      DECK_COPY.reviewed(view.reviews.get(card.id) ?? 0),
      card,
      view.positionName(card.position_id),
    );
  return (
    <div className="k-box dk-item dk-item--ask">
      <ItemHead
        icon={CircleQuestionMark}
        badge={DECK_COPY.badgeYourCall}
        info
        headingId={headingId}
        title={DECK_COPY.askTitle(survivor.name, absorbed.name)}
      />
      {back !== null && (
        <p className="dk-item__why">{backText(back, survivor.name, absorbed.name)}</p>
      )}
      {/* Why it asks comes before the two cards: it says what to look for. */}
      <p id={whyId} className="dk-item__reason">
        {itemWhy(item)}
      </p>
      <CardCompare existing={side(survivor)} incoming={side(absorbed)} />
      <p className="dk-item__why">{DECK_COPY.mergeExplain}</p>
      <ItemError item={item} />
      <div className="dk-item__actions">
        <Button
          variant="secondary"
          describedBy={whyId}
          disabled={busy}
          onClick={() => handlers.onMerge(item, survivor.id, absorbed.id)}
        >
          {DECK_COPY.mergeInto(survivor.name)}
        </Button>
        <Button
          variant="secondary"
          describedBy={whyId}
          disabled={busy}
          onClick={() => handlers.onMerge(item, absorbed.id, survivor.id)}
        >
          {DECK_COPY.mergeInto(absorbed.name)}
        </Button>
        <Button
          variant="secondary"
          describedBy={whyId}
          disabled={busy}
          onClick={() => handlers.onKeep(item)}
        >
          {DECK_COPY.keepBoth}
        </Button>
      </div>
    </div>
  );
}

/** An undo that brought the card back alone: the card it went into is gone since. */
function GoneItem({
  item,
  snapshot,
  view,
  headingId,
}: {
  item: DeckItem;
  snapshot: MergeSnapshot;
  view: DeckView;
  headingId: string;
}) {
  return (
    <div className="k-box dk-item">
      <ItemHead
        icon={Check}
        badge={DECK_COPY.recentUndone}
        headingId={headingId}
        title={DECK_COPY.backGone(
          cardName(view, item.absorbedId, snapshot.absorbedBefore.name),
          cardName(view, item.survivorId, snapshot.survivorBefore.name),
        )}
      />
      <ItemError item={item} />
    </div>
  );
}

function KeptItem({
  item,
  view,
  headingId,
  busy,
  onUnkeep,
}: {
  item: DeckItem;
  view: DeckView;
  headingId: string;
  busy: boolean;
  onUnkeep: () => void;
}) {
  return (
    <div className="k-box dk-item">
      <ItemHead
        icon={Check}
        badge={DECK_COPY.badgeKept}
        headingId={headingId}
        title={DECK_COPY.keptTitle(
          cardName(view, item.survivorId, item.survivorId),
          cardName(view, item.absorbedId, item.absorbedId),
        )}
      />
      <p className="dk-item__why">{DECK_COPY.keptNote}</p>
      <ItemError item={item} />
      <div className="dk-item__actions">
        <Button variant="secondary" loading={busy} onClick={onUnkeep}>
          {DECK_COPY.undo}
        </Button>
      </div>
    </div>
  );
}

export function DeckItemView({
  item,
  view,
  headingId,
  busy,
  handlers,
}: {
  item: DeckItem;
  view: DeckView;
  headingId: string;
  busy: boolean;
  handlers: DeckItemHandlers;
}) {
  const state = item.state;
  switch (state.kind) {
    case 'merged':
      return (
        <MergedItem
          item={item}
          snapshot={state.snapshot}
          auto={state.auto}
          view={view}
          headingId={headingId}
          busy={busy}
          onUndo={() => handlers.onUndo(item)}
        />
      );
    case 'ask':
      return (
        <AskItem
          item={item}
          back={state.back}
          view={view}
          headingId={headingId}
          busy={busy}
          handlers={handlers}
        />
      );
    case 'gone':
      return <GoneItem item={item} snapshot={state.snapshot} view={view} headingId={headingId} />;
    case 'kept':
      return (
        <KeptItem
          item={item}
          view={view}
          headingId={headingId}
          busy={busy}
          onUnkeep={() => handlers.onUnkeep(item)}
        />
      );
  }
}

/** What the check does, said under "How it works". */
const HOW_LINES = [
  DECK_COPY.howSure,
  DECK_COPY.howAsk,
  DECK_COPY.howStays,
  DECK_COPY.howKept,
  DECK_COPY.howUndo,
];

// ─── Recently merged ─────────────────────────────────────────────────────────

export function RecentMerges({
  merges,
  now,
  busy,
  failed,
  partial,
  onUndo,
}: {
  merges: readonly RecentMerge[];
  now: string;
  /** The merge being undone (its `id`), or null. */
  busy: string | null;
  /** The merge whose undo did not go through (its `id`), or null. */
  failed: string | null;
  /** Merges undone here whose card kept edits made since (their ids). */
  partial: ReadonlyMap<string, Exclude<UndoPartial, null>>;
  onUndo: (merge: RecentMerge) => void;
}) {
  const headingId = useId();
  if (merges.length === 0) return null;
  return (
    <section className="dk-recent" aria-labelledby={headingId}>
      <SectionLabel as="h2" id={headingId}>
        {DECK_COPY.recentTitle}
      </SectionLabel>
      <ul className="k-card dk-recent__list">
        {merges.map((merge) => {
          const id = merge.snapshot.id;
          return (
            <li key={id} className="dk-recent__row">
              <div className="dk-recent__text">
                <p className="dk-recent__title">
                  {DECK_COPY.mergedTitle(merge.absorbedName, merge.survivorName)}
                </p>
                <p className="dk-recent__when">{mergedWhen(merge.snapshot.mergedAt, now)}</p>
                {merge.undone && partial.has(id) && (
                  <p className="dk-recent__when">
                    {backText(partial.get(id) ?? 'full', merge.survivorName, merge.absorbedName)}
                  </p>
                )}
                {failed === id && <ErrorLine>{DECK_COPY.errorUndo}</ErrorLine>}
              </div>
              {merge.undone ? (
                <span className="dk-recent__undone">
                  <Icon icon={Check} size={16} />
                  {DECK_COPY.recentUndone}
                </span>
              ) : (
                <Button
                  variant="secondary"
                  loading={busy === id}
                  disabled={busy !== null && busy !== id}
                  onClick={() => onUndo(merge)}
                >
                  {DECK_COPY.undo}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ─── The sheet's content ─────────────────────────────────────────────────────

export interface DeckCheckBodyProps {
  run: DeckRunState;
  items: readonly DeckItem[];
  view: DeckView;
  headingId: (key: string) => string;
  /** The item whose action is in flight, or null. */
  busy: string | null;
  handlers: DeckItemHandlers;
  onRetry: () => void;
  /** The "Recently merged" section (rendered under every state). */
  recent: ReactNode;
}

/** The sheet's content, hook-free (markup tests render it directly). */
export function DeckCheckBody({
  run,
  items,
  view,
  headingId,
  busy,
  handlers,
  onRetry,
  recent,
}: DeckCheckBodyProps) {
  if (run.phase === 'failed') {
    return (
      <div className="dk-body">
        <ErrorLine>{DECK_COPY.failed}</ErrorLine>
        <div className="dk-item__actions">
          <Button variant="secondary" onClick={onRetry}>
            {DECK_COPY.checkAgain}
          </Button>
        </div>
        {recent}
      </div>
    );
  }
  if (run.phase !== 'done') {
    return (
      <div className="dk-body">
        <div className="dk-progress">
          <Spinner inline size={20} />
          {/* Said by the sheet's live line; shown here. */}
          <p className="dk-progress__text" aria-hidden="true">
            {progressText(run)}
          </p>
        </div>
      </div>
    );
  }
  const shown = items.filter((item) => itemShown(item, view.cards));
  // Offline, one line says both: no merge for the user, no AI.
  // Said only when there are repeats (none to merge, nothing to say).
  const syncNote =
    run.synced || shown.length === 0
      ? null
      : run.judge === 'unavailable'
        ? DECK_COPY.offlineNoMerge
        : DECK_COPY.notSynced;
  const judgeNote =
    run.judge === 'unavailable'
      ? syncNote === null
        ? DECK_COPY.offline
        : null
      : run.judge === 'failed'
        ? DECK_COPY.judgeFailed
        : run.judge === 'partial'
          ? DECK_COPY.judgePartial
          : run.judge === 'off'
            ? DECK_COPY.aiOff
            : null;
  const note = [syncNote, judgeNote].filter((text) => text !== null).join(' ');
  return (
    <div className="dk-body">
      <p className="dd-summary">
        <Icon icon={CopyCheck} size={20} className="dd-summary__icon" />
        <span>{deckSummaryText(run.cards, deckTally(shown))}</span>
      </p>
      <HowItWorks lines={HOW_LINES} />
      {note !== '' && (
        <div className="k-box dk-note">
          <Icon icon={Info} size={20} className="dk-note__icon" />
          <p className="dk-note__text">{note}</p>
          {(syncNote !== null || run.judge !== 'off') && (
            <Button variant="secondary" onClick={onRetry}>
              {DECK_COPY.checkAgain}
            </Button>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <EmptyState
          icon={CopyCheck}
          title={DECK_COPY.noDuplicatesTitle}
          body={DECK_COPY.noDuplicatesBody}
        />
      ) : (
        <ul className="dk-items">
          {shown.map((item) => (
            <li key={item.key}>
              <DeckItemView
                item={item}
                view={view}
                headingId={headingId(item.key)}
                busy={busy === item.key}
                handlers={handlers}
              />
            </li>
          ))}
        </ul>
      )}
      {recent}
    </div>
  );
}

// ─── The sheet ───────────────────────────────────────────────────────────────

async function loadDeckData(): Promise<DeckData> {
  const db = getDb();
  const [positions, techniques, srs] = await Promise.all([
    db.positions.toArray(),
    db.techniques.toArray(),
    db.srs_state.toArray(),
  ]);
  return { positions, techniques, srs };
}

/** A merge, kept in "Recently merged" too: refused when a card changed since `expect`. */
async function mergeAndRemember(
  survivorId: string,
  absorbedId: string,
  expect: MergeExpect,
): Promise<MergeSnapshot> {
  const snapshot = await mergeTechniques(survivorId, absorbedId, { expect });
  rememberMerge({
    snapshot,
    survivorName: snapshot.survivorBefore.name,
    absorbedName: snapshot.absorbedBefore.name,
  });
  return snapshot;
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

interface LiveDeck {
  cards: Map<string, TechniqueRow>;
  positionName: PositionName;
}

async function loadLiveDeck(): Promise<LiveDeck> {
  const db = getDb();
  const [techniques, positions] = await Promise.all([
    db.techniques.toArray(),
    db.positions.toArray(),
  ]);
  return {
    cards: new Map(techniques.map((row) => [row.id, row] as const)),
    positionName: positionNameOf(positions),
  };
}

async function loadReviewCounts(ids: readonly string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (ids.length === 0) return counts;
  const rows = await getDb()
    .review_log.where('technique_id')
    .anyOf([...ids])
    .toArray();
  for (const row of rows) counts.set(row.technique_id, (counts.get(row.technique_id) ?? 0) + 1);
  return counts;
}

/** Frames a focus move waits for its target (an undone pair returns with the live rows). */
export const FOCUS_RETRY_FRAMES = 30;

/**
 * Focus the element `id` once it is there: an item that changed can be
 * hidden for a render or two (an undo revives a card in the live rows a
 * moment after the item says so). Returns a cancel for the effect cleanup.
 */
function focusWhenThere(id: string, frames = FOCUS_RETRY_FRAMES): () => void {
  let handle = 0;
  let left = frames;
  const attempt = (): void => {
    const element = document.getElementById(id);
    if (element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'nearest' });
      return;
    }
    left -= 1;
    if (left > 0) handle = requestAnimationFrame(attempt);
  };
  attempt();
  return () => cancelAnimationFrame(handle);
}

const NO_CARDS: ReadonlyMap<string, TechniqueRow> = new Map();
const NO_REVIEWS: ReadonlyMap<string, number> = new Map();

/** The check itself: mounted while the sheet is open, so each opening runs it afresh. */
function DeckCheckRun() {
  const uid = useId();
  const now = useWallClock();
  const [attempt, setAttempt] = useState(0);
  const [run, setRun] = useState<DeckRunState>({ phase: 'reading' });
  const [items, dispatch] = useReducer(deckItemsReducer, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  // Merges made before this opening: this run's own merges are its items.
  const [recent, setRecent] = useState<RecentMerge[]>(loadRecentMerges);
  const [recentBusy, setRecentBusy] = useState<string | null>(null);
  const [recentFailed, setRecentFailed] = useState<string | null>(null);
  const [recentPartial, setRecentPartial] = useState<
    ReadonlyMap<string, Exclude<UndoPartial, null>>
  >(() => new Map());
  const headingId = (key: string): string => `${uid}-pair-${key.replace(/[^a-z0-9_-]/giu, '-')}`;

  const deck = useLiveQuery(loadLiveDeck, []);
  const askedIds = items
    .filter((item) => item.state.kind === 'ask')
    .flatMap((item) => [item.survivorId, item.absorbedId])
    .sort();
  const askedKey = askedIds.join(' ');
  const reviews = useLiveQuery(
    () => loadReviewCounts(askedKey === '' ? [] : askedKey.split(' ')),
    [askedKey],
  );

  useEffect(() => {
    if (focusTarget === null) return undefined;
    return focusWhenThere(focusTarget.id);
  }, [focusTarget]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void (async () => {
      try {
        // A merge rewrites whole rows: only over a deck a finished sync
        // brought (owner decision 2026-10-30, "merge after full sync"). It
        // used to merge after the best-effort pre-AI sync (4 s, nothing
        // offline), over rows the other device had edited since: their edit
        // lost to the merge. Not synced, the check lists and asks, merging
        // nothing for the user.
        const synced = await syncCompleted();
        if (signal.aborted) return;
        // The judge only when the AI is on and the network is there.
        const aiOn = getAiEnabled();
        // A merge the owner undid on this device is asked, not merged again.
        const undone = new Set(
          undoneMergePairs().map(([survivorId, absorbedId]) => pairKey(survivorId, absorbedId)),
        );
        const result = await runDeckCheck({
          load: loadDeckData,
          keepPairs: () => keptPairsForCheck(signal),
          judge: aiOn && isOnline() ? apiAiDedupDeck : null,
          undone,
          signal,
          onProgress: (progress) => {
            if (!signal.aborted) setRun({ phase: 'judging', pairs: progress.pairs });
          },
        });
        if (signal.aborted) return;
        const findings = synced ? result.findings : askInstead(result.findings);
        if (findings.some((finding) => finding.outcome === 'auto-merge')) {
          setRun({ phase: 'merging' });
        }
        const { merged, questions } = await applyAutoMerges(findings, {
          merge: mergeAndRemember,
          choose: result.choose,
          versions: result.versions,
          kept: result.kept,
          undone: result.undone,
          mergeable: result.mergeable,
          signal,
        });
        if (signal.aborted) return;
        const next = deckItems(merged, questions);
        dispatch({ type: 'reset', items: next });
        setRun({
          phase: 'done',
          cards: result.cards,
          judge: aiOn ? result.judge : 'off',
          synced,
        });
        setLive(
          next.length === 0
            ? DECK_COPY.announceDone(0)
            : deckSummaryText(result.cards, deckTally(next)),
        );
        if (merged.length > 0) haptic('success');
      } catch {
        if (!signal.aborted) {
          setRun({ phase: 'failed' });
          setLive(DECK_COPY.failed);
        }
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  const retry = (): void => {
    setRun({ phase: 'reading' });
    setLive('');
    dispatch({ type: 'reset', items: [] });
    // The last run's merges are recent merges now.
    setRecent(loadRecentMerges());
    setRecentFailed(null);
    setAttempt((value) => value + 1);
  };

  /** Run one item's action: busy while it runs, focus on its heading after. */
  const act = async (item: DeckItem, work: () => Promise<void>): Promise<void> => {
    // One write at a time: an item's, or a "Recently merged" undo's.
    if (busy !== null || recentBusy !== null) return;
    setBusy(item.key);
    try {
      await work();
    } finally {
      setBusy(null);
      setFocusTarget({ id: headingId(item.key) });
    }
  };

  /** The merges this device knows still in effect: this run's, and the device's list. */
  const knownMerges = (): MergeSnapshot[] => {
    const known = new Map<string, MergeSnapshot>();
    for (const item of items) {
      if (item.state.kind === 'merged') known.set(item.state.snapshot.id, item.state.snapshot);
    }
    for (const merge of mergesInEffect()) known.set(merge.id, merge);
    return [...known.values()];
  };

  /**
   * Undo a merge and, first, any later merge that took its card away
   * (`undoMergeChain`): each merge undone turns back where it shows — this
   * run's item into its question, a "Recently merged" row into "Undone" —
   * as soon as it is undone, so a failure part-way leaves the rest right.
   * A chain is said on the status line (the focused item says only its own).
   */
  const undoWithChain = async (snapshot: MergeSnapshot): Promise<UndoneMerge[]> => {
    const undone = await undoMergeChain(snapshot, knownMerges(), ({ snapshot: merge, partial }) => {
      markMergesUndone([merge]);
      for (const item of items) {
        if (item.state.kind === 'merged' && item.state.snapshot.id === merge.id) {
          dispatch({ type: 'undone', key: item.key, partial });
        }
      }
      setRecent((list) =>
        list.map((row) => (row.snapshot.id === merge.id ? { ...row, undone: true } : row)),
      );
      if (partial !== null) setRecentPartial((ids) => new Map([...ids, [merge.id, partial]]));
    });
    if (undone.length > 1) setLive(DECK_COPY.alsoUndone(undone.length - 1));
    return undone;
  };

  const handlers: DeckItemHandlers = {
    onMerge: (item, survivorId, absorbedId) =>
      void act(item, async () => {
        try {
          // Against the cards as the user saw them: a change synced since is refused.
          const snapshot = await mergeAndRemember(survivorId, absorbedId, {
            survivor: view.cards.get(survivorId)?.updated_at,
            absorbed: view.cards.get(absorbedId)?.updated_at,
          });
          dispatch({ type: 'merged', key: item.key, snapshot });
          haptic('success');
        } catch {
          dispatch({ type: 'failed', key: item.key, error: 'merge' });
        }
      }),
    onKeep: (item) =>
      void act(item, async () => {
        try {
          await apiPatchKeepPairs({ add: [[item.survivorId, item.absorbedId]] });
          dispatch({ type: 'kept', key: item.key });
          haptic('tick');
        } catch (error) {
          // 413: the server holds as many kept pairs as it allows (§5).
          const full = isApiError(error) && error.status === 413;
          dispatch({ type: 'failed', key: item.key, error: full ? 'keep-full' : 'keep' });
        }
      }),
    onUndo: (item) =>
      void act(item, async () => {
        if (item.state.kind !== 'merged') return;
        try {
          await undoWithChain(item.state.snapshot);
        } catch {
          dispatch({ type: 'failed', key: item.key, error: 'undo' });
        }
      }),
    onUnkeep: (item) =>
      void act(item, async () => {
        try {
          await apiPatchKeepPairs({ remove: [[item.survivorId, item.absorbedId]] });
          dispatch({ type: 'unkept', key: item.key });
        } catch {
          dispatch({ type: 'failed', key: item.key, error: 'keep' });
        }
      }),
  };

  const undoRecent = async (merge: RecentMerge): Promise<void> => {
    const id = merge.snapshot.id;
    if (recentBusy !== null || busy !== null) return;
    setRecentBusy(id);
    setRecentFailed(null);
    try {
      await undoWithChain(merge.snapshot);
    } catch {
      setRecentFailed(id);
    } finally {
      setRecentBusy(null);
    }
  };

  const view: DeckView = {
    cards: deck?.cards ?? NO_CARDS,
    positionName: deck?.positionName ?? ((id: string) => id),
    reviews: reviews ?? NO_REVIEWS,
  };
  const statusLine = run.phase === 'done' || run.phase === 'failed' ? live : progressText(run);

  return (
    <>
      <p className="k-visually-hidden" role="status" aria-atomic="true">
        {statusLine}
      </p>
      <DeckCheckBody
        run={run}
        items={items}
        view={view}
        headingId={headingId}
        busy={busy}
        handlers={handlers}
        onRetry={retry}
        recent={
          <RecentMerges
            merges={recent}
            now={now.toISOString()}
            busy={recentBusy}
            failed={recentFailed}
            partial={recentPartial}
            onUndo={(merge) => void undoRecent(merge)}
          />
        }
      />
    </>
  );
}

export interface DeckCheckSheetProps {
  open: boolean;
  onClose: () => void;
}

export function DeckCheckSheet({ open, onClose }: DeckCheckSheetProps) {
  return (
    <Sheet
      open={open}
      onClose={() => onClose()}
      title={DECK_COPY.title}
      initialSnap="full"
      draggable={false}
      historyKey="deck-check"
    >
      <DeckCheckRun />
    </Sheet>
  );
}

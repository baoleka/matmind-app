/**
 * Library → "Check formatting" (SPEC §7 Library, §10 the notes house format;
 * owner decisions 2026-10-28 and, for Fix with AI, 2026-11-03): a full-height
 * modal sheet opened from the end of the Library list. Opening it runs the
 * check: a sync that has to finish (`syncCompleted` — without it the check
 * only reads), then the house-format audit of every live review card
 * (`auditDeck`, shared/notesFormat.ts).
 *
 * The results, in one list that never reorders (formatCheckLogic.ts):
 * - "To tidy": what a tidy changes ("2 conditions in bold"), the changed
 *   lines on demand, and "Tidy" — layout only, never a word;
 * - "Merged recently": a card a merge made here can still undo is held (Tidy
 *   all and Fix all leave it; "Tidy anyway" / "Fix with AI anyway" act on it
 *   on purpose), so its Undo stays exact;
 * - "Advice": what the tidy never fixes, with "Edit card" — and, with AI on,
 *   "Fix with AI": Claude applies the advice, and its version is written only
 *   if it keeps every word in its order (the word rule, shared/notesFix.ts);
 *   a card an Inbox capture goes into waits for that capture;
 * - "Tidied" / "Fixed with AI": with Undo right there (a timed toast would
 *   fail WCAG 2.2.1).
 * "Tidy all" / "Fix all with AI" / "Undo all" act on every offered card at
 * once; Fix all sends two cards at a time and shows a Stop.
 *
 * Design rules (SPEC §8): no filled button (each action is one of several),
 * words and an icon for every state, only the cards to tidy carry a hue
 * (`--info`, like Find duplicates' open question), nothing dimmed. Focus
 * stays where the user acted: an item that changes takes focus on its
 * heading, a bulk action on the summary (its progress line while it runs).
 */
import { useIsPresent } from 'motion/react';
import { useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { getDb } from '../../db/dexie';
import { tidyTechniques, undoTidies } from '../../db/tidy';
import { techniqueEditPath } from '../../nav';
import { haptic } from '../../pwa/haptics';
import { syncCompleted } from '../../sync/syncBeforeAi';
import {
  Check,
  CircleAlert,
  CircleCheck,
  Icon,
  Inbox,
  Info,
  ListOrdered,
  Merge,
  Pencil,
  type LucideIcon,
} from '../../ui/icons';
import { Badge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { Disclosure } from '../../ui/kit/Disclosure';
import { EmptyState } from '../../ui/kit/EmptyState';
import { HowItWorks } from '../../ui/kit/HowItWorks';
import { Sheet } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { adviceGroups, auditDeck, fixSummary } from '../../../shared/notesFormat';
import { mergesInEffect } from '../dedup/deckMemory';
import { useAiEnabled } from '../settings/settingsStore';
import { apiAiFormat } from './formatApi';
import {
  changedLines,
  fixAllPlan,
  fixOffer,
  formatItems,
  formatItemsReducer,
  formatSummaryText,
  formatTally,
  heldByInbox,
  heldByMerge,
  shownAdvice,
  type FormatItem,
  type FormatRunState,
  type ItemError,
} from './formatCheckLogic';
import { FORMAT_COPY } from './formatCopy';
import { FIX_LANES, fixCard, runPool, type FixDeps, type FixOutcome } from './formatRun';
import './format.css';

/** The busy key of a bulk action (an item's busy key is its card id). */
export const BULK = '*all';

/** The progress line while the check runs ('' once it is done or failed). */
export function progressText(run: FormatRunState): string {
  switch (run.phase) {
    case 'syncing':
      return FORMAT_COPY.syncing;
    case 'reading':
      return FORMAT_COPY.reading;
    case 'done':
    case 'failed':
      return '';
  }
}

export interface FormatHandlers {
  onTidy: (item: FormatItem) => void;
  onUndo: (item: FormatItem) => void;
  onEdit: (item: FormatItem) => void;
  onTidyAll: () => void;
  onUndoAll: () => void;
  onFix: (item: FormatItem) => void;
  onFixAll: () => void;
  onStop: () => void;
}

/** "Fix all with AI" under way: cards finished, of the run's cards. */
export interface FixProgress {
  done: number;
  total: number;
}

/** A line saying what did not go through: words and an icon, announced. */
function ErrorLine({ children }: { children: string }) {
  return (
    <p className="fc-item__error" role="alert">
      <Icon icon={CircleAlert} size={16} className="fc-item__error-icon" />
      <span>{children}</span>
    </p>
  );
}

const ERROR_WORDS: Record<ItemError, string> = {
  tidy: FORMAT_COPY.errorTidy,
  undo: FORMAT_COPY.errorUndo,
  stale: FORMAT_COPY.errorFixStale,
  'changed-words': FORMAT_COPY.errorFixWords,
  'changed-shape': FORMAT_COPY.errorFixShape,
  'no-gain': FORMAT_COPY.errorFixNoGain,
  refusal: FORMAT_COPY.errorFixRefusal,
  'cut-off': FORMAT_COPY.errorFixCutOff,
  unreachable: FORMAT_COPY.errorFixUnreachable,
};

const BADGES: Record<FormatItem['state']['kind'], { icon: LucideIcon; text: string }> = {
  todo: { icon: ListOrdered, text: FORMAT_COPY.badgeTidy },
  held: { icon: Merge, text: FORMAT_COPY.badgeHeld },
  advice: { icon: Pencil, text: FORMAT_COPY.badgeAdvice },
  tidied: { icon: Check, text: FORMAT_COPY.badgeTidied },
  fixed: { icon: CircleCheck, text: FORMAT_COPY.badgeFixed },
};

/** One side of a change: its lines, or "(none)" when it had none. */
function ChangeSide({ text, after }: { text: string; after: boolean }) {
  const className = after ? 'fc-diff__line fc-diff__line--after' : 'fc-diff__line';
  return text === '' ? (
    <dd className={`${className} fc-diff__line--none`}>{FORMAT_COPY.noLine}</dd>
  ) : (
    <dd className={className}>
      <code>{text}</code>
    </dd>
  );
}

/** The lines a change touches, on demand. */
function ChangeView(props: ChangeLinesProps) {
  return (
    <Disclosure label={FORMAT_COPY.showChange} className="fc-diff">
      <ChangeLines {...props} />
    </Disclosure>
  );
}

export interface ChangeLinesProps {
  before: string;
  after: string;
  labels: { before: string; after: string };
}

/** Each line that differs, before and after (exported: static renders show it unfolded). */
export function ChangeLines({ before, after, labels }: ChangeLinesProps) {
  const lines = changedLines(before, after);
  if (lines.length === 0) return <p className="fc-diff__none">{FORMAT_COPY.whitespaceOnly}</p>;
  return (
    <ol className="fc-diff__list">
      {lines.map((line, i) => (
        <li key={i} className="fc-diff__item">
          <dl className="fc-diff__pair">
            <div className="fc-diff__row">
              <dt className="fc-diff__label">{labels.before}</dt>
              <ChangeSide text={line.before} after={false} />
            </div>
            <div className="fc-diff__row">
              <dt className="fc-diff__label">{labels.after}</dt>
              <ChangeSide text={line.after} after />
            </div>
          </dl>
        </li>
      ))}
    </ol>
  );
}

/** A line with an icon: why a card waits. */
function NoteLine({ id, icon, children }: { id: string; icon: LucideIcon; children: string }) {
  return (
    <p id={id} className="fc-item__note">
      <Icon icon={icon} size={16} className="fc-item__note-icon" />
      <span>{children}</span>
    </p>
  );
}

function FormatItemView({
  item,
  positionName,
  headingId,
  canWrite,
  aiOn,
  locked,
  handlers,
}: {
  item: FormatItem;
  positionName: string;
  headingId: string;
  canWrite: boolean;
  aiOn: boolean;
  /** An action is under way (here or in another card): every button waits. */
  locked: boolean;
  handlers: FormatHandlers;
}) {
  const { state } = item;
  const badge = BADGES[state.kind];
  const offered = state.kind === 'todo' || state.kind === 'held';
  const offer = fixOffer(item, { aiOn, canWrite });
  const advice = shownAdvice(item);
  const reasonId = `${headingId}-held`;
  // Why a held card waits — said once, by the button it describes.
  const heldWords =
    state.kind === 'held'
      ? offer === 'anyway'
        ? FORMAT_COPY.heldTidyFix
        : FORMAT_COPY.held
      : item.held && offer === 'anyway'
        ? FORMAT_COPY.heldFix
        : null;
  return (
    <article
      className={state.kind === 'todo' ? 'k-box fc-item fc-item--todo' : 'k-box fc-item'}
      aria-labelledby={headingId}
    >
      <Badge variant={state.kind === 'todo' ? 'info' : 'neutral'} className="fc-item__badge">
        <Icon icon={badge.icon} size={16} />
        {badge.text}
      </Badge>
      <h2 id={headingId} className="fc-item__title" tabIndex={-1}>
        {item.name}
      </h2>
      <p className="fc-item__meta">{positionName}</p>
      {offered && item.tidy !== null && (
        <>
          <p className="fc-item__what">{FORMAT_COPY.whatChanges(fixSummary(item.fixes))}</p>
          <ChangeView
            before={item.before}
            after={item.tidy}
            labels={{ before: FORMAT_COPY.lineNow, after: FORMAT_COPY.lineTidied }}
          />
        </>
      )}
      {heldWords !== null && (
        <p id={reasonId} className="fc-item__what">
          {heldWords}
        </p>
      )}
      {heldWords === null && offer === 'anyway' && item.inboxMaybe && (
        <NoteLine id={reasonId} icon={Inbox}>
          {FORMAT_COPY.inboxMaybe}
        </NoteLine>
      )}
      {offer === 'inbox' && (
        <NoteLine id={`${headingId}-inbox`} icon={Inbox}>
          {FORMAT_COPY.inboxInto}
        </NoteLine>
      )}
      {state.kind === 'tidied' && <p className="fc-item__what">{FORMAT_COPY.tidied}</p>}
      {state.kind === 'fixed' && (
        <>
          <p className="fc-item__what">{FORMAT_COPY.fixedLine(state.applied)}</p>
          <ChangeView
            before={state.snapshot.before}
            after={state.snapshot.after}
            labels={{ before: FORMAT_COPY.lineBefore, after: FORMAT_COPY.lineFixed }}
          />
        </>
      )}
      {advice.length > 0 && (
        <ul className="fc-item__advice">
          {adviceGroups(advice).map(({ words, excerpts }) => (
            <li key={words}>
              {words}
              {excerpts.length > 0 && (
                <ul className="fc-item__quotes">
                  {excerpts.map((excerpt, i) => (
                    <li key={i}>“{excerpt}”</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {item.fixing && (
        <p className="fc-item__fixing">
          <Spinner inline size={16} />
          <span>{FORMAT_COPY.fixing}</span>
        </p>
      )}
      {item.error !== null && (
        <ErrorLine>
          {item.error === 'undo' && state.kind === 'fixed'
            ? FORMAT_COPY.errorFixUndo
            : ERROR_WORDS[item.error]}
        </ErrorLine>
      )}
      <div className="fc-item__actions">
        {state.kind === 'todo' && canWrite && (
          <Button variant="secondary" disabled={locked} onClick={() => handlers.onTidy(item)}>
            {FORMAT_COPY.tidy}
          </Button>
        )}
        {state.kind === 'held' && canWrite && (
          // The owner is sure of the merge: the same tidy, one card at a time
          // (Tidy all never takes a held card).
          <Button
            variant="secondary"
            disabled={locked}
            describedBy={reasonId}
            onClick={() => handlers.onTidy(item)}
          >
            {FORMAT_COPY.tidyAnyway}
          </Button>
        )}
        {(offer === 'fix' || offer === 'anyway') && (
          <Button
            variant="secondary"
            disabled={locked}
            {...(offer === 'anyway' ? { describedBy: reasonId } : {})}
            onClick={() => handlers.onFix(item)}
          >
            {offer === 'anyway' ? FORMAT_COPY.fixAnyway : FORMAT_COPY.fix}
          </Button>
        )}
        {(state.kind === 'tidied' || state.kind === 'fixed') && (
          <Button variant="secondary" disabled={locked} onClick={() => handlers.onUndo(item)}>
            {FORMAT_COPY.undo}
          </Button>
        )}
        {(advice.length > 0 || state.kind === 'held') && (
          <Button variant="secondary" disabled={locked} onClick={() => handlers.onEdit(item)}>
            {FORMAT_COPY.editCard}
          </Button>
        )}
      </div>
    </article>
  );
}

/** What the two tools do with this list, said under "How it works". */
export function howLines(shown: { tidy: boolean; ai: boolean; held: boolean }): string[] {
  return [
    ...(shown.tidy ? [FORMAT_COPY.howLayout] : []),
    ...(shown.ai ? [FORMAT_COPY.howFix, FORMAT_COPY.howWords] : []),
    ...(shown.held ? [FORMAT_COPY.howHeld] : []),
    ...(shown.tidy || shown.ai ? [FORMAT_COPY.howUndo] : []),
  ];
}

export interface FormatCheckBodyProps {
  run: FormatRunState;
  items: readonly FormatItem[];
  positionName: (id: string) => string;
  headingId: (key: string) => string;
  /** The summary line's id (a bulk action hands it focus; its run line is `${summaryId}-run`). */
  summaryId: string;
  /** The key of the action in flight (an item's card id, or BULK). */
  busy: string | null;
  /** AI is on in Settings (the AI toggle hides every AI button, SPEC §7). */
  aiOn: boolean;
  /** "Fix all with AI" under way, or null. */
  progress: FixProgress | null;
  handlers: FormatHandlers;
  onRetry: () => void;
}

/** The sheet's content, hook-free (markup tests render it directly). */
export function FormatCheckBody({
  run,
  items,
  positionName,
  headingId,
  summaryId,
  busy,
  aiOn,
  progress,
  handlers,
  onRetry,
}: FormatCheckBodyProps) {
  if (run.phase === 'failed') {
    return (
      <div className="fc-body">
        <ErrorLine>{FORMAT_COPY.failed}</ErrorLine>
        <div className="fc-item__actions">
          <Button variant="secondary" onClick={onRetry}>
            {FORMAT_COPY.checkAgain}
          </Button>
        </div>
      </div>
    );
  }
  if (run.phase !== 'done') {
    return (
      <div className="fc-body">
        <div className="fc-progress">
          <Spinner inline size={20} />
          {/* Said by the sheet's live line; shown here. */}
          <p className="fc-progress__text" aria-hidden="true">
            {progressText(run)}
          </p>
        </div>
      </div>
    );
  }
  const tally = formatTally(items);
  const context = { aiOn, canWrite: run.canWrite };
  const offered = items.filter((item) => item.state.kind === 'todo').length;
  const plan = fixAllPlan(items, context);
  const fixAll = plan.tidy.length + plan.ai.length;
  const aiOffered = items.some((item) => {
    const offer = fixOffer(item, context);
    return offer === 'fix' || offer === 'anyway';
  });
  const locked = busy !== null;
  const tidies = tally.toTidy + tally.tidied > 0;
  const how = howLines({
    tidy: tidies,
    ai: aiOffered,
    held: items.some((item) => item.held || item.state.kind === 'held'),
  });
  return (
    <div className="fc-body">
      <p id={summaryId} className="fc-summary" tabIndex={-1}>
        <Icon icon={ListOrdered} size={20} className="fc-summary__icon" />
        <span>{formatSummaryText(run.checked, tally)}</span>
      </p>
      {!run.canWrite && (
        <div className="k-box fc-note">
          <Icon icon={Info} size={20} className="fc-note__icon" />
          <p className="fc-note__text">{FORMAT_COPY.readOnly}</p>
          <Button variant="secondary" onClick={onRetry}>
            {FORMAT_COPY.checkAgain}
          </Button>
        </div>
      )}
      {tidies && <p className="fc-layout">{FORMAT_COPY.layoutOnly}</p>}
      {how.length > 0 && <HowItWorks lines={how} />}
      {progress !== null ? (
        <div className="fc-run">
          <Spinner inline size={20} />
          {/* The live line says it; focus rests here while the run goes on. */}
          <p id={`${summaryId}-run`} className="fc-run__text" tabIndex={-1}>
            {FORMAT_COPY.fixingProgress(progress.done, progress.total)}
          </p>
          <Button variant="secondary" onClick={handlers.onStop}>
            {FORMAT_COPY.stop}
          </Button>
        </div>
      ) : (
        run.canWrite &&
        (offered > 1 || (plan.ai.length > 0 && fixAll > 1) || tally.tidied + tally.fixed > 1) && (
          <div className="fc-bulk">
            {offered > 1 && (
              <Button variant="secondary" disabled={locked} onClick={handlers.onTidyAll}>
                {FORMAT_COPY.tidyAll(offered)}
              </Button>
            )}
            {plan.ai.length > 0 && fixAll > 1 && (
              <Button variant="secondary" disabled={locked} onClick={handlers.onFixAll}>
                {FORMAT_COPY.fixAll(fixAll)}
              </Button>
            )}
            {tally.tidied + tally.fixed > 1 && (
              <Button variant="secondary" disabled={locked} onClick={handlers.onUndoAll}>
                {FORMAT_COPY.undoAll}
              </Button>
            )}
          </div>
        )
      )}
      {items.length === 0 ? (
        <EmptyState
          icon={ListOrdered}
          title={FORMAT_COPY.allGoodTitle}
          body={FORMAT_COPY.allGoodBody}
        />
      ) : (
        <ul className="fc-items">
          {items.map((item) => (
            <li key={item.key}>
              <FormatItemView
                item={item}
                positionName={positionName(item.positionId)}
                headingId={headingId(item.key)}
                canWrite={run.canWrite}
                aiOn={aiOn}
                locked={locked}
                handlers={handlers}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── The sheet ───────────────────────────────────────────────────────────────

/** Frames a focus move waits for its target to render. */
const FOCUS_RETRY_FRAMES = 30;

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

/** The live AI call and the tidy writer: what a fix needs to be asked and written. */
const LIVE_FIX: FixDeps = {
  ask: (body, signal) => apiAiFormat(body, signal),
  write: (targets) => tidyTechniques(targets),
};

/** The check itself: mounted while the sheet is open, so each opening runs it afresh. */
function FormatCheckRun({ onClose }: { onClose: () => void }) {
  const uid = useId();
  const navigate = useNavigate();
  const aiOn = useAiEnabled();
  const present = useIsPresent();
  const [attempt, setAttempt] = useState(0);
  const [run, setRun] = useState<FormatRunState>({ phase: 'syncing' });
  const [items, dispatch] = useReducer(formatItemsReducer, []);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const [progress, setProgress] = useState<FixProgress | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  /** The AI run in flight (one card, or Fix all): Stop, closing and AI off abort it. */
  const runRef = useRef<AbortController | null>(null);
  const headingId = (key: string): string => `${uid}-card-${key.replace(/[^a-z0-9_-]/giu, '-')}`;
  const summaryId = `${uid}-summary`;

  useEffect(() => {
    if (focusTarget === null) return undefined;
    return focusWhenThere(focusTarget.id);
  }, [focusTarget]);

  // A closing sheet stays mounted through its exit animation: a fix answered
  // then would be written with no Undo in reach, so the close stops it at once.
  useEffect(() => {
    if (!present || !aiOn) runRef.current?.abort();
  }, [present, aiOn]);
  useEffect(() => () => runRef.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void (async () => {
      try {
        // A tidy or a fix rewrites whole rows: only over a deck the last sync
        // brought (else this check only reads).
        const canWrite = await syncCompleted();
        if (signal.aborted) return;
        setRun({ phase: 'reading' });
        const db = getDb();
        const [techniques, positions, captures] = await Promise.all([
          db.techniques.toArray(),
          db.positions.toArray(),
          db.inbox_items.where('status').equals('proposed').toArray(),
        ]);
        if (signal.aborted) return;
        const livePositions = new Set(
          positions.filter((row) => row.deleted_at === null).map((row) => row.id),
        );
        const audit = auditDeck(techniques, livePositions);
        const held = heldByMerge(techniques, mergesInEffect());
        const inbox = heldByInbox(captures, positions, techniques);
        const next = formatItems(audit, held, inbox);
        setNames(new Map(positions.map((row) => [row.id, row.name] as const)));
        dispatch({ type: 'reset', items: next });
        setRun({ phase: 'done', checked: audit.checked, canWrite });
        setLive(formatSummaryText(audit.checked, formatTally(next)));
      } catch {
        if (!signal.aborted) {
          setRun({ phase: 'failed' });
          setLive(FORMAT_COPY.failed);
        }
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  const retry = (): void => {
    setRun({ phase: 'syncing' });
    setLive('');
    dispatch({ type: 'reset', items: [] });
    setAttempt((value) => value + 1);
  };

  /** Run one action at a time: busy while it runs, focus where it acted after. */
  const act = async (key: string, focusId: string, work: () => Promise<void>): Promise<void> => {
    if (busy !== null) return;
    setBusy(key);
    try {
      await work();
    } finally {
      setBusy(null);
      setFocusTarget({ id: focusId });
    }
  };

  /** A fix's outcome on its card; true when the card was fixed. */
  const settle = (key: string, outcome: FixOutcome): boolean => {
    switch (outcome.kind) {
      case 'fixed':
        dispatch({
          type: 'fixed',
          key,
          written: outcome.written,
          remaining: outcome.remaining,
          applied: outcome.applied,
        });
        return true;
      case 'failed':
        dispatch({ type: 'failed', keys: [key], error: outcome.error });
        return false;
      case 'stopped':
      case 'signed-out':
        dispatch({ type: 'fixing', keys: [key], on: false });
        return false;
    }
  };

  const handlers: FormatHandlers = {
    onTidy: (item) =>
      void act(item.key, headingId(item.key), async () => {
        if (item.tidy === null) return;
        try {
          const result = await tidyTechniques([
            { id: item.key, readAt: item.readAt, before: item.before, after: item.tidy },
          ]);
          if (result.done.length > 0) {
            dispatch({ type: 'tidied', snapshots: result.done });
            setLive(FORMAT_COPY.announceTidied(1));
            haptic('success');
          } else {
            dispatch({ type: 'failed', keys: [item.key], error: 'tidy' });
          }
        } catch {
          dispatch({ type: 'failed', keys: [item.key], error: 'tidy' });
        }
      }),
    onUndo: (item) =>
      void act(item.key, headingId(item.key), async () => {
        if (item.state.kind !== 'tidied' && item.state.kind !== 'fixed') return;
        const fixed = item.state.kind === 'fixed';
        try {
          const result = await undoTidies([item.state.snapshot]);
          if (result.done.length > 0) {
            dispatch({
              type: 'undone',
              restored: result.done.map((done) => ({ key: done.id, readAt: done.at })),
            });
            setLive(fixed ? FORMAT_COPY.announceFixUndone : FORMAT_COPY.announceUndone(1));
          } else {
            dispatch({ type: 'failed', keys: [item.key], error: 'undo' });
          }
        } catch {
          dispatch({ type: 'failed', keys: [item.key], error: 'undo' });
        }
      }),
    onEdit: (item) => {
      // A route pushed over the open sheet: its history entry is skipped
      // later (kit Sheet), then the sheet closes over the editor.
      navigate(techniqueEditPath(item.positionId, item.key));
      onClose();
    },
    onTidyAll: () =>
      void act(BULK, summaryId, async () => {
        const offered = items.filter(
          (item): item is FormatItem & { tidy: string } =>
            item.state.kind === 'todo' && item.tidy !== null,
        );
        try {
          const result = await tidyTechniques(
            offered.map((item) => ({
              id: item.key,
              readAt: item.readAt,
              before: item.before,
              after: item.tidy,
            })),
          );
          dispatch({ type: 'tidied', snapshots: result.done });
          if (result.refused.length > 0) {
            dispatch({
              type: 'failed',
              keys: result.refused.map((refusal) => refusal.id),
              error: 'tidy',
            });
          }
          setLive(FORMAT_COPY.announceTidied(result.done.length));
          if (result.done.length > 0) haptic('success');
        } catch {
          dispatch({ type: 'failed', keys: offered.map((item) => item.key), error: 'tidy' });
        }
      }),
    onUndoAll: () =>
      void act(BULK, summaryId, async () => {
        const snapshots = items.flatMap((item) =>
          item.state.kind === 'tidied' || item.state.kind === 'fixed' ? [item.state.snapshot] : [],
        );
        const anyFix = items.some((item) => item.state.kind === 'fixed');
        try {
          const result = await undoTidies(snapshots);
          dispatch({
            type: 'undone',
            restored: result.done.map((done) => ({ key: done.id, readAt: done.at })),
          });
          if (result.refused.length > 0) {
            dispatch({
              type: 'failed',
              keys: result.refused.map((refusal) => refusal.id),
              error: 'undo',
            });
          }
          setLive(
            anyFix
              ? FORMAT_COPY.announceChangesUndone(result.done.length)
              : FORMAT_COPY.announceUndone(result.done.length),
          );
        } catch {
          dispatch({ type: 'failed', keys: snapshots.map((s) => s.id), error: 'undo' });
        }
      }),
    onFix: (item) =>
      void act(item.key, headingId(item.key), async () => {
        const controller = new AbortController();
        runRef.current = controller;
        // Every button waits while the AI works: focus rests on the card.
        setFocusTarget({ id: headingId(item.key) });
        dispatch({ type: 'fixing', keys: [item.key], on: true });
        setLive(FORMAT_COPY.announceFixing(item.name));
        try {
          const outcome = await fixCard(item, LIVE_FIX, controller.signal);
          if (settle(item.key, outcome)) {
            setLive(FORMAT_COPY.announceFixed(1));
            haptic('success');
          }
        } finally {
          if (runRef.current === controller) runRef.current = null;
        }
      }),
    onFixAll: () =>
      void act(BULK, summaryId, async () => {
        // The only read of `items`: after an await, counters and setters only.
        const plan = fixAllPlan(items, { aiOn, canWrite: run.phase === 'done' && run.canWrite });
        const total = plan.tidy.length + plan.ai.length;
        const controller = new AbortController();
        runRef.current = controller;
        let done = 0;
        let tidied = 0;
        let fixed = 0;
        let notFixed = 0;
        setProgress({ done, total });
        setFocusTarget({ id: `${summaryId}-run` });
        setLive(FORMAT_COPY.fixingProgress(done, total));
        try {
          if (plan.tidy.length > 0) {
            try {
              const result = await tidyTechniques(
                plan.tidy.map((item) => ({
                  id: item.key,
                  readAt: item.readAt,
                  before: item.before,
                  after: item.tidy ?? item.before,
                })),
              );
              dispatch({ type: 'tidied', snapshots: result.done });
              if (result.refused.length > 0) {
                dispatch({
                  type: 'failed',
                  keys: result.refused.map((refusal) => refusal.id),
                  error: 'tidy',
                });
              }
              tidied = result.done.length;
            } catch {
              dispatch({ type: 'failed', keys: plan.tidy.map((item) => item.key), error: 'tidy' });
            }
            done += plan.tidy.length;
            setProgress({ done, total });
          }
          await runPool(
            plan.ai,
            FIX_LANES,
            async (item) => {
              dispatch({ type: 'fixing', keys: [item.key], on: true });
              const outcome = await fixCard(item, LIVE_FIX, controller.signal);
              settle(item.key, outcome);
              if (outcome.kind === 'stopped') return;
              // Signed out: the shell asks for the password; the rest waits.
              if (outcome.kind === 'signed-out') controller.abort();
              else if (outcome.kind === 'fixed') fixed += 1;
              else notFixed += 1;
              done += 1;
              setProgress({ done, total });
              setLive(FORMAT_COPY.fixingProgress(done, total));
            },
            controller.signal,
          );
          if (fixed > 0) haptic('success');
          setLive(
            controller.signal.aborted
              ? FORMAT_COPY.fixAllStopped(fixed, total - done)
              : FORMAT_COPY.fixAllDone(tidied, fixed, notFixed),
          );
        } finally {
          setProgress(null);
          if (runRef.current === controller) runRef.current = null;
        }
      }),
    onStop: () => runRef.current?.abort(),
  };

  const statusLine = run.phase === 'done' || run.phase === 'failed' ? live : progressText(run);

  return (
    <>
      <p className="k-visually-hidden" role="status" aria-atomic="true">
        {statusLine}
      </p>
      <FormatCheckBody
        run={run}
        items={items}
        positionName={(id) => names.get(id) ?? id}
        headingId={headingId}
        summaryId={summaryId}
        busy={busy}
        aiOn={aiOn}
        progress={progress}
        handlers={handlers}
        onRetry={retry}
      />
    </>
  );
}

export interface FormatCheckSheetProps {
  open: boolean;
  onClose: () => void;
}

export function FormatCheckSheet({ open, onClose }: FormatCheckSheetProps): ReactNode {
  return (
    <Sheet
      open={open}
      onClose={() => onClose()}
      title={FORMAT_COPY.title}
      initialSnap="full"
      draggable={false}
      historyKey="format-check"
    >
      <FormatCheckRun onClose={onClose} />
    </Sheet>
  );
}

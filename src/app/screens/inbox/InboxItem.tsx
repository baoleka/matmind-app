/**
 * One note of the Inbox (SPEC §7 Inbox), from what you wrote to what it
 * becomes: the note and "Structure with AI" under the thumb; the AI's proposal
 * to check (MergePreview) and Apply; the ideas to tag the new cards with
 * (ConceptSuggest). Without a connection, or without the AI, the note can
 * always be turned into a card by hand ("Convert manually").
 *
 * A filed or discarded note opens on its text; a discarded one can come back.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { isReviewCard } from '../../../shared/reviewCard';
import type { InboxItemRow, PositionRow, TechniqueRow } from '../../../shared/types';
import { getDb } from '../../db/dexie';
import { updateInboxItem, writePosition, writeTechnique } from '../../db/repo';
import { syncBeforeAi } from '../../sync/syncBeforeAi';
import { useOnline } from '../../ui/hooks/useOnline';
import { Button } from '../../ui/kit/Button';
import { Callout } from '../../ui/kit/Callout';
import { Card } from '../../ui/kit/Card';
import { Dock } from '../../ui/kit/Dock';
import { OfflineNote } from '../../ui/kit/OfflineNote';
import { Screen } from '../../ui/kit/Screen';
import { Spinner } from '../../ui/kit/Spinner';
import { toast } from '../../ui/kit/Toast';
import { DEDUP_COPY } from '../dedup/dedupCopy';
import { checkSummaryText } from '../dedup/DedupParts';
import { usePositionOptions } from '../library/libraryData';
import { useAiEnabled } from '../settings/settingsStore';
import { ConceptSuggest, type CreatedTechniqueRef } from './ConceptSuggest';
import { discardNote, restoreNote } from './inboxActions';
import { INBOX_COPY } from './inboxCopy';
import {
  buildApplyPlan,
  countAccepted,
  decideEntry,
  manualConvertPrefill,
  noteMeta,
  parseProposal,
  planTotals,
  updateEntryInPlan,
  type EntryChoice,
  type MergeEntryDraft,
  type MergePlan,
  type TechniqueEditorPrefill,
} from './inboxLogic';
import { dropAnswers, keepAnswers, openPreview, planKey } from './keptAnswers';
import { MergePreview } from './MergePreview';
import { readNote, useNoteRead, type ReadFailure } from './noteReads';

interface LocalContent {
  positions: PositionRow[];
  techniques: TechniqueRow[];
}

function useLocalContent(): LocalContent | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [positions, techniques] = await Promise.all([
      db.positions.toArray(),
      db.techniques.toArray(),
    ]);
    return { positions, techniques };
  }, []);
}

/** Why the AI gave nothing, in words: it stays on the note until you try again. */
type AiFailure = { title: string; body: string };

function aiFailure(why: ReadFailure): AiFailure {
  if (why === 'refusal') return INBOX_COPY.aiRefusal;
  return why === 'cut-off' ? INBOX_COPY.aiCutOff : INBOX_COPY.aiFailed;
}

// ─── A note that is filed or discarded ───────────────────────────────────────

function ClosedNote({ item, onBack }: { item: InboxItemRow; onBack: () => void }) {
  const filed = item.status === 'merged';
  const [now] = useState(() => Date.now());
  return (
    <Screen
      title={filed ? INBOX_COPY.filedTitle : INBOX_COPY.discardedTitle}
      subtitle={noteMeta(item, now)}
      back={{ onBack, label: INBOX_COPY.back }}
    >
      {filed && <p className="ib-summary">{INBOX_COPY.filed}</p>}
      <Card>
        <p className="ib-raw">{item.raw_text}</p>
      </Card>
      <Dock>
        {filed ? (
          <Button full size="lg" onClick={onBack}>
            {INBOX_COPY.back}
          </Button>
        ) : (
          <Button full size="lg" onClick={() => void restoreNote(item.id)}>
            {INBOX_COPY.restore}
          </Button>
        )}
      </Dock>
    </Screen>
  );
}

// ─── A note to file ──────────────────────────────────────────────────────────

export function InboxItem({ item, onBack }: { item: InboxItemRow; onBack: () => void }) {
  const navigate = useNavigate();
  const online = useOnline();
  const aiEnabled = useAiEnabled();
  const content = useLocalContent();
  // The technique editor's position list (same query, same order).
  const positions = usePositionOptions();
  const [now] = useState(() => Date.now());
  const [plan, setPlan] = useState<MergePlan | null>(null);
  const planKeyRef = useRef<string | null>(null);
  // The plan as last rendered: Apply reads it after its sync (up to
  // SYNC_BEFORE_AI_MS), so an edit made meanwhile is applied, not dropped.
  const latestPlanRef = useRef<MergePlan | null>(null);
  // The note it is of, and the preview before anything was done on it: what you
  // do on it is kept against those (keptAnswers.ts), for when you come back.
  const openedRef = useRef<{ item: InboxItemRow; built: MergePlan } | null>(null);
  useEffect(() => {
    latestPlanRef.current = plan;
    const opened = openedRef.current;
    if (plan !== null && opened !== null) keepAnswers(opened.item, { built: opened.built, plan });
  }, [plan]);
  const read = useNoteRead(item.id);
  const structuring = read?.status === 'reading';
  const failure = read?.status === 'failed' ? aiFailure(read.why) : null;
  const [applying, setApplying] = useState(false);
  const [created, setCreated] = useState<CreatedTechniqueRef[] | null>(null);
  // Filed or discarded from here: the page stays as it is until the list
  // takes its place, instead of turning into a closed note on its way out.
  const [leaving, setLeaving] = useState(false);
  // Parsed once per stored proposal, not on every edit's re-render.
  const proposal = useMemo(() => parseProposal(item.proposal_json), [item.proposal_json]);

  // Build the editable plan once per (item, proposal) — live data updates
  // must not clobber in-progress edits. Keyed on the FULL proposal_json (a
  // re-structure can change content without changing length), plus item.id.
  // What you answered before you left the note is answered again.
  useEffect(() => {
    if (content === undefined || proposal === null) return;
    const key = planKey(item);
    if (planKeyRef.current === key) return;
    planKeyRef.current = key;
    const opened = openPreview(item, proposal, content.positions, content.techniques);
    openedRef.current = { item, built: opened.built };
    setPlan(opened.plan);
  }, [item, proposal, content]);

  // The dedup check's counts (summary line, Apply gate) follow the live rows:
  // a card that arrives from the other device can make a name repeat.
  const totals = useMemo(
    () =>
      plan !== null && content !== undefined
        ? planTotals(plan, content.positions, content.techniques)
        : undefined,
    [plan, content],
  );
  const cardCount = useMemo(() => {
    if (content === undefined) return 0;
    const livePositions = new Set(
      content.positions.filter((row) => row.deleted_at === null).map((row) => row.id),
    );
    return content.techniques.filter(
      (row) => row.deleted_at === null && livePositions.has(row.position_id) && isReviewCard(row),
    ).length;
  }, [content]);

  // What the AI found is said when it lands: the note's page becomes the
  // preview, and whoever waited heard nothing. Once; the answers have a line.
  const [waiting, setWaiting] = useState(false);
  const [found, setFound] = useState('');
  if (structuring && !waiting) setWaiting(true);
  if (waiting && !structuring && plan !== null && totals !== undefined) {
    setWaiting(false);
    setFound(checkSummaryText(cardCount, totals));
  }
  // First in each of the note's pages, so it is one line from one to the next.
  const heard = (
    <p className="k-visually-hidden" role="status">
      {found}
    </p>
  );

  const back = { onBack, label: INBOX_COPY.back };

  if (created !== null) {
    return (
      <Screen title={INBOX_COPY.appliedTitle} back={back}>
        <ConceptSuggest created={created} onDone={onBack} />
      </Screen>
    );
  }
  if (!leaving && (item.status === 'merged' || item.status === 'discarded')) {
    return <ClosedNote item={item} onBack={onBack} />;
  }

  const convertManually = (): void => {
    const prefill = manualConvertPrefill(item.raw_text);
    const state: { techniqueEditorPrefill: TechniqueEditorPrefill } = {
      techniqueEditorPrefill: { ...prefill, inboxItemId: item.id },
    };
    void navigate('/library', { state });
  };

  const discard = async (): Promise<void> => {
    setLeaving(true);
    if (await discardNote(item.id)) onBack();
    else setLeaving(false);
  };

  const applyChanges = async (): Promise<void> => {
    if (plan === null || applying || countAccepted(plan) === 0) return;
    if (totals !== undefined && (totals.questions > 0 || totals.renameNeeded.length > 0)) return;
    // The plan on screen: a re-structure pulled during the sync rebuilds it.
    const shownKey = planKeyRef.current;
    setApplying(true);
    try {
      // Cards another device created since the preview reach the mirror
      // first, so the apply guard sees them (bounded, best effort).
      await syncBeforeAi();
      const db = getDb();
      if (planKeyRef.current !== shownKey) {
        toast(DEDUP_COPY.applyRestructured);
        return;
      }
      // The plan with any edit made during the sync, held to the gate again
      // against the rows as they are now (the sync can bring a card a kept
      // name repeats): the gate line then says what to do, and a toast says so.
      const current = latestPlanRef.current ?? plan;
      const [syncedPositions, syncedTechniques] = await Promise.all([
        db.positions.toArray(),
        db.techniques.toArray(),
      ]);
      const gate = planTotals(current, syncedPositions, syncedTechniques);
      if (countAccepted(current) === 0 || gate.questions > 0 || gate.renameNeeded.length > 0) {
        toast(DEDUP_COPY.applyHeld);
        return;
      }
      const newRefs: CreatedTechniqueRef[] = [];
      let appliedCount = 0;
      let mergedCount = 0;
      let guarded: string[] = [];
      let keptApart: [string, string][] = [];
      setLeaving(true);
      // ONE rw transaction spanning the union of every table the repo
      // helpers touch (each opens a nested subset scope — Dexie reuses the
      // outer transaction). A mid-apply failure rolls EVERYTHING back, so
      // "try again" re-derives ids against pristine content instead of
      // minting _2-suffixed duplicates from a half-applied plan.
      await db.transaction(
        'rw',
        [db.positions, db.techniques, db.srs_state, db.inbox_items, db.outbox],
        async () => {
          // Re-resolve the plan against the rows as they exist NOW, inside
          // the transaction: buildApplyPlan bases appended/updated notes on
          // the LIVE notes_md (concurrent remote edits are chained onto, not
          // clobbered) and re-derives collision-safe ids.
          const [livePositions, liveTechniques] = await Promise.all([
            db.positions.toArray(),
            db.techniques.toArray(),
          ]);
          const applyPlan = buildApplyPlan(current, livePositions, liveTechniques);
          appliedCount = applyPlan.acceptedCount;
          mergedCount = applyPlan.merged.length;
          guarded = applyPlan.guarded;
          keptApart = applyPlan.keptApart;
          // Order matters: new positions first, then techniques
          // (writeTechnique creates the default srs_state row for new ones — §3).
          for (const position of applyPlan.positions) {
            await writePosition(position);
          }
          for (const write of applyPlan.techniques) {
            const { isNew, ...input } = write;
            await writeTechnique(input);
            if (isNew) {
              newRefs.push({
                id: write.id,
                name: write.name,
                notesMd: write.notes_md,
                trigger: write.trigger,
              });
            }
          }
          await updateInboxItem(item.id, { status: 'merged' });
        },
      );
      const guardedLine =
        guarded.length === 0
          ? ''
          : ` ${guarded.length === 1 ? DEDUP_COPY.guardedOne(guarded[0] ?? '') : DEDUP_COPY.guardedMany(guarded.length)}`;
      toast(`${DEDUP_COPY.applied(appliedCount, mergedCount)}${guardedLine}`, { kind: 'success' });
      dropAnswers(item.id);
      // "Keep both" answers: the deck check never asks about these pairs
      // (best effort, after the apply; the deck check's code loads with it).
      if (keptApart.length > 0) {
        void import('../dedup/deckApi')
          .then(({ apiPatchKeepPairs }) => apiPatchKeepPairs({ add: keptApart }))
          .catch(() => undefined);
      }
      if (newRefs.length > 0 && online && aiEnabled) {
        setCreated(newRefs); // optional per-new-entry concept suggestions
      } else {
        onBack();
      }
    } catch {
      setLeaving(false);
      toast(INBOX_COPY.applyFailed, { kind: 'error' });
    } finally {
      setApplying(false);
    }
  };

  // A stored proposal whose editable plan is not built yet (the effect above
  // waits for the local content query), or the positions its Details list: a
  // spinner, never the ways of a note the AI has not read, which would flash.
  if (proposal !== null && (plan === null || positions === undefined)) {
    return (
      <Screen title={INBOX_COPY.itemTitle} subtitle={noteMeta(item, now)} back={back}>
        {heard}
        <Spinner />
      </Screen>
    );
  }

  if (plan !== null) {
    const patchEntry = (key: string, patch: Partial<MergeEntryDraft>): void =>
      setPlan((current) => (current === null ? current : updateEntryInPlan(current, key, patch)));
    // An answer to a question, or a "Goes to" pick: the plan it makes is
    // returned too, so the preview can move focus to what comes next.
    const chooseEntry = (key: string, choice: EntryChoice) => {
      const techniques = content?.techniques ?? [];
      const next = decideEntry(plan, key, choice, techniques);
      setPlan(next);
      return { plan: next, totals: planTotals(next, content?.positions ?? [], techniques) };
    };
    return (
      <Screen title={INBOX_COPY.itemTitle} subtitle={noteMeta(item, now)} back={back}>
        {heard}
        <MergePreview
          item={item}
          plan={plan}
          positions={positions ?? []}
          applying={applying}
          onPatchEntry={patchEntry}
          onApply={() => void applyChanges()}
          onConvertManually={convertManually}
          onDiscard={() => void discard()}
          totals={totals}
          cards={cardCount}
          onChooseEntry={chooseEntry}
        />
      </Screen>
    );
  }

  return (
    <Screen title={INBOX_COPY.itemTitle} subtitle={noteMeta(item, now)} back={back}>
      {heard}
      <Card>
        <p className="ib-raw">{item.raw_text}</p>
      </Card>
      <div className="ib-ways">
        {aiEnabled && (
          <Button variant="secondary" onClick={convertManually}>
            {INBOX_COPY.convert}
          </Button>
        )}
        <Button variant="ghost" onClick={() => void discard()}>
          {INBOX_COPY.discard}
        </Button>
      </div>
      <Dock>
        {aiEnabled ? (
          <>
            {failure !== null && (
              <Callout tone="danger" title={failure.title} role="alert">
                <p>{failure.body}</p>
              </Callout>
            )}
            {!online && <OfflineNote>{INBOX_COPY.structureOffline}</OfflineNote>}
            <div className="ib-structure">
              {/* Always mounted, so the line is announced when it fills. */}
              <p className="ib-quiet" role="status">
                {structuring ? DEDUP_COPY.structuring(cardCount) : ''}
              </p>
              <Button
                full
                size="lg"
                loading={structuring}
                disabled={!online}
                // The live item updates and the effect above builds the plan.
                onClick={() => void readNote(item)}
              >
                {INBOX_COPY.structure}
              </Button>
            </div>
          </>
        ) : (
          <Button full size="lg" onClick={convertManually}>
            {INBOX_COPY.convert}
          </Button>
        )}
      </Dock>
    </Screen>
  );
}

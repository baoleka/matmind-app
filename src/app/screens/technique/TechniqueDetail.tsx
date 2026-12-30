/**
 * [F6b] Technique detail content (SPEC §7) — shared by the graph's sheet /
 * side panel (TechniqueSheetBody) and the standalone /technique/* route.
 *
 * The head is the kit SheetHeader: a quiet line (the category's bullet, the
 * position, the type) with Copy link at its end, the NAME on the full width,
 * then its facts — mastery in words, the A-game star — and what you can do
 * with it as an ActionBar (each action an icon over its word; Edit always
 * ends it). Its When and its Cue follow. Then Steps / Why / Flow / Video.
 *
 * A reference page (`type = 'reference'`, shared/reviewCard.ts) is not a
 * review card: its header shows no mastery, no SRS words, no priority and no
 * When (the neutral book bullet and "Not a review card" instead, like its
 * Library row; the fields keep their values for a switch back), no Rehearse,
 * and its Steps tab is not gradeable — no self-test, no GradeRow;
 * `startSelfTest` still opens the Steps tab, whose notes then show in the
 * clear (StepsTab ignores it). Copy link shares the graph only for a
 * technique the map shows (`shareLink`), else the technique's own page.
 *
 * Headings (Phase 5 P5-T4, axe `page-has-heading-one` / `heading-order`): on
 * the route (`context="page"`) the technique name IS the page heading, an h1
 * (its PageHeader is only a crumb), and the notes subheads are h2; in a
 * sheet or the side panel it stays an h2 under the host, the subheads h3.
 */
import { lazy, Suspense, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isOnMap } from '../../../shared/graph';
import { isReviewCard } from '../../../shared/reviewCard';
import { techClassOf } from '../../../shared/rules/techClass';
import { drillHrefs, hasTrigger } from '../../../shared/situation';
import { masteryLevel, masteryLine, masteryProgress } from '../../../shared/srs';
import type { PositionRow, TechniqueRow } from '../../../shared/types';
import { getDb } from '../../db/dexie';
import {
  useConcepts,
  useSiblings,
  useTechnique,
  type TechniqueDetail as TechniqueDetailData,
} from '../../db/repo';
import { Pencil, Play, Share2, Waypoints, X } from '../../ui/icons';
import { useWallClock } from '../../ui/useWallClock';
import { ActionBar, type ActionBarSlot, type ActionItem } from '../../ui/kit/ActionBar';
import { PriorityBadge } from '../../ui/kit/Badge';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Cue } from '../../ui/kit/Cue';
import { IconButton } from '../../ui/kit/IconButton';
import { MasteryGlyph } from '../../ui/kit/MasteryGlyph';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SheetHeader } from '../../ui/kit/SheetHeader';
import { Situation } from '../../ui/kit/Situation';
import { toast } from '../../ui/kit/Toast';
import { FlowTab } from './FlowTab';
import { StepsTab } from './StepsTab';
import { VideoTab } from './VideoTab';
import {
  buildFlowModel,
  DEFAULT_TECHNIQUE_TYPE,
  filterVisibleSiblings,
  graphLink,
  notesTone,
  REFERENCE_SRS_LABEL,
  shareLink,
  shareTechniqueLink,
  srsLabel,
  typeLabel,
  TECHNIQUE_TABS,
  type TechniqueNavTarget,
  type TechniqueTab,
} from './techniqueLogic';
import { WhyTab } from './WhyTab';
import './technique.css';

/** The competition line (SPEC §7 "Rules"): its own chunk, loaded only for a name that maps to a rule. */
const CompetitionLine = lazy(() => import('../rules/CompetitionLine'));

// ─── Data (Dexie live queries, offline-first) ────────────────────────────────

export interface TechniqueDetailModel {
  /** undefined = loading, null = not found / tombstoned. */
  detail: TechniqueDetailData | null | undefined;
  siblings: ReturnType<typeof useSiblings>;
  positionsById: ReadonlyMap<string, PositionRow>;
}

/** Live data for one technique — shared by both hosts. */
export function useTechniqueDetailModel(techniqueId: string): TechniqueDetailModel {
  // The wall clock: its status line ("Due") follows the time.
  const detail = useTechnique(techniqueId, useWallClock().toISOString());
  const siblings = useSiblings(techniqueId);
  const positions = useLiveQuery(async () => {
    const rows = await getDb().positions.toArray();
    return rows.filter((row) => row.deleted_at === null);
  }, []);
  const positionsById = useMemo(
    () => new Map((positions ?? []).map((row) => [row.id, row] as const)),
    [positions],
  );
  return { detail, siblings, positionsById };
}

// ─── View ────────────────────────────────────────────────────────────────────

export interface TechniqueDetailViewProps {
  detail: TechniqueDetailData;
  siblings: readonly TechniqueRow[];
  positionsById: ReadonlyMap<string, PositionRow>;
  /** Host-visible technique ids — the Flow tab hides siblings outside it. */
  visibleSiblingIds?: ReadonlySet<string>;
  /** 'sheet' names the position and shows the close button; a 'page' has its own crumb and back. */
  context: 'sheet' | 'page';
  onNavigate: (target: TechniqueNavTarget) => void;
  onEdit: () => void;
  onClose?: () => void;
  /** The tab shown first (read at mount; default Steps). */
  initialTab?: TechniqueTab;
  /** Another tab was opened (the page keeps it for Back). */
  onTab?: (tab: TechniqueTab) => void;
  /**
   * Open on the Steps tab IN its self-test, every block veiled (read at
   * mount; the route's `?test=1`). Leaving the Steps tab consumes it: coming
   * back shows the notes as usual.
   */
  startSelfTest?: boolean;
  /** The Steps tab recorded a self-test grade (StepsTab `onGraded`): the route drops `?test=1`. */
  onSelfTestGraded?: () => void;
  /**
   * The header's actions. Default (the page's): Rehearse (a review card), See
   * on the map (a card the map shows), Edit. A host with its own actions gets
   * the bar with Edit alone, as its fallback, and Edit's entry to end its own
   * with: the graph IS the map, and its Rehearse runs the chain from here.
   */
  actionBar?: ActionBarSlot;
}

export function TechniqueDetailView({
  detail,
  siblings,
  positionsById,
  visibleSiblingIds,
  context,
  onNavigate,
  onEdit,
  onClose,
  initialTab = 'steps',
  onTab,
  startSelfTest = false,
  onSelfTestGraded,
  actionBar,
}: TechniqueDetailViewProps) {
  const { technique, position, srs, status, concepts } = detail;
  // Read on every render: a page made a reference elsewhere drops its test at once.
  const gradeable = isReviewCard(technique);
  // Its competition rule, from its name (synchronous and tiny; the verdicts load lazily).
  const ruleClass = techClassOf(technique.name, technique.type);
  const [tab, setTab] = useState<TechniqueTab>(startSelfTest ? 'steps' : initialTab);
  const [selfTestPending, setSelfTestPending] = useState(startSelfTest);
  const nowIso = useWallClock().toISOString();
  const inWords = srsLabel(status, srs, nowIso);
  // P12 (Phase 5 spec §7): display only, beside the srsLabel words.
  const mastery = masteryProgress(srs);
  const cue = technique.cue?.trim() ?? '';
  const allConcepts = useConcepts();

  // Legacy parity (§7 Why, §15 "universal fundamentals"): concepts.yaml maps
  // only SPECIFIC concepts per technique, and legacy build.py appended every
  // universal concept to every node at build time — so the Why tab always
  // shows the collapsed fundamentals accordion. The union lives here (display
  // only), NOT in useTechnique: the editor uses detail.concepts as the tag
  // state and must keep seeing real links only.
  const whyConcepts = useMemo(() => {
    const tagged = new Set(concepts.map((c) => c.id));
    const universals = (allConcepts ?? []).filter((c) => c.universal === 1 && !tagged.has(c.id));
    return [...concepts, ...universals];
  }, [concepts, allConcepts]);

  // Same visibility rule as the swipe ring: the Flow tab navigates through
  // the identical onNavigate path, so siblings the host can't show are hidden.
  const flowModel = useMemo(
    () =>
      buildFlowModel(
        technique,
        position,
        filterVisibleSiblings(siblings, technique.id, visibleSiblingIds),
        positionsById,
      ),
    [technique, position, siblings, visibleSiblingIds, positionsById],
  );

  const share = async (): Promise<void> => {
    const url = shareLink(
      technique,
      position,
      typeof window !== 'undefined' ? window.location.origin : '',
    );
    const outcome = await shareTechniqueLink(technique.name, url);
    if (outcome === 'copied') toast('Link copied', { kind: 'success' });
    else if (outcome === 'failed') toast('Could not copy the link', { kind: 'error' });
  };

  const own: ActionItem[] = [];
  if (gradeable) {
    own.push({
      label: 'Rehearse',
      icon: Play,
      to: drillHrefs(technique.id).rehearseHref,
      ariaLabel: `Rehearse ${technique.name}`,
    });
  }
  if (isOnMap(technique, position)) {
    own.push({
      label: 'See on the map',
      icon: Waypoints,
      to: graphLink(technique.id),
    });
  }
  const edit: ActionItem = {
    label: 'Edit',
    icon: Pencil,
    onClick: onEdit,
    ariaLabel: 'Edit technique',
  };
  const barLabel = `Actions for ${technique.name}`;

  return (
    <div className="t-detail">
      {/* SheetHeader is a div, not <header>: the detail renders in a page, a
          sheet and the desktop panel, and a <header> with no <main> or
          sectioning ancestor is a banner landmark (axe's
          landmark-banner-is-top-level fired on it inside the graph sheet's
          region). */}
      <SheetHeader
        as={context === 'page' ? 'h1' : 'h2'}
        title={technique.name}
        path={
          <>
            <CategoryAvatar type={technique.type ?? DEFAULT_TECHNIQUE_TYPE} size={28} />
            {context === 'sheet' ? `${position.name} · ` : ''}
            {typeLabel(technique)}
          </>
        }
        tools={
          <>
            <IconButton icon={Share2} label="Copy link" onClick={() => void share()} />
            {context === 'sheet' && onClose !== undefined && (
              <IconButton icon={X} label="Close" onClick={onClose} />
            )}
          </>
        }
        meta={
          gradeable ? (
            <>
              <span className="t-srs">
                <MasteryGlyph status={status} level={masteryLevel(srs)} pulse />
                <strong>{inWords.word}</strong> {inWords.detail}
              </span>
              {status !== 'new' && !mastery.met && <span>{masteryLine(mastery)}</span>}
              <PriorityBadge priority={technique.priority} size="md" />
            </>
          ) : (
            <span className="t-srs">{REFERENCE_SRS_LABEL}</span>
          )
        }
      >
        {actionBar !== undefined ? (
          actionBar(<ActionBar label={barLabel} actions={[edit]} />, edit, barLabel)
        ) : (
          <ActionBar label={barLabel} actions={[...own, edit]} />
        )}
        {/* A blank (whitespace-only) trigger is no trigger (`hasTrigger`): Review asks by name. */}
        {gradeable && hasTrigger(technique) && <Situation>{technique.trigger?.trim()}</Situation>}
        {cue !== '' && <Cue>{cue}</Cue>}
      </SheetHeader>

      <SegmentedControl
        options={TECHNIQUE_TABS}
        value={tab}
        onChange={(next) => {
          setTab(next);
          setSelfTestPending(false);
          onTab?.(next);
        }}
        ariaLabel="Technique detail tabs"
      />

      <div className="t-tabbody">
        {tab === 'steps' && (
          <StepsTab
            techniqueId={technique.id}
            notesMd={technique.notes_md}
            trigger={technique.trigger}
            cue={technique.cue}
            srs={srs}
            gradeable={gradeable}
            startTesting={selfTestPending}
            subheadLevel={context === 'page' ? 2 : 3}
            tone={notesTone(technique)}
            onGraded={onSelfTestGraded}
          />
        )}
        {tab === 'why' && <WhyTab concepts={whyConcepts} onNavigate={onNavigate} />}
        {tab === 'flow' && <FlowTab model={flowModel} onNavigate={onNavigate} />}
        {tab === 'video' && <VideoTab techniqueId={technique.id} />}
      </div>

      {ruleClass !== null && (
        <div className="t-competition">
          <Suspense fallback={<div className="t-competition__placeholder" aria-hidden="true" />}>
            <CompetitionLine tech={ruleClass} giOnly={technique.gi_only === 1} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

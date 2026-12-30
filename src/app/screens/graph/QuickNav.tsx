/**
 * The map's lists (F6a, SPEC §7; Phase 2 spec §3.11, REQ-gaps-*,
 * REQ-tonight-*) — every way to a technique that is not looking for it on the
 * map: Due / Weak / New / A-Game / No-Gi / All (by position) / Gaps / Tonight,
 * all eight in sight at once.
 *
 * A phone has them in a sheet over the map (`ListsSheet`), a desktop in its side
 * panel (`ListsPanel`), where they also stand while nothing is in hand. Loaded
 * with their first opening, or with a desktop's map.
 *
 * They own no graph state. The tab lives in the store (`quickNavTab`, so
 * `?nav=tonight` can open it) and every row is one reducer action through the
 * props: tap → open it (or the end the map waits for: dock.ts `openOrPick`),
 * long-press → `focus/set` (plan §4.5: a list row is a node too), Tonight's
 * "Rehearse chain" → `tour/start`.
 *
 * - Gaps (`learn/gaps.ts`, REQ-gaps-2): three groups, always all three, each
 *   headed with its count — positions with no technique (implicit leads-to
 *   targets flagged "not in library"), techniques with no leads-to
 *   (submissions excluded), A-game never reviewed. An empty group says so in
 *   its own line (a passed check is information too), and the Gaps tab
 *   carries a neutral count badge while any gap is left.
 * - Tonight (`learn/tonight.ts`, REQ-tonight-1/2): Today's own suggestion as
 *   "Tonight's drill" — name, ★ A-game / ! due badges, position, ease,
 *   "When …" — with Go and the chain that rehearses it (`drillRoute`: its
 *   own step first, then on to an A-game finish; hidden while none can start);
 *   with nothing to suggest, the card links to Capture. Then
 *   "This week's theme" — the weekly theme's positions (owner decision
 *   2026-10-08; owner decision O1: never Phase 3's "What's fading" list).
 * - Recall mode: a technique the learner has not revealed reads "Hidden
 *   technique" in every list (spec §3.6 "Gaps rows masked"): a list must not
 *   answer the question the map is asking.
 */
import { useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { haptic } from '../../pwa/haptics';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { useWallClock } from '../../ui/useWallClock';
import { X } from '../../ui/icons';
import { Badge, PriorityBadge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { IconButton } from '../../ui/kit/IconButton';
import { MasteryGlyph } from '../../ui/kit/MasteryGlyph';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Sheet, type SheetSnap } from '../../ui/kit/Sheet';
import { toast } from '../../ui/kit/Toast';
import { useFocusAreas, useRehearseSuggestion } from '../today/todayHooks';
import { isTrainingDay } from '../today/todayLogic';
import { dockOf, openOrPick, type DockKind } from './dock';
import { masteryLevel } from './encoding';
import type { GraphNodeInfo, GraphView } from './graphData';
import type { ChainStep, QuickNavMode } from './graphLogic';
import { gapItems, type GapItems, type GapPosition } from './learn/gaps';
import { QUICK_NAV_EMPTY, QUICK_NAV_TABS, quickNavGroups, quickNavItems } from './learn/lists';
import {
  tonightModel,
  type TonightArea,
  type TonightDrill,
  type TonightModel,
} from './learn/tonight';
import type { GraphUi } from './graphStore';
import { HIDDEN_NAME } from './masking';
import { useLongPress } from './nodes/useLongPress';
import { useGraphStoreApi, useGraphUi, type GraphStore } from './useGraphStore';
// Registers the lazy mode slices before this chunk can dispatch (store/registry.ts).
import './store/modeSlices';
import './graph-quicknav.css';

export type GapKind = keyof GapItems;

/** REQ-gaps-2 group headers; the count follows in parentheses (`gapTitle`). */
export const GAP_TITLES: Readonly<Record<GapKind, string>> = {
  noOutgoing: 'Positions with no technique',
  noLeadsTo: 'Techniques with no leads-to',
  neverReviewedAGame: 'A-game never reviewed',
};

/** REQ-gaps-2: what an EMPTY group says instead of disappearing. */
export const GAP_EMPTY: Readonly<Record<GapKind, string>> = {
  noOutgoing: 'Every position has a technique',
  noLeadsTo: 'Every technique leads somewhere',
  neverReviewedAGame: 'All A-game techniques reviewed',
};

/** "Positions with no technique (3)". */
export function gapTitle(kind: GapKind, n: number): string {
  return `${GAP_TITLES[kind]} (${n})`;
}

/** Every gap left — the Gaps tab's neutral count badge (none at 0). */
export function gapTotal(gaps: GapItems): number {
  return gaps.noOutgoing.length + gaps.noLeadsTo.length + gaps.neverReviewedAGame.length;
}

/** The Gaps tab's accessible name while its badge shows: "Gaps (5)". */
export function gapTabName(n: number): string {
  return `Gaps (${n})`;
}

/** Tonight's drill card (REQ-tonight-1/2). */
export const TONIGHT_DRILL_TITLE = 'Tonight’s drill';
export const CAPTURE_LINK = 'Open Capture';

/** The row actions every list shares. */
export interface QuickNavRowActions {
  /** Tap: opens it on the map. */
  onPick(id: string): void;
  /** Long-press: `focus/set` on the node. */
  onFocus(id: string): void;
}

export interface ListsProps extends QuickNavRowActions {
  view: GraphView;
  tab: QuickNavMode;
  /** Recall mode: true for a technique whose name the map is hiding. */
  hidden: (id: string) => boolean;
  onTab(tab: QuickNavMode): void;
  /**
   * Tonight's "Rehearse chain": `tour/start { startId, targetId, origin:
   * 'drill', steps }` — the steps pin the drilled technique as step 1.
   */
  onTour(startId: string, targetId: string, steps: ChainStep[]): void;
  /**
   * A tour runs (a deep link can open the lists over it) or positions are being
   * arranged: no "Rehearse chain". It would drop the first unlogged, and the
   * reducer refuses it during the second.
   */
  blocked?: boolean;
  /** A card on the map has the screen's one filled button: this one is not. */
  quiet?: boolean;
}

// ─── Rows ────────────────────────────────────────────────────────────────────

interface PressRowProps {
  id: string;
  actions: QuickNavRowActions;
  className?: string;
  children: ReactNode;
}

/** A list row: tap navigates, a 400 ms press focuses (the press swallows its click). */
function PressRow({ id, actions, className = 'g-qn-item', children }: PressRowProps) {
  const press = useLongPress({
    onLongPress: () => {
      haptic('tick');
      actions.onFocus(id);
    },
  });
  return (
    <button
      type="button"
      className={className}
      data-id={id}
      {...press}
      onClick={(event) => {
        press.onClick(event);
        if (!event.defaultPrevented) actions.onPick(id);
      }}
    >
      {children}
    </button>
  );
}

function TechniqueRow({
  item,
  where,
  hidden,
  actions,
}: {
  item: GraphNodeInfo;
  /** Its position, where the list does not say it already. */
  where?: string;
  hidden: boolean;
  actions: QuickNavRowActions;
}) {
  return (
    <PressRow id={item.id} actions={actions}>
      <CategoryAvatar type={item.type} size={28} ariaLabel={item.type} />
      <span className="g-qn-name">
        {hidden ? HIDDEN_NAME : item.name}
        {where !== undefined && <span className="g-qn-where">{where}</span>}
      </span>
      {item.srs !== null && (
        <MasteryGlyph status={item.srs.status} level={masteryLevel(item.srs)} size={20} />
      )}
    </PressRow>
  );
}

/** The name of the position a technique is in. */
const whereOf = (view: GraphView, item: GraphNodeInfo): string | undefined =>
  item.parent === null ? undefined : view.nodes.get(item.parent)?.name;

/** "1 technique leads here" / "3 techniques lead here". */
export function leadsHere(n: number): string {
  return n === 1 ? '1 technique leads here' : `${n} techniques lead here`;
}

function PositionRow({ gap, actions }: { gap: GapPosition; actions: QuickNavRowActions }) {
  return (
    <PressRow id={gap.id} actions={actions}>
      <span className="g-qn-name">{gap.name}</span>
      {gap.implicit && <span className="g-qn-flag">not in library</span>}
      {gap.inDegree > 0 && <span className="g-qn-meta">{leadsHere(gap.inDegree)}</span>}
    </PressRow>
  );
}

// ─── Gaps ────────────────────────────────────────────────────────────────────

export interface GapsBodyProps {
  gaps: GapItems;
  view: GraphView;
  hidden: (id: string) => boolean;
  actions: QuickNavRowActions;
}

/** One Gaps group: its header with the count, then its rows or its own all-clear line. */
function GapGroup({ kind, n, children }: { kind: GapKind; n: number; children: ReactNode }) {
  return (
    <div className="g-qn-group">
      <SectionLabel className="g-qn-group-title">{gapTitle(kind, n)}</SectionLabel>
      {n === 0 ? <p className="g-no-notes">{GAP_EMPTY[kind]}</p> : children}
    </div>
  );
}

export function GapsBody({ gaps, view, hidden, actions }: GapsBodyProps) {
  return (
    <>
      <GapGroup kind="noOutgoing" n={gaps.noOutgoing.length}>
        {gaps.noOutgoing.map((gap) => (
          <PositionRow key={gap.id} gap={gap} actions={actions} />
        ))}
      </GapGroup>
      {(['noLeadsTo', 'neverReviewedAGame'] as const).map((kind) => (
        <GapGroup key={kind} kind={kind} n={gaps[kind].length}>
          {gaps[kind].map((item) => (
            <TechniqueRow
              key={item.id}
              item={item}
              where={whereOf(view, item)}
              hidden={hidden(item.id)}
              actions={actions}
            />
          ))}
        </GapGroup>
      ))}
    </>
  );
}

// ─── Tonight ─────────────────────────────────────────────────────────────────

export interface TonightBodyProps {
  model: TonightModel;
  view: GraphView;
  hidden: (id: string) => boolean;
  actions: QuickNavRowActions;
  /** "Rehearse chain" — the list resolves the no-chain case itself. */
  onRehearse(): void;
  blocked?: ListsProps['blocked'];
  quiet?: ListsProps['quiet'];
}

/**
 * One theme position: a graph position presses through to the map; a
 * thematic page (notes only, never a map node) is listed with its counts and
 * not pressable — `/graph#<id>` to it would open the bare map.
 */
function AreaRow({
  area,
  view,
  actions,
}: {
  area: TonightArea;
  view: GraphView;
  actions: QuickNavRowActions;
}) {
  const line = <span className={`g-qn-meta${area.empty ? ' is-muted' : ''}`}>{area.line}</span>;
  if (view.nodes.get(area.positionId)?.kind === 'position') {
    return (
      <PressRow id={area.positionId} actions={actions}>
        <span className="g-qn-name">{area.name}</span>
        {line}
      </PressRow>
    );
  }
  return (
    <div className="g-qn-item g-qn-item--static">
      <span className="g-qn-name">{area.name}</span>
      {line}
    </div>
  );
}

/** The drill's ★ A-game / ! due badges and its ease (REQ-tonight-1). */
function DrillBadges({ drill }: { drill: TonightDrill }) {
  return (
    <div className="g-qn-drill-badges">
      {drill.aGame && <PriorityBadge priority={1} />}
      {drill.due && <MasteryGlyph status="due" label />}
      <span className="g-qn-meta">{`ease ${drill.ease.toFixed(2)}`}</span>
    </div>
  );
}

export function TonightBody({
  model,
  view,
  hidden,
  actions,
  onRehearse,
  blocked = false,
  quiet = false,
}: TonightBodyProps) {
  const drill = model.drill;
  return (
    <>
      <SectionLabel className="g-qn-headline">{model.headline}</SectionLabel>
      <div className="g-qn-drill">
        <p className="g-qn-drill-title">{TONIGHT_DRILL_TITLE}</p>
        {drill === null ? (
          <>
            <p className="g-no-notes">{model.emptyLine}</p>
            <div className="g-qn-drill-acts">
              <Link to="/capture" className="k-btn k-btn--secondary" onClick={() => haptic('tick')}>
                {CAPTURE_LINK}
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="g-qn-drill-name">
              {drill.onMap && hidden(drill.techniqueId) ? HIDDEN_NAME : drill.name}
            </p>
            <DrillBadges drill={drill} />
            {drill.positionName !== null && <p className="g-qn-drill-pos">{drill.positionName}</p>}
            {drill.when !== null && <p className="g-qn-drill-when">{drill.when}</p>}
            <div className="g-qn-drill-acts">
              <Button
                variant="secondary"
                disabled={!drill.onMap}
                onClick={() => actions.onPick(drill.techniqueId)}
              >
                Go
              </Button>
              {!blocked && (
                <Button
                  variant={quiet ? 'secondary' : 'primary'}
                  disabled={!drill.onMap || drill.positionId === null}
                  onClick={onRehearse}
                >
                  Rehearse chain
                </Button>
              )}
            </div>
          </>
        )}
      </div>
      <div className="g-qn-group">
        <SectionLabel className="g-qn-group-title">{model.areasTitle}</SectionLabel>
        {model.areas.length === 0 ? (
          <p className="g-no-notes">{model.areasEmptyLine}</p>
        ) : (
          model.areas.map((area) => (
            <AreaRow key={area.positionId} area={area} view={view} actions={actions} />
          ))
        )}
      </div>
    </>
  );
}

/**
 * The Tonight drill's chain — the drilled technique first, then on to its
 * finish (`TonightDrill.steps`) — or, when it leads nowhere, a toast naming
 * the position and a jump to the technique itself (spec §3.11).
 */
export function rehearseTonight(
  model: TonightModel,
  onTour: ListsProps['onTour'],
  onPick: (id: string) => void,
  notify: (message: string) => void,
): void {
  const drill = model.drill;
  if (drill === null || !drill.onMap || drill.positionId === null) return;
  if (drill.finishId !== null && drill.steps !== null) {
    onTour(drill.positionId, drill.finishId, drill.steps);
    return;
  }
  notify(`No chain from ${drill.positionName ?? 'this position'} yet`);
  onPick(drill.techniqueId);
}

/** Today's live inputs → the Tonight tab (mounted only while that tab shows). */
function TonightTab({
  view,
  hidden,
  actions,
  onTour,
  blocked,
  quiet,
}: {
  view: GraphView;
  hidden: (id: string) => boolean;
  actions: QuickNavRowActions;
  onTour: ListsProps['onTour'];
  blocked: boolean;
  quiet: boolean;
}) {
  // One shared clock for the drill, the theme areas and the training day.
  const now = useWallClock();
  const suggestion = useRehearseSuggestion(now.toISOString());
  const areas = useFocusAreas(now.toISOString());
  if (suggestion === undefined || areas === undefined) return null;
  const model = tonightModel(suggestion, areas, isTrainingDay(now), view);
  return (
    <TonightBody
      model={model}
      view={view}
      hidden={hidden}
      actions={actions}
      onRehearse={() => rehearseTonight(model, onTour, actions.onPick, (m) => toast(m))}
      blocked={blocked}
      quiet={quiet}
    />
  );
}

// ─── The lists ───────────────────────────────────────────────────────────────

export interface QuickNavListProps {
  view: GraphView;
  tab: Exclude<QuickNavMode, 'tonight'>;
  hidden: (id: string) => boolean;
  actions: QuickNavRowActions;
  /** `gapItems(view)` when the caller already has it (for its tab's badge). */
  gaps?: GapItems;
}

/** Every hook-free tab body (Tonight reads Today's live queries, see TonightTab). */
export function QuickNavList({ view, tab, hidden, actions, gaps }: QuickNavListProps) {
  if (tab === 'gaps') {
    return <GapsBody gaps={gaps ?? gapItems(view)} view={view} hidden={hidden} actions={actions} />;
  }
  if (tab === 'all') {
    const groups = quickNavGroups(view.nodes);
    if (groups.length === 0) return <p className="g-no-notes">No techniques.</p>;
    return (
      <>
        {groups.map((group) => (
          <div className="g-qn-group" key={group.positionId}>
            <SectionLabel className="g-qn-group-title">{group.positionName}</SectionLabel>
            {group.items.map((item) => (
              <TechniqueRow key={item.id} item={item} hidden={hidden(item.id)} actions={actions} />
            ))}
          </div>
        ))}
      </>
    );
  }
  const items = quickNavItems(tab, view.nodes);
  if (items.length === 0) return <p className="g-no-notes">{QUICK_NAV_EMPTY[tab]}</p>;
  return (
    <>
      {items.map((item) => (
        <TechniqueRow
          key={item.id}
          item={item}
          where={whereOf(view, item)}
          hidden={hidden(item.id)}
          actions={actions}
        />
      ))}
    </>
  );
}

/** The eight tabs, all in sight, and the list of the one that is on. */
export function Lists({
  view,
  tab,
  hidden,
  onTab,
  onPick,
  onFocus,
  onTour,
  blocked = false,
  quiet = false,
}: ListsProps) {
  const actions: QuickNavRowActions = { onPick, onFocus };
  // The Gaps tab's count badge reads the same items its body lists.
  const gaps = useMemo(() => gapItems(view), [view]);
  const gapCount = gapTotal(gaps);
  return (
    <>
      <div className="g-qn-tabs" role="tablist" aria-label="Lists">
        {QUICK_NAV_TABS.map((entry) => (
          <button
            key={entry.mode}
            type="button"
            role="tab"
            aria-selected={tab === entry.mode}
            // The badge's digits would run into the label ("Gaps3"): name it outright.
            aria-label={entry.mode === 'gaps' && gapCount > 0 ? gapTabName(gapCount) : undefined}
            className={tab === entry.mode ? 'g-qn-tab is-active' : 'g-qn-tab'}
            onClick={() => {
              haptic('tick');
              onTab(entry.mode);
            }}
          >
            {entry.label}
            {entry.mode === 'gaps' && <Badge count={gapCount} size="sm" />}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'tonight' ? (
          <TonightTab
            view={view}
            hidden={hidden}
            actions={actions}
            onTour={onTour}
            blocked={blocked}
            quiet={quiet}
          />
        ) : (
          <QuickNavList view={view} tab={tab} hidden={hidden} actions={actions} gaps={gaps} />
        )}
      </div>
    </>
  );
}

const selectTab = (s: GraphUi): QuickNavMode => s.quickNavTab;
const selectRecall = (s: GraphUi): GraphUi['recall'] => s.recall;
const selectBlocked = (s: GraphUi): boolean => s.tour !== null || s.arrange;

/** The cards on the map with a filled button (the quiz's has no lists beside it). */
const FILLED: ReadonlySet<DockKind> = new Set(['arrange', 'path', 'recall']);

/** Recall mode: true for a technique whose name the map hides. */
export function recallHides(recall: GraphUi['recall'], view: GraphView, id: string): boolean {
  return recall.on && view.nodes.get(id)?.kind === 'option' && !recall.revealed.has(id);
}

/**
 * A row's long-press (plan §4.5 "long-press = focus", REQ-tonight-4): focus
 * the node, which closes a phone's sheet the way a tap does — the focused
 * neighbourhood and its card sit where the sheet is (`enterMode('focus')`,
 * which a long-press or `f` on the map share, B1). The lists stay only when the
 * reducer refused the focus (a running tour or quiz toasts why), so the learner
 * keeps the one they were in.
 */
export function focusFromList(store: Pick<GraphStore, 'dispatch'>, id: string): void {
  store.dispatch({ type: 'focus/set', id });
}

/** The lists wired to the graph's store. */
function MapLists({ view }: { view: GraphView }) {
  const store = useGraphStoreApi();
  const dispatch = store.dispatch;
  const tab = useGraphUi(selectTab);
  const recall = useGraphUi(selectRecall);
  const blocked = useGraphUi(selectBlocked);
  const dock = useGraphUi(useCallback((s: GraphUi) => dockOf(s, view)?.kind, [view]));
  return (
    <Lists
      view={view}
      tab={tab}
      hidden={(id) => recallHides(recall, view, id)}
      onTab={(next) => dispatch({ type: 'quickNav/tab', tab: next })}
      onPick={(id) => dispatch(openOrPick(store.getState(), id))}
      onFocus={(id) => focusFromList(store, id)}
      onTour={(startId, targetId, steps) =>
        dispatch({ type: 'tour/start', startId, targetId, origin: 'drill', steps })
      }
      blocked={blocked}
      quiet={dock !== undefined && FILLED.has(dock)}
    />
  );
}

/** On a phone: over the map, which keeps taking taps above it. */
const SNAPS: readonly SheetSnap[] = ['half', 'full'];

export function ListsSheet({
  view,
  open,
  bottomInset,
  onClose,
}: {
  view: GraphView;
  open: boolean;
  /** Px of fixed chrome under the sheet (the tab bar). */
  bottomInset: number;
  onClose(): void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Lists"
      modal={false}
      snaps={SNAPS}
      initialSnap="half"
      bottomInset={bottomInset}
    >
      <MapLists view={view} />
    </Sheet>
  );
}

/** In a desktop's side panel; `onClose` only when they were opened over something. */
export function ListsPanel({ view, onClose }: { view: GraphView; onClose?: () => void }) {
  return (
    <>
      <div className="k-sheet__header">
        <h2 className="k-sheet__heading">Lists</h2>
        {onClose !== undefined && <IconButton icon={X} label="Close" onClick={onClose} />}
      </div>
      <div className="g-panel-body">
        <MapLists view={view} />
      </div>
    </>
  );
}

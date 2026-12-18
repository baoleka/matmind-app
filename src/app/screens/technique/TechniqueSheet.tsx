/**
 * [F6b] Technique detail content for the graph's sheet (SPEC §7).
 *
 * `TechniqueSheetBody` is the technique content WITHOUT a Sheet around it
 * (Phase 1 spec §1 CORRECTION): the graph screen owns one NON-MODAL sheet for
 * both of its kinds and renders this body inside it — and renders it with no
 * sheet at all in the desktop side panel. Nesting a modal `<dialog>` in there
 * would bring back the scrim, block canvas taps (defect D2) and take Escape
 * away from the graph's peel chain, so the old modal `TechniqueSheet` wrapper
 * (and `TechniqueSheetHost`, its only importer) are gone (Phase 2 P2-T7).
 *
 * The body adds the horizontal swipe to the detail view: swipe left/right =
 * next/prev sibling by priority, reported to the host through
 * onNavigate({kind:'technique'}) so the graph can move its selection and the
 * URL fragment along with the sheet.
 *
 * Two optional props serve the graph (Phase 2 spec §3.6 / §3.8, owner decision
 * O3) and change nothing when omitted: `initialTab` opens the detail on another
 * tab (the tour's ▶ Video), `actionBar` replaces the page's actions with the
 * map's (Rehearse from here, Focus, Recall).
 */
import { BookOpen } from '../../ui/icons';
import { useEffect, useRef } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';
import { useNavigate } from 'react-router';
import { techniqueEditPath } from '../../nav';
import { haptic } from '../../pwa/haptics';
import type { ActionBarSlot } from '../../ui/kit/ActionBar';
import { EmptyState } from '../../ui/kit/EmptyState';
import { Spinner } from '../../ui/kit/Spinner';
import { TechniqueDetailView, useTechniqueDetailModel } from './TechniqueDetail';
import {
  decideSwipe,
  filterVisibleSiblings,
  siblingStep,
  type TechniqueNavTarget,
  type TechniqueTab,
} from './techniqueLogic';
import './technique.css';

export interface TechniqueSheetBodyProps {
  techniqueId: string;
  onClose: () => void;
  /** Host-interpreted navigation: sibling swipe, flow pills, concept taps. */
  onNavigate: (target: TechniqueNavTarget) => void;
  /**
   * Technique ids currently visible on the host graph. When provided, the
   * sibling swipe ring and the Flow tab's sibling list skip everything else
   * (swiping onto a node the graph can't select would no-op forever). Omit
   * for unfiltered siblings (standalone hosts).
   */
  visibleSiblingIds?: ReadonlySet<string>;
  /**
   * The technique's name, reported once it resolves: the accessible name of the
   * Sheet or panel around this body, without a second copy of the Dexie queries
   * below. The body draws the name, and the Close, itself.
   */
  onTitle?: (title: string | undefined) => void;
  /** The tab the detail opens on (read at mount). Default: Steps. */
  initialTab?: TechniqueTab;
  /** The host's own actions (TechniqueDetailView `actionBar`). */
  actionBar?: ActionBarSlot;
}

export function TechniqueSheetBody({
  techniqueId,
  onClose,
  onNavigate,
  visibleSiblingIds,
  onTitle,
  initialTab,
  actionBar,
}: TechniqueSheetBodyProps) {
  const navigate = useNavigate();
  const { detail, siblings, positionsById } = useTechniqueDetailModel(techniqueId);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const name = detail?.technique.name;
  useEffect(() => {
    onTitle?.(name);
  }, [onTitle, name]);

  const onTouchStart = (e: ReactTouchEvent): void => {
    const t = e.touches[0];
    touchStart.current =
      t !== undefined && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };

  const onTouchEnd = (e: ReactTouchEvent): void => {
    const start = touchStart.current;
    touchStart.current = null;
    const t = e.changedTouches[0];
    if (start === null || t === undefined) return;
    const dir = decideSwipe(t.clientX - start.x, t.clientY - start.y);
    if (dir === null) return;
    const orderedIds = filterVisibleSiblings(siblings ?? [], techniqueId, visibleSiblingIds).map(
      (s) => s.id,
    );
    const next = siblingStep(orderedIds, techniqueId, dir === 'left' ? 1 : -1);
    if (next !== null) {
      haptic('tick');
      onNavigate({ kind: 'technique', id: next });
    }
  };

  return (
    <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {detail === undefined && <Spinner />}
      {detail === null && (
        <EmptyState
          icon={BookOpen}
          title="Technique not found"
          body="It may have been deleted, or merged into another card."
        />
      )}
      {detail !== undefined && detail !== null && (
        <TechniqueDetailView
          key={techniqueId}
          detail={detail}
          siblings={siblings ?? []}
          positionsById={positionsById}
          visibleSiblingIds={visibleSiblingIds}
          context="sheet"
          onNavigate={onNavigate}
          onEdit={() => navigate(techniqueEditPath(detail.position.id, techniqueId))}
          onClose={onClose}
          initialTab={initialTab}
          actionBar={actionBar}
        />
      )}
    </div>
  );
}

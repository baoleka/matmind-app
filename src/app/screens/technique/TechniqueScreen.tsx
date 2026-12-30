/**
 * [F6b] Standalone technique route (SPEC §7) — mounted at the /technique/*
 * SPLAT because ids contain '/' (§7 URL safety): the splat is read with
 * useParams()['*'], already decoded by the router and never decoded again
 * (nav.ts: an id holding '%30' became another id). Renders
 * the same detail content as the graph sheet, full-screen with back
 * navigation; sibling swipe works here too (replace-navigation so history
 * stays clean).
 *
 * `?test=1` (nav `techniqueSelfTestPath`, Rehearse's "Grade what you
 * recalled") opens the Steps tab straight into its self-test, every block
 * veiled — the learner recalls before the notes show (plan §2 P1). The flag
 * is part of the detail's key, so a navigation that changes it re-mounts
 * the detail in the asked-for mode — always with the asked-for card's
 * detail: `useTechnique` answers loading until its query for the new id has
 * (max review run 5, TechniqueScreen.tsx:150). A reference page (shared/reviewCard.ts)
 * is never graded: the detail ignores its `?test=1` (`TechniqueDetailView`
 * reads the technique, the Steps tab is not gradeable) and it opens on its
 * notes.
 *
 * Back is `useSmartBack('/graph')` (phase4 spec §4.5 B-1): through history
 * when the app pushed this entry, else — a shared link, a fresh load —
 * replaced by the graph instead of leaving the app.
 */
import { BookOpen } from '../../ui/icons';
import { useRef, useState } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import {
  CARD_EDITOR_ENTRY,
  conceptGraphHref,
  isSelfTestSearch,
  techniqueEditPath,
  techniquePath,
} from '../../nav';
import { haptic } from '../../pwa/haptics';
import { Button } from '../../ui/kit/Button';
import { EmptyState } from '../../ui/kit/EmptyState';
import { PageHeader } from '../../ui/kit/PageHeader';
import { Spinner } from '../../ui/kit/Spinner';
import { usePageTitle } from '../../ui/hooks/usePageTitle';
import { useSmartBack } from '../../ui/hooks/useSmartBack';
import { isAtEntry } from '../../ui/layout/entryKey';
import { mergedInto } from '../dedup/deckMemory';
import { stripSelfTestParam } from './selfTestUrl';
import { keepTabHere, tabHere } from './tabEntry';
import { TechniqueDetailView, useTechniqueDetailModel } from './TechniqueDetail';
import { decideSwipe, graphLink, siblingStep, type TechniqueNavTarget } from './techniqueLogic';
import './technique.css';

/** The page heading while no technique is on screen (loading, not found). */
export const TECHNIQUE_HEADING = 'Technique';

/**
 * No live technique at this id: deleted, or merged into another card (the
 * deck check, SPEC §7 Library). A merge made on this device names the card
 * it went into and opens it; otherwise the way back is the library.
 */
function TechniqueGone({ techniqueId }: { techniqueId: string }) {
  const navigate = useNavigate();
  const merged = mergedInto(techniqueId);
  if (merged !== null) {
    return (
      <EmptyState
        icon={BookOpen}
        title="Technique not found"
        body={`It was merged into “${merged.name}”.`}
        action={
          <Button onClick={() => navigate(techniquePath(merged.id))}>Open “{merged.name}”</Button>
        }
      />
    );
  }
  return (
    <EmptyState
      icon={BookOpen}
      title="Technique not found"
      body="It may have been deleted, or merged into another card."
      action={<Button onClick={() => navigate('/library')}>Browse the library</Button>}
    />
  );
}

export default function TechniqueScreen() {
  const params = useParams();
  const navigate = useNavigate();
  // Splat param: the router hands it decoded (`%2F` back to '/'): it is the
  // id as is (nav.ts, `techniquePath`).
  const techniqueId = params['*'] ?? '';
  const location = useLocation();
  const selfTest = isSelfTestSearch(location.search);
  const { detail, siblings, positionsById } = useTechniqueDetailModel(techniqueId);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const back = useSmartBack('/graph');

  // The line above the title: while the next card is read (a swipe), the
  // position just left, most often its own too — it used to blink.
  const position = detail?.position.name;
  const [lastPosition, setLastPosition] = useState(TECHNIQUE_HEADING);
  if (position !== undefined && position !== lastPosition) setLastPosition(position);
  // The card's name; the one just left keeps its place until the next is read.
  usePageTitle(detail === null ? TECHNIQUE_HEADING : detail?.technique.name);

  // A recorded self-test grade drops `?test=1` from THIS entry in place (a raw
  // replaceState, the key kept: no scroll reset, no remount), and only while
  // this entry is still the current one: see selfTestUrl.ts.
  const onSelfTestGraded = (): void => {
    stripSelfTestParam(window, location.key);
  };

  const onNavigate = (target: TechniqueNavTarget): void => {
    switch (target.kind) {
      case 'technique':
        navigate(techniquePath(target.id));
        break;
      case 'position':
        // Graph deep link: the raw id in the fragment, '%' escaped (§7, graphLink).
        navigate(graphLink(target.id));
        break;
      case 'concept':
        navigate(conceptGraphHref(target.id));
        break;
    }
  };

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
    const orderedIds = (siblings ?? []).map((s) => s.id);
    const next = siblingStep(orderedIds, techniqueId, dir === 'left' ? 1 : -1);
    if (next !== null) {
      haptic('tick');
      navigate(techniquePath(next), { replace: true });
    }
  };

  return (
    <main className="k-screen">
      <PageHeader
        variant="crumb"
        title={position ?? (detail === null ? TECHNIQUE_HEADING : lastPosition)}
        back={{ onBack: back }}
      />

      {/* The loaded detail titles the page with the technique's h1; until then
          (loading, not found) the crumb above is a <p>, so a visually hidden
          h1 keeps one page heading in every state (Phase 5 a11y pass). */}
      {(detail === undefined || detail === null) && (
        <h1 className="k-visually-hidden">{TECHNIQUE_HEADING}</h1>
      )}
      {detail === undefined && <Spinner />}
      {detail === null && <TechniqueGone techniqueId={techniqueId} />}
      {detail !== undefined && detail !== null && (
        <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <TechniqueDetailView
            key={selfTest ? `${techniqueId}?test` : techniqueId}
            detail={detail}
            startSelfTest={selfTest}
            onSelfTestGraded={onSelfTestGraded}
            siblings={siblings ?? []}
            positionsById={positionsById}
            context="page"
            initialTab={tabHere()}
            onTab={keepTabHere}
            onNavigate={onNavigate}
            onEdit={() => {
              // The second tap of a double tap: its editor is on its way.
              if (!isAtEntry(location.key)) return;
              void navigate(techniqueEditPath(detail.position.id, techniqueId), {
                state: CARD_EDITOR_ENTRY,
              });
            }}
          />
        </div>
      )}
    </main>
  );
}

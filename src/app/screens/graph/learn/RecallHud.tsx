/**
 * Recall mode HUD (Phase 2 spec §3.6, REQ-recall-12): while recall mode is
 * on, one line tells the session so far (`sessionTally`: "Recall · 12 graded ·
 * 9 got it"), with what to do under it until something is graded, then the most
 * recent write's own outcome (`lastOutcome`, the self-test's `reviewFeedback`
 * wording, replaced by the next write). That line is how every grade reports:
 * there is no toast per tap (spec §9 #9), so the text block is an
 * `aria-live="polite"` region.
 *
 * **Quiz** starts the fill-in-the-map quiz (which ends recall mode — the
 * two never run together) and **Done** turns recall off (its toast adds what
 * was only logged). No filled button here: the recall card's Reveal owns the
 * screen's one fill.
 *
 * `<Panel position="top-center">` placed under the toolbar band (`--g-top`),
 * in the row the lens legend shares (spec §3.9) and the edge arrows keep out of,
 * however high its words stand (overlays/rowHeight.ts). No animation.
 */
import { Panel } from '@xyflow/react';
import { Button } from '../../../ui/kit/Button';
import type { GraphAction, GraphUi } from '../graphStore';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { useRowHeight } from '../overlays/rowHeight';
import { sessionTally } from './grades';
import '../graph-learn.css';

export interface RecallHudModel {
  line: string;
  sub: string | null;
}

/** The HUD while recall mode is on, else null. */
export function recallHudModel(s: Pick<GraphUi, 'recall'>): RecallHudModel | null {
  if (!s.recall.on) return null;
  const { outcomes, lastOutcome } = s.recall;
  const ask = outcomes.size === 0 ? 'Names hidden. Tap a technique' : null;
  return { line: sessionTally(outcomes), sub: lastOutcome ?? ask };
}

export interface RecallHudBodyProps {
  hud: RecallHudModel;
  onQuiz(): void;
  onDone(): void;
}

/** The HUD row — server-renderable. */
export function RecallHudBody({ hud, onQuiz, onDone }: RecallHudBodyProps) {
  return (
    <div className="g-hud g-recall-hud" role="group" aria-label="Recall mode">
      <div className="g-hud-text" aria-live="polite" aria-atomic="true">
        <p className="g-hud-line">{hud.line}</p>
        {hud.sub !== null && <p className="g-hud-sub">{hud.sub}</p>}
      </div>
      <Button variant="ghost" onClick={onQuiz}>
        Quiz
      </Button>
      <Button variant="ghost" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

/** Quiz starts the fill-in-the-map quiz (it ends recall); Done turns recall off. */
export function recallHudActions(
  dispatch: (a: GraphAction) => void,
): Pick<RecallHudBodyProps, 'onQuiz' | 'onDone'> {
  return {
    onQuiz: () => dispatch({ type: 'quiz/start' }),
    onDone: () => dispatch({ type: 'recall/toggle', on: false }),
  };
}

const selectRecall = (s: GraphUi): GraphUi['recall'] => s.recall;

export function RecallHud({ onHeight }: { onHeight(px: number): void }) {
  const row = useRowHeight(onHeight);
  const dispatch = useDispatch();
  const recall = useGraphUi(selectRecall);
  const hud = recallHudModel({ recall });
  if (hud === null) return null;
  return (
    <Panel ref={row} position="top-center" className="g-hud-panel">
      <RecallHudBody hud={hud} {...recallHudActions(dispatch)} />
    </Panel>
  );
}

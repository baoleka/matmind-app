/**
 * The card at the bottom of the map (dock.ts `dockOf`): what is in hand, its
 * way out, and what comes next. One at a time, always in the same place: 10 px
 * from a phone's edges, at the bottom left of a desktop's map.
 *
 * - quiz: the question of the fill-in-the-map quiz (learn/QuizCard.tsx);
 * - recall: the card of a hidden technique (learn/RecallCard.tsx): what it
 *   answers to, Reveal, the grades;
 * - pick: an end to tap (the chain player's two, a path's one), said in words
 *   where the thumb is, with Cancel;
 * - arrange: Done, the mode's one way out;
 * - path: which way it runs, how long it is, Rehearse;
 * - focus: how far it reaches, "Path to…", and out of it;
 * - position: PositionCard.tsx.
 *
 * The card says how much of the map it takes (`onHeight`), so that the camera
 * frames what is in hand above it. It rises on its way in, at once under
 * reduced motion (--dur-fast), and leaves without a wait.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { countNoun } from '../../../../shared/plural';
import { ArrowRight, Icon, Play, X } from '../../../ui/icons';
import { Button } from '../../../ui/kit/Button';
import { IconButton } from '../../../ui/kit/IconButton';
import { dockOf, type Dock, type DockKind } from '../dock';
import type { GraphView } from '../graphData';
import type { GraphAction, GraphUi } from '../graphStore';
import { QuizCard, quizCardActions, quizCardModel } from '../learn/QuizCard';
import { RecallCard } from '../learn/RecallCard';
import { HIDDEN_NAME, nameMasked } from '../masking';
import { nameOf } from '../store/helpers';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { FocusControls, PositionCard } from './PositionCard';
import '../graph-nav.css';

/** A title, a line under it, and what stands at their right: every card's head. */
function Head({
  title,
  line,
  live = false,
  children,
}: {
  title: ReactNode;
  line?: string;
  /** The line asks for something: said aloud when it changes. */
  live?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="g-card__head">
      <div className="g-card__titles">
        <h2 className="g-card__name">{title}</h2>
        {line !== undefined && (
          <p className="g-card__sub" role={live ? 'status' : undefined}>
            {line}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

export interface DockBodyProps {
  ui: GraphUi;
  view: GraphView;
  dock: Dock;
  /** The view's instant: a grade's preview counts from it. */
  nowIso: string;
  dispatch(action: GraphAction): void;
}

/** The end being asked for, and what takes the question back. */
function pickOf(
  ui: Pick<GraphUi, 'chain' | 'focus'>,
  name: (id: string) => string,
): { title: string; line: string; cancel: GraphAction } {
  if (ui.focus?.pathTo === true) {
    return {
      title: `From ${name(ui.focus.id)}`,
      line: 'Tap where you want to get to',
      cancel: { type: 'focus/pathTo', on: false },
    };
  }
  const cancel: GraphAction = { type: 'chain/toggle' };
  const { mode, startId } = ui.chain;
  if (mode === 'pickEnd' && startId !== null) {
    return { title: `From ${name(startId)}`, line: 'Tap the position you want to reach', cancel };
  }
  return { title: 'Chain player', line: 'Tap the position you start from', cancel };
}

/** A technique in focus goes from one position to another: the two its line joins. */
function focusLine(ui: GraphUi, view: GraphView, id: string): string {
  const technique = view.nodes.get(id);
  const from = technique?.kind === 'option' ? technique.parent : null;
  if (technique === undefined || from === null || nameMasked(ui, id, view)) return 'In focus';
  const [to] = technique.children;
  return to === undefined
    ? `From ${nameOf(view, from)}`
    : `From ${nameOf(view, from)} to ${nameOf(view, to)}`;
}

/** A path in the direction it really runs, its length, and the way to rehearse it. */
function PathCard({
  ui,
  name,
  dispatch,
}: Pick<DockBodyProps, 'ui' | 'dispatch'> & { name(id: string): string }) {
  const preview = ui.pathPreview;
  if (preview === null) return null;
  const steps = preview.steps.length;
  const [from, to] = preview.reverse ? [preview.to, preview.from] : [preview.from, preview.to];
  const length = countNoun(steps, 'step');
  const line =
    steps === 0
      ? 'In the same position: nothing to rehearse between them'
      : preview.reverse
        ? `${length}. Nothing leads the other way yet`
        : length;
  return (
    <>
      <Head
        title={
          <>
            {name(from)}
            <Icon icon={ArrowRight} size={20} label="to" className="g-card__arrow" />
            {name(to)}
          </>
        }
        line={line}
      >
        <IconButton
          icon={X}
          label="Close the path"
          className="g-card__x"
          onClick={() => dispatch({ type: 'preview/clear' })}
        />
      </Head>
      {steps > 0 && (
        <Button full onClick={() => dispatch({ type: 'preview/play' })}>
          <Icon icon={Play} size={20} />
          Rehearse
        </Button>
      )}
    </>
  );
}

/** What each card holds — server-renderable, but the two that read the store. */
export function DockBody({ ui, view, dock, nowIso, dispatch }: DockBodyProps) {
  const name = (id: string): string => (nameMasked(ui, id, view) ? HIDDEN_NAME : nameOf(view, id));
  switch (dock.kind) {
    case 'quiz': {
      const card = quizCardModel(ui.quiz, view);
      return card === null ? null : <QuizCard card={card} {...quizCardActions(dispatch)} />;
    }
    case 'recall':
      return <RecallCard view={view} nowIso={nowIso} />;
    case 'pick': {
      const { title, line, cancel } = pickOf(ui, name);
      return (
        <Head title={title} line={line} live>
          <Button variant="secondary" onClick={() => dispatch(cancel)}>
            Cancel
          </Button>
        </Head>
      );
    }
    case 'arrange':
      return (
        <Head title="Arrange" line="Drag a position to move it" live>
          <Button onClick={() => dispatch({ type: 'arrange/set', on: false })}>Done</Button>
        </Head>
      );
    case 'path':
      return <PathCard ui={ui} name={name} dispatch={dispatch} />;
    case 'focus':
      return ui.focus === null ? null : (
        <>
          <Head title={name(dock.id)} line={focusLine(ui, view, dock.id)}>
            <IconButton
              icon={X}
              label="Exit focus"
              className="g-card__x"
              onClick={() => dispatch({ type: 'focus/clear' })}
            />
          </Head>
          <FocusControls
            degree={ui.focus.degree}
            onDegree={(degree) => dispatch({ type: 'focus/degree', degree })}
            onPath={() => dispatch({ type: 'focus/pathTo', on: true })}
          />
        </>
      );
    case 'position':
      return <PositionCard view={view} id={dock.id} />;
  }
}

const selectSelf = (s: GraphUi): GraphUi => s;

/** The map ends a little above the card: a name under its last station is clear of it. */
const OVER_CARD_PX = 6;

export interface MapDockProps {
  view: GraphView;
  nowIso: string;
  /** Px of the stage's bottom the card takes, the air under and over it included. */
  onHeight(kind: DockKind, px: number): void;
}

export function MapDock({ view, nowIso, onHeight }: MapDockProps) {
  const dispatch = useDispatch();
  const ui = useGraphUi(selectSelf);
  const dock = dockOf(ui, view);
  const kind = dock?.kind ?? null;
  const card = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null || kind === null) return undefined;
    // Layout, not the painted box: the card is still rising when it is measured.
    const measure = (): void => {
      const stage = element.offsetParent;
      if (stage !== null) onHeight(kind, stage.clientHeight - element.offsetTop + OVER_CARD_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [kind, onHeight]);
  if (dock === null) return null;
  return (
    <section
      ref={card}
      key={dock.kind}
      className="g-dock"
      data-dock={dock.kind}
      aria-label="In hand"
    >
      <DockBody ui={ui} view={view} dock={dock} nowIso={nowIso} dispatch={dispatch} />
    </section>
  );
}

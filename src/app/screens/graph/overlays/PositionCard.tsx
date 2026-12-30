/**
 * The position in hand: its name, how well its techniques are known, where they
 * lead, and what can be done with it, each action under its own word. On a phone
 * it is the card at the bottom of the map (MapDock.tsx), on a desktop the side
 * panel, with every technique as a row.
 *
 * "Leads to" keeps the rules of the ring of chips it replaces (Phase 2 spec
 * §3.3, REQ-portal-*): the most travelled first, a focus's neighbours only,
 * and a chip rings its station while the pointer or the focus is on it.
 */
import { useEffect, useMemo } from 'react';
import { countNoun } from '../../../../shared/plural';
import { sortMarks, type MasteryMark } from '../../../../shared/srs';
import { haptic } from '../../../pwa/haptics';
import { categoryTone, type CategoryTone } from '../../../ui/category';
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  CircleDot,
  Icon,
  Play,
  Waypoints,
  X,
} from '../../../ui/icons';
import { ActionBar, type ActionItem } from '../../../ui/kit/ActionBar';
import { StarredName } from '../../../ui/kit/Badge';
import { Button } from '../../../ui/kit/Button';
import { CategoryAvatar } from '../../../ui/kit/CategoryAvatar';
import { IconButton } from '../../../ui/kit/IconButton';
import { ListRow } from '../../../ui/kit/ListRow';
import { MasteryMarks } from '../../../ui/kit/MasteryMarks';
import { SectionLabel } from '../../../ui/kit/SectionLabel';
import { SegmentedControl } from '../../../ui/kit/SegmentedControl';
import { masteryLevel } from '../encoding';
import type { GraphNodeInfo, GraphView } from '../graphData';
import type { GraphAction, GraphUi } from '../graphStore';
import { focusSet } from '../learn/focus';
import { portalTargets } from '../learn/portal';
import { rehearseFrom } from '../learn/tourPlan';
import { HIDDEN_NAME, nameMasked } from '../masking';
import { nameOf } from '../store/helpers';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { setHint } from './hoverStore';
import '../graph-nav.css';

// ─── The model ───────────────────────────────────────────────────────────────

export interface Destination {
  id: string;
  name: string;
  /** Techniques of this position that lead there. */
  count: number;
  /** Due techniques waiting there. */
  due: number;
  /** No card of its own in the Library. */
  implicit: boolean;
  /** Their kinds, the most common first: the colours of the lines going there. */
  tones: CategoryTone[];
}

export interface PositionCardModel {
  id: string;
  name: string;
  implicit: boolean;
  techniques: number;
  due: number;
  marks: readonly MasteryMark[];
  leadsTo: readonly Destination[];
  /** The depth of a focus on this very position. */
  focus: 1 | 2 | null;
  /** A chain leads from it. */
  rehearse: boolean;
}

/** Every technique of a position the map shows, in its order. */
export const techniquesIn = (view: GraphView, position: string): GraphNodeInfo[] =>
  (view.nodes.get(position)?.children ?? []).flatMap((id) => view.nodes.get(id) ?? []);

const markOf = (technique: GraphNodeInfo): MasteryMark => ({
  level: masteryLevel(technique.srs),
  due: technique.srs?.dueToday === true,
});

/** The kinds of the techniques that lead from `from` to `to`, the most common first. */
function tonesTo(techniques: readonly GraphNodeInfo[], to: string): CategoryTone[] {
  const counts = new Map<CategoryTone, number>();
  for (const technique of techniques) {
    if (technique.children[0] !== to) continue;
    const tone = categoryTone(technique.type);
    counts.set(tone, (counts.get(tone) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([tone]) => tone);
}

export function positionCard(
  ui: Pick<GraphUi, 'focus'>,
  view: GraphView,
  id: string,
): PositionCardModel {
  const techniques = techniquesIn(view, id);
  const marks = sortMarks(techniques.map(markOf));
  const within = ui.focus === null ? undefined : focusSet(view, ui.focus.id, ui.focus.degree).nodes;
  return {
    id,
    name: nameOf(view, id),
    implicit: !view.nodes.has(id),
    techniques: techniques.length,
    due: marks.filter((mark) => mark.due).length,
    marks,
    leadsTo: portalTargets(view, id, within).map(({ dueCount, ...target }) => ({
      ...target,
      name: nameOf(view, target.id),
      due: dueCount,
      tones: tonesTo(techniques, target.id),
    })),
    focus: ui.focus?.id === id ? ui.focus.degree : null,
    rehearse: rehearseFrom(view, id) !== null,
  };
}

/** "Go to Back Control, 2 techniques lead there, 3 due". */
export function destinationLabel({ name, count, due }: Destination): string {
  const lead = count === 1 ? '1 technique leads there' : `${count} techniques lead there`;
  return `Go to ${name}, ${lead}${due > 0 ? `, ${due} due` : ''}`;
}

// ─── Its parts ───────────────────────────────────────────────────────────────

function Under({ card }: { card: PositionCardModel }) {
  if (card.implicit) return <p className="g-card__sub">Not in your Library yet</p>;
  return (
    <div className="g-card__sub">
      <span>
        {card.techniques === 0 ? 'No techniques yet' : countNoun(card.techniques, 'technique')}
      </span>
      {card.due > 0 && <span className="g-due">{card.due} due</span>}
      <MasteryMarks marks={card.marks} size="md" className="g-card__marks" />
    </div>
  );
}

/** Where it leads: a tap goes there, and this position stays open. */
export function LeadsTo({
  destinations,
  onGo,
}: {
  destinations: readonly Destination[];
  onGo(id: string): void;
}) {
  // A chip that goes away under the pointer never gets to let go of its station.
  useEffect(() => () => setHint(null), []);
  if (destinations.length === 0) return null;
  return (
    <div className="g-card__to" role="group" aria-label="Leads to">
      <span className="g-card__tolabel" aria-hidden="true">
        Leads to
      </span>
      {destinations.map((to) => (
        <button
          key={to.id}
          type="button"
          className="g-to"
          data-implicit={to.implicit ? '' : undefined}
          aria-label={destinationLabel(to)}
          onClick={() => onGo(to.id)}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') setHint(to.id);
          }}
          onPointerLeave={() => setHint(null)}
          onFocus={() => setHint(to.id)}
          onBlur={() => setHint(null)}
        >
          {to.tones.map((tone) => (
            <i key={tone} className="g-to__line" data-tone={tone} />
          ))}
          {to.name}
          {to.count > 1 && <span className="g-to__count">{to.count}</span>}
          {to.due > 0 && <span className="g-due">{to.due} due</span>}
        </button>
      ))}
    </div>
  );
}

type Depth = '1' | '2';
const DEPTHS: readonly { value: Depth; label: string }[] = [
  { value: '1', label: '1 step' },
  { value: '2', label: '2 steps' },
];

/** A focus, adjusted: how far from it the map stays lit, and a path from it. */
export function FocusControls({
  degree,
  onDegree,
  onPath,
}: {
  degree: 1 | 2;
  onDegree(degree: 1 | 2): void;
  onPath(): void;
}) {
  return (
    <div className="g-focusbar">
      <SegmentedControl<Depth>
        options={DEPTHS}
        value={degree === 2 ? '2' : '1'}
        onChange={(value) => onDegree(value === '2' ? 2 : 1)}
        ariaLabel="Show what is within"
      />
      <Button variant="secondary" onClick={onPath}>
        <Icon icon={Waypoints} size={20} />
        Path to…
      </Button>
    </div>
  );
}

/**
 * What can be done with the position, hook-free so that a test can press each.
 * While positions are being arranged (a desktop's panel stays there), nothing
 * that leaves the map for something else is offered.
 */
export function cardActions(
  card: PositionCardModel,
  dispatch: (action: GraphAction) => void,
  arranging = false,
): ActionItem[] {
  const { id } = card;
  const actions: ActionItem[] = [];
  if (!card.implicit) {
    actions.push({
      label: 'Notes',
      icon: BookOpen,
      onClick: () => dispatch({ type: 'sheet/openPosition', id }),
    });
  }
  actions.push({
    label: 'Focus',
    icon: CircleDot,
    pressed: card.focus !== null,
    onClick: () =>
      dispatch(
        card.focus === null ? { type: 'focus/set', id, degree: 1 } : { type: 'focus/clear' },
      ),
  });
  if (card.rehearse && !arranging) {
    actions.push({
      label: 'Rehearse',
      icon: Play,
      ariaLabel: 'Rehearse from here',
      onClick: () => dispatch({ type: 'tour/fromHere', id }),
    });
  }
  actions.push({
    label: 'Arrange',
    icon: ArrowLeftRight,
    ariaLabel: 'Arrange positions',
    pressed: arranging,
    onClick: () => dispatch({ type: 'arrange/set', on: !arranging }),
  });
  return actions;
}

// ─── The card, and the panel ─────────────────────────────────────────────────

export interface PositionCardBodyProps {
  card: PositionCardModel;
  arranging?: boolean;
  dispatch(action: GraphAction): void;
}

/** Head, where it leads (or its focus's settings), actions — server-renderable. */
export function PositionCardBody({ card, arranging, dispatch }: PositionCardBodyProps) {
  return (
    <>
      <div className="g-card__head">
        <div className="g-card__titles">
          <h2 className="g-card__name">{card.name}</h2>
        </div>
        <IconButton
          icon={X}
          label={`Close ${card.name}`}
          className="g-card__x"
          onClick={() => dispatch({ type: 'position/close', id: card.id })}
        />
      </div>
      <Under card={card} />
      {card.focus === null ? (
        <LeadsTo
          // A row of its own per station: it starts at its beginning.
          key={card.id}
          destinations={card.leadsTo}
          onGo={(id) => {
            haptic('tick');
            dispatch({ type: 'portal/go', id });
          }}
        />
      ) : (
        <FocusControls
          degree={card.focus}
          onDegree={(degree) => dispatch({ type: 'focus/degree', degree })}
          onPath={() => dispatch({ type: 'focus/pathTo', on: true })}
        />
      )}
      <ActionBar
        label={`Actions for ${card.name}`}
        actions={cardActions(card, dispatch, arranging)}
      />
    </>
  );
}

export function PositionCard({ view, id }: { view: GraphView; id: string }) {
  const dispatch = useDispatch();
  const focus = useGraphUi((s) => s.focus);
  const arranging = useGraphUi((s) => s.arrange);
  const card = useMemo(() => positionCard({ focus }, view, id), [focus, view, id]);
  return <PositionCardBody card={card} arranging={arranging} dispatch={dispatch} />;
}

/** Desktop: the same head, then every technique, named in full. */
export function PositionPanel({ view, id }: { view: GraphView; id: string }) {
  const dispatch = useDispatch();
  const hidden = useGraphUi((s) => s.recall);
  const tour = useGraphUi((s) => s.tour);
  const chain = useGraphUi((s) => s.chain);
  const techniques = techniquesIn(view, id);
  return (
    <div className="g-panel-body g-side">
      <PositionCard view={view} id={id} />
      {techniques.length > 0 && <SectionLabel as="h3">Techniques</SectionLabel>}
      <div className="k-list--wrap">
        {techniques.map((technique) => {
          const masked = nameMasked({ recall: hidden, tour, chain }, technique.id, view);
          const to = technique.children[0];
          const mark = markOf(technique);
          return (
            <ListRow
              key={technique.id}
              leading={<CategoryAvatar type={technique.type} />}
              primary={
                masked ? (
                  HIDDEN_NAME
                ) : (
                  <StarredName name={technique.name} priority={technique.priority} />
                )
              }
              secondary={
                masked || to === undefined ? undefined : (
                  <span className="g-side__to">
                    <Icon icon={ArrowRight} size={16} />
                    {nameOf(view, to)}
                  </span>
                )
              }
              trailing={
                <span className="g-side__state">
                  {mark.due && <span className="g-due">due</span>}
                  <MasteryMarks marks={[mark]} size="md" />
                </span>
              }
              onClick={() => dispatch({ type: 'node/tap', id: technique.id })}
            />
          );
        })}
      </div>
    </div>
  );
}

/**
 * Rules (SPEC §7 "Rules") — the drill `/rules/drill`: spaced retrieval of the
 * rules. A session = the due questions (longest overdue first) then up to
 * 0 / 5 / 10 new ones in curriculum order, interleaved across federations,
 * capped at 20 — planned and FROZEN when it starts (an answer moves the
 * schedule, never the session under way). Focus: every federation (the
 * default, what the hub and Today count), or one (`?focus=<org>`, replaced
 * in the address); `?start=1` skips the choices and asks at once. Each answer is recorded at once (`recordRuleAnswer`, SM-2
 * at the question's current rev); the summary counts the right ones and
 * sends each miss to the page that teaches it. The session lives in
 * RulesScreen, which stays mounted across /rules/*: "Learn more" and a miss's
 * page, then Back, find it where it was. Never the Review tab's queue.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { itemRev } from '../../../shared/rules/itemRevs';
import type { RuleItem } from '../../../shared/rules/questions';
import { ORG_IDS, type OrgId } from '../../../shared/rules/types';
import { recordRuleAnswer } from '../../db/rules';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { Chip } from '../../ui/kit/Chip';
import { ListRow } from '../../ui/kit/ListRow';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { toast } from '../../ui/kit/Toast';
import { questionView } from './content/questions';
import { ORG_SHORT } from './content/labels';
import { QuestionCard, type QuestionAnswer } from './QuestionCard';
import { RULES_COPY as COPY } from './rulesCopy';
import { DRILL_MAX, drillCounts, drillItems, planDrill } from './rulesModel';
import { NEW_PER_SESSION, rulesNewPerSession, type NewPerSession } from './rulesPrefs';
import type { RulesData } from './useRulesData';

/** A drill session under way (or its summary, once `index` is past the end). */
export interface DrillSession {
  items: readonly RuleItem[];
  index: number;
  right: number;
  misses: readonly RuleItem[];
  /**
   * The history entry the session started on (`location.key`): Back and
   * Forward find it there; any fresh opening of the drill (the hub's Drill,
   * Today's card, "Drill this ruleset") is another entry and starts afresh
   * (review s3).
   */
  entryKey: string;
  /** The answer to the question on screen, once given — kept across "Learn more" and Back. */
  answered: QuestionAnswer | null;
  /** Focus moves to the step on screen once (Start, Next, Finish), never on a remount. */
  focusPending: boolean;
}

export interface DrillPageProps {
  data: RulesData;
  year: number;
  /** One federation's questions only; null = all three. */
  focus: OrgId | null;
  onFocus: (focus: OrgId | null) => void;
  /** The session held by RulesScreen (it outlives this page); null = the start screen. */
  session: DrillSession | null;
  onSession: (update: (session: DrillSession | null) => DrillSession | null) => void;
  /** The history entry on screen (`location.key`): a session started on another one is not shown. */
  entryKey: string;
  /** Opened to be started (`?start=1`): straight to the first question, once. */
  autoStart?: boolean;
  onAutoStarted?: () => void;
  onNavigate: (to: string) => void;
}

/** The session on screen: only the one started on this history entry. */
export function sessionHere(held: DrillSession | null, entryKey: string): DrillSession | null {
  return held !== null && held.entryKey === entryKey ? held : null;
}

/** A question is on screen (not the start, not the summary): the drill is running. */
export function drillRunning(session: DrillSession | null): session is DrillSession {
  return session !== null && session.index < session.items.length;
}

/** The summary's title, focused when it replaces the last question (focus never drops to the page). */
function SummaryTitle({ children, focus }: { children: string; focus: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
    // Mount only: a summary found again on Back keeps the restored scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <h2 className="ru-card__title" ref={ref} tabIndex={-1}>
      {children}
    </h2>
  );
}

export function DrillPage({
  data,
  year,
  focus,
  onFocus,
  session: held,
  onSession: setSession,
  entryKey,
  autoStart = false,
  onAutoStarted,
  onNavigate,
}: DrillPageProps) {
  const id = useId();
  const newLimit = rulesNewPerSession.use();
  const items = useMemo(() => drillItems(data.profile, year, focus), [data.profile, year, focus]);
  const counts = drillCounts(items, data.answers, new Date().toISOString(), newLimit);
  // Only the session started on this history entry (Back/Forward find it; a fresh opening doesn't).
  const session = sessionHere(held, entryKey);
  // Focus has moved (the child effects ran first): a remount later must not move it again.
  const focusPending = session?.focusPending === true;
  useEffect(() => {
    if (focusPending) setSession((s) => (s === null ? s : { ...s, focusPending: false }));
  }, [focusPending, setSession]);

  const start = (): void => {
    const planned = planDrill(items, data.answers, new Date().toISOString(), newLimit);
    setSession(() => ({
      items: planned,
      index: 0,
      right: 0,
      misses: [],
      entryKey,
      answered: null,
      focusPending: true,
    }));
  };

  // Before the paint, so the choices never flash under the first question.
  // With nothing to ask it stays on them: they say so.
  useLayoutEffect(() => {
    if (!autoStart) return;
    onAutoStarted?.();
    if (session === null && counts.due + counts.fresh > 0) start();
    // Once per opening: what the session holds is frozen when it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  if (session !== null) {
    const item = session.items[session.index];
    if (item === undefined) {
      return (
        <Card as="section" className="ru-card">
          <SummaryTitle focus={session.focusPending}>{COPY.drillDone}</SummaryTitle>
          <p className="ru-fact">{COPY.drillScore(session.right, session.items.length)}</p>
          {session.misses.length > 0 && (
            <>
              <SectionLabel as="h3">{COPY.drillMisses}</SectionLabel>
              <div className="k-list k-list--wrap">
                {session.misses.map((miss) => {
                  const view = questionView(miss);
                  return (
                    <ListRow
                      key={miss.id}
                      primary={view.prompt}
                      secondary={view.context ?? undefined}
                      chevron
                      onClick={() => onNavigate(view.learnMore)}
                    />
                  );
                })}
              </div>
            </>
          )}
          <p className="ru-hint">{COPY.drillComeBack}</p>
          <Button variant="secondary" full onClick={() => setSession(() => null)}>
            {COPY.drillAgain}
          </Button>
        </Card>
      );
    }
    return (
      <>
        {/* The bar above draws it; said once here as the question changes. */}
        <p className="k-visually-hidden" aria-live="polite">
          {COPY.questionOf(session.index + 1, session.items.length)}
        </p>
        <QuestionCard
          key={`${session.index}:${item.id}`}
          item={item}
          headingLevel={2}
          autoFocus={session.focusPending}
          initial={session.answered}
          keyboard
          docked
          onAnswered={(a) => {
            // Once per question: a card found again on Back comes back answered.
            if (session.answered !== null) return;
            setSession((s) =>
              s === null || s.answered !== null
                ? s
                : {
                    ...s,
                    answered: a,
                    right:
                      s.right + (a.right === true || (a.right === null && a.quality >= 3) ? 1 : 0),
                    misses:
                      a.right === false || (a.right === null && a.quality < 3)
                        ? [...s.misses, item]
                        : s.misses,
                  },
            );
            recordRuleAnswer({
              itemId: item.id,
              rev: itemRev(item.id),
              quality: a.quality,
              answer: a.answer,
            }).catch(() => toast(COPY.answerFailed, { kind: 'error' }));
          }}
          onNext={() =>
            setSession((s) =>
              s === null ? s : { ...s, index: s.index + 1, answered: null, focusPending: true },
            )
          }
          nextLabel={session.index + 1 === session.items.length ? COPY.drillFinish : COPY.next}
          onLearnMore={onNavigate}
        />
      </>
    );
  }

  const total = counts.due + counts.fresh;
  return (
    <>
      <section className="ru-section" aria-labelledby={`${id}-focus`}>
        <SectionLabel as="h2" id={`${id}-focus`}>
          {COPY.drillFocus}
        </SectionLabel>
        <div className="k-chips">
          <Chip selected={focus === null} onClick={() => onFocus(null)}>
            {COPY.drillAll}
          </Chip>
          {ORG_IDS.map((org) => (
            <Chip key={org} selected={focus === org} onClick={() => onFocus(org)}>
              {ORG_SHORT[org]}
            </Chip>
          ))}
        </div>
      </section>
      <section className="ru-section" aria-labelledby={`${id}-new`}>
        <SectionLabel as="h2" id={`${id}-new`}>
          {COPY.drillNewPerSession}
        </SectionLabel>
        <SegmentedControl
          ariaLabel={COPY.drillNewPerSession}
          options={NEW_PER_SESSION.map((n) => ({ value: String(n), label: String(n) }))}
          value={String(newLimit)}
          onChange={(value) => rulesNewPerSession.set(Number(value) as NewPerSession)}
        />
      </section>
      <Card as="section" className="ru-card">
        <p className="ru-fact">{COPY.drillCounts(counts.due, counts.fresh)}</p>
        {data.profile === null && total > 0 && <p className="ru-hint">{COPY.drillNoDivision}</p>}
        {counts.updated > 0 && <p className="ru-hint">{COPY.rulesUpdated(counts.updated)}</p>}
        {total === 0 ? (
          <p className="ru-hint">{data.profile === null ? COPY.divisionAsk : COPY.drillNothing}</p>
        ) : (
          <Button full onClick={start}>
            {COPY.drillStart(Math.min(total, DRILL_MAX))}
          </Button>
        )}
      </Card>
    </>
  );
}

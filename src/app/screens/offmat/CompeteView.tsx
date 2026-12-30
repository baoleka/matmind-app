/**
 * Off the mat — the Compete view (SPEC §7 "Off the mat", Compete), the
 * planner's "Compét": the competition to prepare for — its countdown, the
 * D-21 track and what this week's off-mat work is, the checklist by phase
 * (today's group open), the game plan (folded once written), and once it is
 * over the review and "Archive and plan the next one" —, the other current
 * competitions a tap away. What there is to look up is folded under it: how
 * the off-mat weeks adapt, the D-Day routine (open on its eve and its day,
 * with Breathing 4/6 on the timer), the margins under each federation's
 * weight class and its weigh-in rules, the competition rhythm with the past
 * ones.
 *
 * Every input is an `offmat_entries` row of the competition's `comp:<ULID>`
 * scope (the gi weight is the profile's); the afternoon weight typed here is
 * a calculator, kept on this screen only, as in the planner.
 */
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { addDays, daysBetween, isDayKey, isoWeekOf } from '../../../shared/day';
import {
  activeCompetition,
  archivedCompetitions,
  checklistGroups,
  currentCompetitions,
  latestAfternoonWeight,
  trackPosition,
  weeksSinceLastCompetition,
  weightRows,
  type ChecklistGroup,
  type ChecklistPhase,
  type WeightStatus,
} from '../../../shared/offmatComp';
import {
  COMP_NAME_MAX,
  COMP_TYPE_IDS,
  PLAN_TEXT_MAX,
  PROFILE_SCOPE,
  type CompCheckId,
  type CompPlanId,
  type CompTypeId,
} from '../../../shared/offmatEntry';
import { phaseOf, type Competition, type OffmatData, type Phase } from '../../../shared/offmatWeek';
import {
  createCompetition,
  flushOffmatDrafts,
  setCompetitionState,
  setOffmatEntries,
} from '../../db/offmat';
import { COMP_TYPE_RULES } from '../../../shared/rules/compTypes';
import type { OrgId } from '../../../shared/rules/types';
import { haptic } from '../../pwa/haptics';
import { ChevronDown, Icon } from '../../ui/icons';
import { Badge, type BadgeVariant } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { ConfirmButton } from '../../ui/kit/ConfirmButton';
import { Disclosure } from '../../ui/kit/Disclosure';
import { Field } from '../../ui/kit/Field';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { toast } from '../../ui/kit/Toast';
import { PhaseTrack } from './charts';
import {
  DraftTextField,
  NotesBox,
  NumberField,
  parseNumberInput,
  radioKeyTarget,
} from './OffmatFields';
import { OFFMAT_COMPETE_COPY as COPY } from './offmatCopy';
import { dateLong, formatNumber } from './offmatFormat';
import { revealById, revealCard } from './offmatReveal';
import { runOffmatWrite } from './offmatWrite';
import {
  COMP_CHECK_ITEM,
  COMP_RHYTHM,
  COMP_TYPE_LABEL,
  GI_LOW_RESIDUE,
  NO_CUT,
  NOGI_ABOVE,
  PHASE_COPY,
  WEIGH_IN_CHECKED,
  WEIGH_IN_RULES,
  WEIGHT_ADVICE,
  WEIGHT_ROW_NAME,
} from './researchCopy';
import { useOptimisticValue } from './useOptimisticValue';

export interface CompeteViewProps {
  data: OffmatData;
  todayKey: string;
  /** Opened for the margins by federation (the weigh-in's link): that fold open, in view. */
  margins?: boolean;
  /** "Breathing 4/6 on the timer". */
  onBreathing: () => void;
  /** "Rules for this event": the federation's rulebook in the Rules section. */
  onRules?: (org: OrgId) => void;
}

const GROUP_TITLE: Readonly<Record<ChecklistPhase, string>> = {
  prep: COPY.groupPrep,
  build: COPY.groupBuild,
  taper: COPY.groupTaper,
  day: COPY.groupDay,
};

const compName = (comp: Competition): string => comp.name ?? COMP_TYPE_LABEL[comp.type];

/** The titles a tap here brings into view: the competition shown, its form, a new one's. */
const SHOWN_ID = 'om-cd-name';
const EDIT_ID = 'om-cf-edit';
const NEW_ID = 'om-cf-new';

// ─── The form ────────────────────────────────────────────────────────────────

function CompForm({
  comp,
  todayKey,
  onSaved,
  onCancel,
  onGone,
}: {
  /** The competition edited; null adds one. */
  comp: Competition | null;
  todayKey: string;
  /** Once the write landed: its scope, and whether it was added. */
  onSaved: (scope: string, added: boolean) => void;
  onCancel?: () => void;
  /** It was deleted: Compete moves on. */
  onGone?: () => void;
}) {
  const [name, setName] = useState(comp?.name ?? '');
  const [date, setDate] = useState(comp?.date ?? '');
  const [type, setType] = useState<CompTypeId>(comp?.type ?? 'ibjjf-gi');
  // What the form showed when it opened. Saving writes only the inputs
  // changed since: the other device (or tab) may have changed another one
  // meanwhile, and writing the form's old copy back reverted it (max review
  // run 2, CompeteView.tsx:137; SPEC §3 "two devices editing different
  // inputs never overwrite each other").
  const [opened] = useState(() => ({
    name: (comp?.name ?? '').trim(),
    date: comp?.date ?? '',
    type: comp?.type ?? null,
  }));
  /** A save in flight: a second submit adds no second competition (review s5). */
  const [saving, setSaving] = useState(false);
  const typeButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const titleId = comp === null ? NEW_ID : EDIT_ID;
  const min = addDays(todayKey, -7);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (saving) return;
    if (!isDayKey(date)) {
      toast(COPY.needDate);
      return;
    }
    // The date's `min`, which `noValidate` leaves to us: no new date before
    // D-7; an old competition keeps its own when edited (review s5) — the
    // date the form opened on, the one an untouched input leaves unwritten
    // (B5 review round 1: the live date refused it once the other device
    // had changed it meanwhile).
    if (date < min && (comp === null || date !== opened.date)) {
      toast(COPY.dateFrom(dateLong(min)));
      return;
    }
    const trimmed = name.trim().slice(0, COMP_NAME_MAX);
    const write =
      comp === null
        ? createCompetition({ name: trimmed, date, type })
        : setOffmatEntries([
            ...(trimmed !== opened.name
              ? [{ scope: comp.scope, key: 'name', value: trimmed === '' ? null : trimmed }]
              : []),
            ...(date !== opened.date ? [{ scope: comp.scope, key: 'date', value: date }] : []),
            ...(type !== opened.type ? [{ scope: comp.scope, key: 'type', value: type }] : []),
          ]).then(() => comp.scope);
    setSaving(true);
    // Closed and said only once it landed: a failed write keeps the form
    // and what was typed in it (review s5).
    runOffmatWrite(
      write
        .then((scope) => {
          onSaved(scope, comp === null);
          toast(COPY.saved);
        })
        .finally(() => setSaving(false)),
    );
  };

  return (
    <section className="k-card om-card" aria-labelledby={titleId}>
      <h3 className="om-card__title" id={titleId} tabIndex={-1}>
        {comp === null ? COPY.formNew : COPY.formEdit}
      </h3>
      {comp === null && <p className="om-card__hint">{COPY.formHint}</p>}
      <form className="om-form" onSubmit={submit} noValidate>
        <Field label={COPY.name} htmlFor="om-cf-name" className="om-field">
          <input
            id="om-cf-name"
            className="k-input"
            type="text"
            autoComplete="off"
            maxLength={COMP_NAME_MAX}
            value={name}
            placeholder={COPY.namePlaceholder}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={COPY.date} htmlFor="om-cf-date" className="om-field">
          <input
            id="om-cf-date"
            className="k-input om-date k-num"
            type="date"
            required
            min={min}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <fieldset className="om-fieldset">
          <legend className="k-field__label">{COPY.event}</legend>
          <div
            className="om-choices"
            role="radiogroup"
            aria-label={COPY.event}
            onKeyDown={(e) => {
              // APG radio group, one tab stop: the arrows move and pick (review s5).
              const next = radioKeyTarget(e, COMP_TYPE_IDS.indexOf(type), COMP_TYPE_IDS.length);
              const id = next === null ? undefined : COMP_TYPE_IDS[next];
              if (next === null || id === undefined) return;
              e.preventDefault();
              setType(id);
              typeButtons.current[next]?.focus();
            }}
          >
            {COMP_TYPE_IDS.map((id, i) => (
              <button
                key={id}
                ref={(el) => {
                  typeButtons.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={type === id}
                tabIndex={type === id ? 0 : -1}
                className={type === id ? 'om-choice is-on' : 'om-choice'}
                onClick={() => {
                  haptic('tick');
                  setType(id);
                }}
              >
                {COMP_TYPE_LABEL[id]}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="om-form__actions">
          <Button type="submit" loading={saving}>
            {comp === null ? COPY.add : COPY.save}
          </Button>
          {onCancel !== undefined && (
            <Button variant="ghost" onClick={onCancel}>
              {COPY.cancel}
            </Button>
          )}
        </div>
      </form>
      {comp !== null && onGone !== undefined && (
        <ConfirmButton
          label={COPY.delete}
          armedLabel={COPY.deleteArmed}
          variant="secondary"
          onConfirm={() => {
            runOffmatWrite(
              setCompetitionState(comp.scope, 'deleted').then(() => {
                toast(COPY.deleted);
                onGone();
              }),
            );
          }}
        />
      )}
    </section>
  );
}

// ─── The competition ─────────────────────────────────────────────────────────

function CountdownCard({
  comp,
  todayKey,
  onEdit,
  onGone,
  onRules,
}: {
  comp: Competition;
  todayKey: string;
  onEdit: () => void;
  /** It was archived: Compete moves on. */
  onGone: () => void;
  onRules?: (org: OrgId) => void;
}) {
  const rules = COMP_TYPE_RULES[comp.type];
  const date = comp.date ?? todayKey;
  const days = daysBetween(todayKey, date);
  const past = days < 0;
  const track = trackPosition(days);
  const phase = phaseOf(days);
  const archive = (): void => {
    // The review typed just now goes with it.
    void flushOffmatDrafts();
    runOffmatWrite(
      setCompetitionState(comp.scope, 'archived').then(() => {
        toast(COPY.archived);
        onGone();
      }),
    );
  };
  return (
    <section className="k-card om-card om-cd" aria-labelledby={SHOWN_ID}>
      <div className="om-cd__head">
        <p className="om-cd__days">{past ? COPY.over : COPY.countdown(days)}</p>
        <div className="om-cd__info">
          <h3 className="om-card__title" id={SHOWN_ID} tabIndex={-1}>
            {compName(comp)}
          </h3>
          <p className="om-card__hint">{COPY.meta(COMP_TYPE_LABEL[comp.type], dateLong(date))}</p>
        </div>
      </div>
      {!past && days <= 21 && (
        <PhaseTrack
          current={track.current}
          marker={track.marker}
          flip={track.flip}
          labels={[COPY.trackD21, COPY.trackD14, COPY.trackD7, COPY.trackDay]}
          todayLabel={COPY.today}
        />
      )}
      {days > 21 && <p className="om-card__hint">{COPY.notYet(dateLong(addDays(date, -21)))}</p>}
      {phase !== 'normal' && (
        <div className="om-cd__week">
          <h4 className="om-cd__weekhead">{days === 0 ? COPY.today : COPY.thisWeek}</h4>
          <p>{days === 0 ? COPY.dayWeek : phaseBody(phase, comp)}</p>
        </div>
      )}
      {past && (
        <div className="om-field">
          <label className="k-field__label" htmlFor="om-cd-result" id="om-cd-result-label">
            {COPY.review}
          </label>
          <NotesBox
            id="om-cd-result"
            labelledBy="om-cd-result-label"
            placeholder={COPY.reviewPlaceholder}
            scope={comp.scope}
            inputKey="result"
            stored={comp.result}
            maxLength={PLAN_TEXT_MAX}
          />
        </div>
      )}
      <div className="om-cd__actions">
        {past && <Button onClick={archive}>{COPY.archive}</Button>}
        {!past && rules !== undefined && onRules !== undefined && (
          <Button variant="secondary" onClick={() => onRules(rules.org)}>
            {rules.org === 'adcc' ? COPY.rulesForEventAdcc : COPY.rulesForEvent}
          </Button>
        )}
        <Button variant="ghost" onClick={onEdit}>
          {COPY.edit}
        </Button>
      </div>
    </section>
  );
}

/** What a phase asks off the mat, the low-residue diet with an IBJJF gi taper. */
function phaseBody(phase: Exclude<Phase, 'normal'>, comp: Competition): string {
  const diet = phase === 'taper' && comp.type === 'ibjjf-gi' ? ` ${GI_LOW_RESIDUE}` : '';
  return `${PHASE_COPY[phase].body}${diet}`;
}

function Phases({ comp, todayKey }: { comp: Competition; todayKey: string }) {
  const days = daysBetween(todayKey, comp.date ?? todayKey);
  const phase = phaseOf(days);
  const rows = ['prep', 'build', 'taper', 'recovery'] as const;
  return (
    <dl className="om-phases">
      {rows.map((p) => (
        <div
          key={p}
          className={
            p === phase || (p === 'taper' && phase === 'eve') ? 'om-phase is-now' : 'om-phase'
          }
        >
          <dt>{PHASE_COPY[p].title}</dt>
          <dd>{phaseBody(p, comp)}</dd>
        </div>
      ))}
    </dl>
  );
}

function CheckItem({ scope, id, done }: { scope: string; id: CompCheckId; done: boolean }) {
  const on = useOptimisticValue(done);
  const inputId = `om-cc-${id}`;
  return (
    <li className="om-check-item">
      <input
        type="checkbox"
        id={inputId}
        className="om-check__box"
        checked={on.value}
        onChange={(e) => {
          haptic('tick');
          const next = e.target.checked;
          on.run(next, () =>
            setOffmatEntries([{ scope, key: `check.${id}`, value: next ? true : null }]),
          );
        }}
      />
      <label htmlFor={inputId}>{COMP_CHECK_ITEM[id]}</label>
    </li>
  );
}

function ChecklistCard({ comp, todayKey }: { comp: Competition; todayKey: string }) {
  const groups: ChecklistGroup[] = checklistGroups(comp, todayKey);
  return (
    <section className="k-card om-card" aria-labelledby="om-cd-checklist">
      <h3 className="om-card__title" id="om-cd-checklist">
        {COPY.checklistTitle}
      </h3>
      {groups.map((g) => (
        <details key={g.phase} className="om-acc" open={g.current}>
          <summary className="k-disc__head">
            <span className="k-disc__label om-acc__title">
              {GROUP_TITLE[g.phase]}
              {g.current && <Badge variant="info">{COPY.now}</Badge>}
            </span>
            <span className="k-disc__meta">{COPY.checked(g.done, g.items.length)}</span>
            <Icon icon={ChevronDown} size={20} className="k-disc__chevron" />
          </summary>
          <ul className="om-checks">
            {g.items.map((item) => (
              <CheckItem key={item.id} scope={comp.scope} id={item.id} done={item.done} />
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}

const PLAN_FIELDS: readonly { id: CompPlanId; label: string; placeholder: string }[] = [
  { id: 'entry', label: COPY.planEntry, placeholder: COPY.planEntryPlaceholder },
  { id: 'target1', label: COPY.planTarget1, placeholder: COPY.planTarget1Placeholder },
  { id: 'target2', label: COPY.planTarget2, placeholder: COPY.planTarget2Placeholder },
  { id: 'exit', label: COPY.planExit, placeholder: COPY.planExitPlaceholder },
];

function PlanCard({ comp }: { comp: Competition }) {
  const written = PLAN_FIELDS.filter((f) => (comp.plan[f.id] ?? '') !== '').length;
  return (
    <section className="k-card om-fold">
      {/* Open until it is written; then it is there to read again. */}
      <Disclosure
        label={COPY.planTitle}
        meta={COPY.planWritten(written)}
        defaultOpen={written < PLAN_FIELDS.length}
      >
        <div className="om-fold__body">
          <p className="om-card__hint">{COPY.planHint}</p>
          {PLAN_FIELDS.map((f) => (
            <DraftTextField
              key={f.id}
              id={`om-plan-${f.id}`}
              label={f.label}
              placeholder={f.placeholder}
              scope={comp.scope}
              inputKey={`plan.${f.id}`}
              stored={comp.plan[f.id] ?? null}
              maxLength={PLAN_TEXT_MAX}
            />
          ))}
        </div>
      </Disclosure>
    </section>
  );
}

function Others({
  comps,
  todayKey,
  onShow,
}: {
  comps: readonly Competition[];
  todayKey: string;
  onShow: (scope: string) => void;
}) {
  return (
    <section className="k-card om-card" aria-labelledby="om-cd-others">
      <h3 className="om-card__title" id="om-cd-others">
        {COPY.others}
      </h3>
      <ul className="om-others">
        {comps.map((c) => {
          const date = c.date ?? todayKey;
          const days = daysBetween(todayKey, date);
          return (
            <li key={c.scope} className="om-others__row">
              <span className="k-num">
                {days > 0
                  ? COPY.otherAhead(compName(c), days, dateLong(date))
                  : days === 0
                    ? COPY.otherToday(compName(c))
                    : COPY.otherBehind(compName(c), -days)}
              </span>
              <Button variant="ghost" onClick={() => onShow(c.scope)}>
                {COPY.show}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ─── To look up ────────────────────────────────────────────────────────────

function Routine({ onBreathing }: { onBreathing: () => void }) {
  const day: CompCheckId[] = ['j1', 'j2', 'j3', 'j4', 'j5'];
  return (
    <>
      <ol className="om-routine">
        {day.map((id) => (
          <li key={id}>{COMP_CHECK_ITEM[id]}</li>
        ))}
      </ol>
      <div>
        <Button variant="secondary" onClick={onBreathing}>
          {COPY.breathing}
        </Button>
      </div>
    </>
  );
}

const WEIGHT_STATUS: Readonly<Record<WeightStatus, { variant: BadgeVariant; label: string }>> = {
  ok: { variant: 'positive', label: COPY.statusOk },
  warn: { variant: 'warning', label: COPY.statusWarn },
  bad: { variant: 'danger', label: COPY.statusBad },
  above: { variant: 'info', label: COPY.statusAbove },
  none: { variant: 'neutral', label: COPY.statusNone },
};

function Weight({ data }: { data: OffmatData }) {
  const latest = latestAfternoonWeight(data);
  /** The calculator's text; null = the latest afternoon weigh-in. */
  const [typed, setTyped] = useState<string | null>(null);
  /** The gi weight as it is typed, until the store holds it (review s5). */
  const [giTyped, setGiTyped] = useState<{ value: number | null } | null>(null);
  if (giTyped !== null && giTyped.value === data.profile.gi) setGiTyped(null);
  const gi = giTyped === null ? data.profile.gi : giTyped.value;
  // Cleared, the calculator goes back to the latest weigh-in (the planner's).
  const blank = typed === null || typed.trim() === '';
  const parsed = blank ? (latest?.weight ?? null) : parseNumberInput(typed);
  const weight =
    parsed !== null && !Number.isNaN(parsed) && parsed >= 30 && parsed <= 250 ? parsed : null;
  const text = typed ?? (latest === null ? '' : formatNumber(latest.weight, 1));
  const rows = weight === null ? [] : weightRows(weight, gi);
  return (
    <>
      <div className="om-pair">
        <Field label={COPY.weightNow} htmlFor="om-calc-weight" className="om-field">
          <span className="om-num">
            <input
              id="om-calc-weight"
              className="k-input om-num__input k-num"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={text}
              placeholder={COPY.weightPlaceholder}
              onChange={(e) => setTyped(e.target.value)}
            />
            <span className="om-num__unit">{COPY.kg}</span>
          </span>
        </Field>
        <NumberField
          id="om-calc-gi"
          label={COPY.giWeight}
          scope={PROFILE_SCOPE}
          inputKey="gi"
          value={data.profile.gi}
          unit={COPY.kg}
          decimals={1}
          min={0.5}
          max={5}
          placeholder={COPY.giPlaceholder}
          onInput={(value) => setGiTyped(value === undefined ? null : { value })}
        />
      </div>
      {latest !== null && blank && (
        <p className="om-card__hint">{COPY.lastWeight(isoWeekOf(latest.monday).week)}</p>
      )}
      <div aria-live="polite">
        {weight === null ? (
          <p className="om-card__hint">{COPY.noWeight}</p>
        ) : (
          <ul className="om-weights">
            {rows.map((r) => (
              <li key={r.id} className="om-weights__row">
                <span className="om-weights__name">{WEIGHT_ROW_NAME[r.id]}</span>
                <Badge variant={WEIGHT_STATUS[r.status].variant}>
                  {WEIGHT_STATUS[r.status].label}
                  {' · '}
                  {r.margin === null
                    ? COPY.giUnknown
                    : r.margin >= 0
                      ? COPY.margin(formatNumber(r.margin, 1))
                      : COPY.overBy(formatNumber(-r.margin, 1))}
                </Badge>
                <span className="om-weights__advice">
                  {r.advice === 'nogiAbove'
                    ? NOGI_ABOVE(formatNumber(r.toLose ?? 0, 1))
                    : WEIGHT_ADVICE[r.advice]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="om-rule">
        <strong>{NO_CUT.lead}</strong> {NO_CUT.body}{' '}
        <a href={NO_CUT.studyUrl} target="_blank" rel="noopener noreferrer">
          {NO_CUT.study}
        </a>
        {NO_CUT.tail}
      </p>
    </>
  );
}

function WeighInRules() {
  return (
    <div className="om-weighin">
      <dl>
        {(['ibjjf', 'ofj', 'jjif'] as const).map((k) => (
          <div key={k}>
            <dt>{WEIGH_IN_RULES[k].who}</dt>
            <dd>{WEIGH_IN_RULES[k].rule}</dd>
          </div>
        ))}
      </dl>
      <p className="om-card__hint">{WEIGH_IN_CHECKED}</p>
    </div>
  );
}

function Rhythm({ data, todayKey }: { data: OffmatData; todayKey: string }) {
  const past = archivedCompetitions(data, todayKey);
  const weeks = weeksSinceLastCompetition(data, todayKey);
  return (
    <>
      <p className="om-card__hint">
        {COMP_RHYTHM}
        {weeks === null ? '' : ` ${COPY.lastComp(weeks)}`}
      </p>
      {past.length > 0 && (
        <ul className="om-past">
          {past.map((c) => (
            <li key={c.scope}>
              <strong>{compName(c)}</strong> · {dateLong(c.date ?? todayKey)}
              {c.result !== null && <span className="om-past__result">{c.result}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The fold of the weight classes: where the weigh-in's link goes. */
const WEIGHT_ID = 'om-cd-weight';

/** The research and the rules: folded, each a tap away. */
function Reference({
  data,
  comp,
  todayKey,
  margins,
  onBreathing,
}: {
  data: OffmatData;
  comp: Competition | null;
  todayKey: string;
  margins: boolean;
  onBreathing: () => void;
}) {
  const date = comp?.date ?? null;
  const days = date === null ? null : daysBetween(todayKey, date);
  useEffect(() => {
    if (margins) revealById(WEIGHT_ID);
  }, [margins]);
  const fold = (title: string, body: ReactNode, open = false, id?: string): ReactNode => (
    <div className="om-fold" id={id} tabIndex={id === undefined ? undefined : -1}>
      <Disclosure label={title} defaultOpen={open}>
        <div className="om-fold__body">{body}</div>
      </Disclosure>
    </div>
  );
  return (
    <section className="om-ref" aria-labelledby="om-ref-title">
      <SectionLabel as="h3" id="om-ref-title">
        {COPY.reference}
      </SectionLabel>
      <div className="k-card om-ref__list">
        {comp !== null && fold(COPY.phasesTitle, <Phases comp={comp} todayKey={todayKey} />)}
        {fold(COPY.routineTitle, <Routine onBreathing={onBreathing} />, days === 0 || days === 1)}
        {fold(COPY.weightTitle, <Weight data={data} />, margins, WEIGHT_ID)}
        {fold(COPY.weighInTitle, <WeighInRules />)}
        {fold(COPY.rhythmTitle, <Rhythm data={data} todayKey={todayKey} />)}
      </div>
    </section>
  );
}

// ─── The view ────────────────────────────────────────────────────────────────

type Mode = 'view' | 'edit' | 'new';

export function CompeteView({
  data,
  todayKey,
  margins = false,
  onBreathing,
  onRules,
}: CompeteViewProps) {
  /** A competition the user picked among the current ones; null = Compete's own choice. */
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  /**
   * A competition just added, until the store brings it back: no form flash
   * meanwhile — and only until then, so one deleted on another device later
   * leaves the form, never a blank view (review s5).
   */
  const [adding, setAdding] = useState<string | null>(null);
  const current = currentCompetitions(data, todayKey);
  if (adding !== null && current.some((c) => c.scope === adding)) setAdding(null);
  const chosen = picked === null ? undefined : current.find((c) => c.scope === picked);
  const shown = chosen ?? activeCompetition(data, todayKey);
  const others = current.filter((c) => c !== shown);
  const landing = adding !== null && shown === null && mode === 'view';

  // What the last tap put at the top, often from far down the page: brought
  // into view, with the focus, once it is there (a competition just added is
  // not until the query has read it).
  const coming = useRef<string | null>(null);
  useEffect(() => {
    if (coming.current === null || adding !== null) return;
    revealCard(coming.current);
    coming.current = null;
  });
  const go = (to: 'view' | 'edit' | 'new'): void => {
    coming.current = to === 'view' ? SHOWN_ID : to === 'edit' ? EDIT_ID : NEW_ID;
    setMode(to);
  };

  const saved = (scope: string, added: boolean): void => {
    setPicked(scope);
    if (added) setAdding(scope);
    go('view');
  };

  let main = null;
  if (mode === 'new' || (shown === null && !landing)) {
    main = (
      <CompForm
        key="new"
        comp={null}
        todayKey={todayKey}
        onSaved={saved}
        onCancel={shown === null ? undefined : () => go('view')}
      />
    );
  } else if (mode === 'edit' && shown !== null) {
    main = (
      <CompForm
        key={shown.scope}
        comp={shown}
        todayKey={todayKey}
        onSaved={saved}
        onCancel={() => go('view')}
        onGone={() => {
          setPicked(null);
          setMode('view');
        }}
      />
    );
  } else if (shown !== null) {
    // Keyed: another competition starts afresh, no typed review carried over
    // (review s5).
    main = (
      <CountdownCard
        key={shown.scope}
        comp={shown}
        todayKey={todayKey}
        onEdit={() => go('edit')}
        onGone={() => setPicked(null)}
        onRules={onRules}
      />
    );
  }

  return (
    <div className="om-comp">
      {/* The view switch above says it; the cards' titles hang from it. */}
      <h2 className="k-visually-hidden">{COPY.title}</h2>
      {main}
      {shown !== null && mode === 'view' && (
        <>
          <Fragment key={shown.scope}>
            <ChecklistCard comp={shown} todayKey={todayKey} />
            <PlanCard comp={shown} />
          </Fragment>
          {others.length > 0 && (
            <Others
              comps={others}
              todayKey={todayKey}
              onShow={(scope) => {
                setPicked(scope);
                go('view');
              }}
            />
          )}
          <div>
            <Button variant="ghost" onClick={() => go('new')}>
              {COPY.addAnother}
            </Button>
          </div>
        </>
      )}
      <Reference
        data={data}
        comp={mode === 'view' ? shown : null}
        todayKey={todayKey}
        margins={margins}
        onBreathing={onBreathing}
      />
    </div>
  );
}

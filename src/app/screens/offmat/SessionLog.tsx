/**
 * A done session's log (SPEC §7 "Off the mat", Week): the day it was done,
 * its RPE, then by kind — the 4×4's distances per interval, flat or hill, and
 * the two heart rates (recovery derived); the HIIT's rounds per block and
 * blocks; the circuit's pull variant and reps per exercise. Every input is
 * its own `offmat_entries` row.
 */
import { setOffmatEntries } from '../../db/offmat';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import {
  MAX_RUN_INTERVALS,
  type ForceId,
  type OffmatValue,
  type PullVariant,
  type RunId,
} from '../../../shared/offmatEntry';
import {
  FORCE_EXERCISES,
  hrRecovery,
  type ForceKey,
  type PlannedSession,
  type WeekLog,
} from '../../../shared/offmatWeek';
import { NumberField, RpeScale, Stepper } from './OffmatFields';
import { OFFMAT_LOG_COPY as COPY } from './offmatCopy';
import { weekdayShort } from './offmatFormat';
import { FORCE_EXERCISE, FORCE_UNIT, PULL_VARIANT_NAME } from './researchCopy';
import { useOptimisticValue } from './useOptimisticValue';

export interface SessionLogProps {
  monday: string;
  session: PlannedSession;
  log: WeekLog;
  /** The reps last logged, by exercise (`lastForce`): what to beat, shown in the circuit's empty boxes. */
  lastReps?: Partial<Record<ForceKey, number>>;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

function writer(monday: string) {
  return (key: string, value: OffmatValue | null): Promise<number> =>
    setOffmatEntries([{ scope: monday, key, value }]);
}

function DoneOn({ monday, session }: { monday: string; session: PlannedSession }) {
  const write = writer(monday);
  const day = useOptimisticValue(session.doneDay);
  return (
    <div className="om-log__row">
      <span className="k-field__label">{COPY.doneOn}</span>
      <SegmentedControl
        ariaLabel={COPY.doneOn}
        options={DAYS.map((d) => ({ value: String(d), label: weekdayShort(d) }))}
        value={String(day.value ?? session.day)}
        onChange={(v) => {
          const next = Number(v);
          day.run(next, () => write(`done.${session.session.id}`, next));
        }}
      />
    </div>
  );
}

function RunLog({ monday, session, log }: SessionLogProps) {
  const write = writer(monday);
  const run = session.session.id as RunId;
  const distances = log.dist[run];
  const filled = distances.reduce<number>((last, v, i) => (v !== null ? i + 1 : last), 0);
  const count = Math.min(Math.max(session.dose.rounds, filled), MAX_RUN_INTERVALS);
  const hill = useOptimisticValue(log.hill[run]);
  const recovery = hrRecovery(log, run);
  return (
    <>
      <fieldset className="om-fieldset">
        <legend className="k-field__label">{COPY.distances}</legend>
        <div className="om-dist">
          {Array.from({ length: count }, (_, i) => (
            <NumberField
              key={i}
              id={`om-dist-${run}-${i}`}
              label={COPY.interval(i + 1)}
              value={distances[i] ?? null}
              placeholder={COPY.intervalShort(i + 1)}
              min={1}
              max={2500}
              scope={monday}
              inputKey={`dist.${run}.${i}`}
            />
          ))}
        </div>
      </fieldset>
      <div className="om-log__row">
        <span className="k-field__label" id={`om-course-${run}`}>
          {COPY.course}
        </span>
        <SegmentedControl
          ariaLabel={COPY.course}
          options={[
            { value: 'flat', label: COPY.flat },
            { value: 'hill', label: COPY.hill },
          ]}
          value={hill.value ? 'hill' : 'flat'}
          onChange={(v) => {
            const on = v === 'hill';
            hill.run(on, () => write(`hill.${run}`, on ? true : null));
          }}
        />
      </div>
      <div className="om-pair">
        <NumberField
          id={`om-hr-end-${run}`}
          label={COPY.hrEnd}
          value={log.hr[run].end}
          unit={COPY.bpm}
          min={30}
          max={250}
          scope={monday}
          inputKey={`hr.${run}.end`}
        />
        <NumberField
          id={`om-hr-after-${run}`}
          label={COPY.hrAfter}
          value={log.hr[run].after}
          unit={COPY.bpm}
          min={30}
          max={250}
          scope={monday}
          inputKey={`hr.${run}.after`}
        />
      </div>
      <p className="om-derived" aria-live="polite">
        {COPY.recovery(recovery === null ? '—' : `${recovery} ${COPY.bpm}`, log.hill[run])}
      </p>
    </>
  );
}

function HiitLog({ monday, session, log }: SessionLogProps) {
  const both = (key: 'hiit.rounds' | 'hiit.blocks', value: number, other: number) =>
    setOffmatEntries([
      { scope: monday, key, value },
      // The other count, at what the stepper showed, unless one is logged.
      {
        scope: monday,
        key: key === 'hiit.rounds' ? 'hiit.blocks' : 'hiit.rounds',
        value: other,
        ifAbsent: true,
      },
    ]);
  const rounds = log.hiit.rounds ?? 8;
  const blocks = log.hiit.blocks ?? session.dose.blocks;
  return (
    <div className="om-pair">
      <Stepper
        label={COPY.roundsPerBlock}
        value={log.hiit.rounds}
        fallback={8}
        min={4}
        max={12}
        fewer={COPY.fewerRounds}
        more={COPY.moreRounds}
        write={(v) => both('hiit.rounds', v, blocks)}
      />
      <Stepper
        label={COPY.blocksDone}
        value={log.hiit.blocks}
        fallback={session.dose.blocks}
        min={1}
        max={4}
        fewer={COPY.fewerBlocks}
        more={COPY.moreBlocks}
        write={(v) => both('hiit.blocks', v, rounds)}
      />
    </div>
  );
}

function ForceLog({ monday, session, log, lastReps = {} }: SessionLogProps) {
  const write = writer(monday);
  const id = session.session.id as ForceId;
  const entry = log.force[id];
  const variant = useOptimisticValue<PullVariant>(entry.pullVariant ?? 'pullup');
  return (
    <>
      <div className="om-log__row">
        <span className="k-field__label">{COPY.pullVariant}</span>
        <SegmentedControl
          ariaLabel={COPY.pullVariant}
          options={[
            { value: 'pullup', label: PULL_VARIANT_NAME.pullup },
            { value: 'row', label: PULL_VARIANT_NAME.row },
          ]}
          value={variant.value}
          onChange={(v) => {
            variant.run(v, () => write(`force.${id}.pullVariant`, v));
          }}
        />
      </div>
      <table className="om-table">
        <thead>
          <tr>
            <th scope="col" id={`om-fx-${id}-ex`}>
              {COPY.exercise}
            </th>
            <th scope="col" id={`om-fx-${id}-n`}>
              {COPY.perRound}
            </th>
          </tr>
        </thead>
        <tbody>
          {FORCE_EXERCISES.map(({ id: exercise, unit }) => {
            const rowId = `om-fx-${id}-${exercise}`;
            const name =
              exercise === 'pull'
                ? PULL_VARIANT_NAME[variant.value]
                : FORCE_EXERCISE[exercise].name;
            const last =
              lastReps[exercise === 'pull' ? (`pull_${variant.value}` as const) : exercise];
            return (
              <tr key={exercise}>
                <th scope="row" id={rowId} className="om-table__name">
                  {name}
                  <small>{COPY.unitPerRound(FORCE_UNIT[unit])}</small>
                </th>
                <td>
                  <NumberField
                    id={`${rowId}-input`}
                    label={name}
                    labelledBy={`${rowId} om-fx-${id}-n`}
                    value={entry.reps[exercise] ?? null}
                    placeholder={last === undefined ? undefined : COPY.lastReps(last)}
                    min={0}
                    max={999}
                    scope={monday}
                    inputKey={`force.${id}.${exercise}`}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

export function SessionLog({ monday, session, log, lastReps }: SessionLogProps) {
  const write = writer(monday);
  const kind = session.session.kind;
  return (
    // A plain section: one region landmark per done log would repeat "Your log".
    <section className="om-log">
      <h4 className="om-log__title" id={`om-log-${session.session.id}`} tabIndex={-1}>
        {COPY.title}
      </h4>
      <DoneOn monday={monday} session={session} />
      <div className="om-log__rpe">
        <span className="k-field__label">{COPY.sessionRpe}</span>
        <RpeScale
          label={COPY.sessionRpe}
          value={log.rpe[session.session.id] ?? null}
          write={(v) => write(`rpe.${session.session.id}`, v)}
        />
      </div>
      {kind === 'run' && <RunLog monday={monday} session={session} log={log} />}
      {kind === 'hiit' && <HiitLog monday={monday} session={session} log={log} />}
      {kind === 'force' && (
        <ForceLog monday={monday} session={session} log={log} lastReps={lastReps} />
      )}
    </section>
  );
}

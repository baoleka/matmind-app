/**
 * Off the mat — the Progress view (SPEC §7 "Off the mat", Progress), the
 * planner's "Progrès": the last twelve weeks as three tiles (weeks tracked,
 * the share of the planned off-mat sessions done, the mean load), two weekly
 * bar charts (that share; the load with the mean of the four weeks before
 * and its > 30 % flags), the indicators — 4×4 pace, both runs, heart-rate
 * recovery, HIIT rounds, the strength circuit, the afternoon weight — each
 * with its target, verdict and sparkline, and every value in a table.
 * Before the first logged week: what will be tracked, and a way to start.
 */
import { isoWeekOf } from '../../../shared/day';
import {
  INDICATORS,
  progressModel,
  type IndicatorStatus,
  type IndicatorVerdict,
  type ProgressModel,
  type WeekStats,
} from '../../../shared/offmatStats';
import { FORCE_EXERCISES, type ForceKey, type OffmatData } from '../../../shared/offmatWeek';
import { ChevronDown, Icon } from '../../ui/icons';
import { Badge, type BadgeVariant } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { niceMax, Sparkline, WeeklyBars, type WeekBar } from './charts';
import { OFFMAT_PROGRESS_COPY as COPY } from './offmatCopy';
import { formatNumber, weekRange } from './offmatFormat';
import { FORCE_EXERCISE, FORCE_UNIT, PULL_VARIANT_NAME } from './researchCopy';

export interface ProgressViewProps {
  data: OffmatData;
  /** Monday of the current week. */
  monday: string;
  /** "Fill in this week": back to the Week view. */
  onFillWeek: () => void;
}

const STATUS: Readonly<Record<IndicatorStatus, { variant: BadgeVariant; label: string }>> = {
  ok: { variant: 'positive', label: COPY.statusOk },
  prog: { variant: 'info', label: COPY.statusProg },
  watch: { variant: 'warning', label: COPY.statusWatch },
  start: { variant: 'neutral', label: COPY.statusStart },
  none: { variant: 'neutral', label: COPY.statusNone },
};

interface Measured {
  name: string;
  how: string;
  target: string;
  unit: string;
  /** The unit after exactly 1 ("+1 round"). */
  one: string;
  decimals: 0 | 1;
}

/** The four measured indicators, as the planner shows them (decimals: the weight's one). */
const MEASURED: Readonly<Record<IndicatorVerdict['id'], Measured>> = {
  runPace: {
    name: COPY.runPaceName,
    how: COPY.runPaceHow,
    target: COPY.runPaceTarget,
    unit: COPY.runPaceUnit,
    one: COPY.runPaceUnit,
    decimals: 0,
  },
  hrRecovery: {
    name: COPY.hrRecoveryName,
    how: COPY.hrRecoveryHow,
    target: COPY.hrRecoveryTarget,
    unit: COPY.hrRecoveryUnit,
    one: COPY.hrRecoveryUnit,
    decimals: 0,
  },
  hiitRounds: {
    name: COPY.hiitRoundsName,
    how: COPY.hiitRoundsHow,
    target: COPY.hiitRoundsTarget,
    unit: COPY.hiitRoundsUnit,
    one: COPY.hiitRoundsUnitOne,
    decimals: 0,
  },
  afternoonWeight: {
    name: COPY.weightName,
    how: COPY.weightHow,
    target: COPY.weightTarget,
    unit: COPY.weightUnit,
    one: COPY.weightUnit,
    decimals: 1,
  },
};

const week = (monday: string): number => isoWeekOf(monday).week;

function Status({ status }: { status: IndicatorStatus }) {
  return <Badge variant={STATUS[status].variant}>{STATUS[status].label}</Badge>;
}

function Tiles({ model }: { model: ProgressModel }) {
  return (
    <dl className="om-tiles">
      <div className="om-tile">
        <dt>{COPY.tileWeeks}</dt>
        <dd>{model.tracked}</dd>
      </div>
      <div className="om-tile">
        <dt>{COPY.tileDone}</dt>
        <dd>
          {model.completion === null ? '—' : COPY.percent(Math.round(model.completion * 100))}
        </dd>
      </div>
      <div className="om-tile">
        <dt>{COPY.tileLoad}</dt>
        <dd>
          {model.meanLoad === null ? (
            '—'
          ) : (
            <>
              {formatNumber(model.meanLoad)} <small>{COPY.au}</small>
            </>
          )}
        </dd>
      </div>
    </dl>
  );
}

function DoneChart({ model, current }: { model: ProgressModel; current: string }) {
  const bars: WeekBar[] = model.stats.map((s) => {
    const pct = s.has && s.completion !== null ? Math.round(s.completion * 100) : null;
    return {
      label: `W${week(s.monday)}`,
      value: pct,
      current: s.monday === current,
      readout:
        pct !== null
          ? COPY.doneReadout(week(s.monday), weekRange(s.monday), pct, s.requiredDone, s.required)
          : s.has
            ? // Logged, nothing required (a competition's taper, eve, D-Day: review s5).
              COPY.nonePlanned(week(s.monday), weekRange(s.monday))
            : COPY.noData(week(s.monday), weekRange(s.monday)),
    };
  });
  return (
    <section className="k-card om-card" aria-labelledby="om-prog-done">
      <div className="om-card__head">
        <h3 className="om-card__title" id="om-prog-done">
          {COPY.doneTitle}
        </h3>
        <span className="om-card__aside">{COPY.doneSub}</span>
      </div>
      <WeeklyBars
        label={COPY.doneLabel}
        bars={bars}
        max={100}
        tick={(t) => COPY.percent(t)}
        endLabel={(v) => COPY.percent(v)}
      />
    </section>
  );
}

function LoadChart({ model, current }: { model: ProgressModel; current: string }) {
  const top = niceMax(
    Math.max(
      1,
      ...model.stats.map((s) => (s.has ? s.load : 0)),
      ...model.loadMean.map((m) => m ?? 0),
    ),
  );
  const compact = (v: number) =>
    v >= 1000 ? COPY.thousands(formatNumber(v / 1000, 1)) : formatNumber(v);
  const bars: WeekBar[] = model.stats.map((s, i) => {
    const mean = model.loadMean[i] ?? null;
    const flag = model.loadFlag[i] ?? false;
    return {
      label: `W${week(s.monday)}`,
      value: s.has ? s.load : null,
      current: s.monday === current,
      flag,
      readout: s.has
        ? COPY.loadReadout(
            week(s.monday),
            weekRange(s.monday),
            formatNumber(s.load),
            s.clubRated,
            mean === null ? null : formatNumber(mean),
            flag && mean !== null ? Math.round((s.load / mean - 1) * 100) : null,
          )
        : COPY.noData(week(s.monday), weekRange(s.monday)),
    };
  });
  return (
    <section className="k-card om-card" aria-labelledby="om-prog-load">
      <div className="om-card__head">
        <h3 className="om-card__title" id="om-prog-load">
          {COPY.loadTitle}
        </h3>
        <span className="om-card__aside">{COPY.loadSub}</span>
      </div>
      <ul className="om-legend">
        <li>
          <span className="om-legend__bar" aria-hidden="true" />
          {COPY.loadKeyBar}
        </li>
        <li>
          <span className="om-legend__line" aria-hidden="true" />
          {COPY.loadKeyLine}
        </li>
        <li>
          <span className="om-legend__flag" aria-hidden="true">
            !
          </span>
          {COPY.loadKeyFlag}
        </li>
      </ul>
      <WeeklyBars
        label={COPY.loadLabel}
        bars={bars}
        max={top}
        tick={compact}
        endLabel={(v) => formatNumber(v)}
        line={model.loadMean}
      />
    </section>
  );
}

/** The line under an indicator's value: the change since the start, the weight's spread, or the weeks to go. */
function indicatorExtra(v: IndicatorVerdict, unit: string, one: string): string | null {
  if (v.points.length === 0) return null;
  if (v.id === 'afternoonWeight') {
    return v.spread === null ? null : COPY.spread(formatNumber(v.spread, 1));
  }
  if (v.change !== null) {
    if (v.id === 'runPace') return COPY.sinceStartPct(Math.round(v.change * 100));
    const text = formatNumber(Math.abs(v.change), 1);
    return COPY.sinceStart(text, v.change < 0, text === '1' ? one : unit);
  }
  if (v.status === 'start') return COPY.weeksToTrend(Math.max(1, 3 - v.points.length));
  return null;
}

function Indicator({ verdict, mondays }: { verdict: IndicatorVerdict; mondays: string[] }) {
  const rule = MEASURED[verdict.id];
  const extra = indicatorExtra(verdict, rule.unit, rule.one);
  const nameId = `om-ind-${verdict.id}`;
  return (
    <section className="om-ind" aria-labelledby={nameId}>
      <div className="om-ind__top">
        <div>
          <h4 className="om-ind__name" id={nameId}>
            {rule.name}
          </h4>
          <p className="om-ind__how">{rule.how}</p>
        </div>
        <Status status={verdict.status} />
      </div>
      <div className="om-ind__mid">
        <div>
          <p className="om-ind__value">
            {verdict.last === null ? (
              '—'
            ) : (
              <>
                {formatNumber(verdict.last, rule.decimals)} <small>{rule.unit}</small>
              </>
            )}
          </p>
          <p className="om-ind__target">
            {COPY.target} <strong>{rule.target}</strong>
          </p>
          {extra !== null && <p className="om-ind__target">{extra}</p>}
        </div>
        <Sparkline
          weeks={mondays.length}
          points={verdict.points.map((p) => ({ index: mondays.indexOf(p.monday), value: p.value }))}
        />
      </div>
    </section>
  );
}

function Regularity({ model }: { model: ProgressModel }) {
  const r = model.regularity;
  return (
    <section className="om-ind" aria-labelledby="om-ind-regularity">
      <div className="om-ind__top">
        <div>
          <h4 className="om-ind__name" id="om-ind-regularity">
            {COPY.regularityName}
          </h4>
          <p className="om-ind__how">{COPY.regularityHow}</p>
        </div>
        <Status status={r.status} />
      </div>
      <p className="om-ind__value">{r.weeks === 0 ? '—' : COPY.regularityValue(r.ok, r.weeks)}</p>
      <p className="om-ind__target">
        {COPY.target} <strong>{COPY.regularityTarget}</strong>
      </p>
    </section>
  );
}

function forceName(key: ForceKey): string {
  if (key === 'pull_pullup') return PULL_VARIANT_NAME.pullup;
  if (key === 'pull_row') return PULL_VARIANT_NAME.row;
  return FORCE_EXERCISE[key].name;
}

function forceUnit(key: ForceKey): string {
  const id = key.startsWith('pull_') ? 'pull' : key;
  const exercise = FORCE_EXERCISES.find((x) => x.id === id);
  return exercise === undefined ? '' : FORCE_UNIT[exercise.unit];
}

function Force({ model }: { model: ProgressModel }) {
  const f = model.force;
  return (
    <section className="om-ind" aria-labelledby="om-ind-force">
      <div className="om-ind__top">
        <div>
          <h4 className="om-ind__name" id="om-ind-force">
            {COPY.forceName}
          </h4>
          <p className="om-ind__how">{COPY.forceHow}</p>
        </div>
        <Status status={f.status} />
      </div>
      <p className="om-ind__target">
        {COPY.target} <strong>{COPY.forceTarget}</strong>
      </p>
      {f.rows.length > 0 && (
        <table className="om-table om-table--data">
          <thead>
            <tr>
              <th scope="col">{COPY.forceExercise}</th>
              <th scope="col">{COPY.forceStart}</th>
              <th scope="col">{COPY.forceLatest}</th>
              <th scope="col">{COPY.forceUnit}</th>
            </tr>
          </thead>
          <tbody>
            {f.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{forceName(row.key)}</th>
                <td>{formatNumber(row.first)}</td>
                <td>{formatNumber(row.last)}</td>
                <td>{forceUnit(row.key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function DataTable({ stats }: { stats: readonly WeekStats[] }) {
  return (
    <details className="om-more">
      <summary className="k-disc__head">
        <span className="k-disc__label">{COPY.tableSummary}</span>
        <Icon icon={ChevronDown} size={20} className="k-disc__chevron" />
      </summary>
      <div className="om-table-wrap">
        <table className="om-table om-table--data">
          <thead>
            <tr>
              <th scope="col">{COPY.tableWeek}</th>
              <th scope="col">{COPY.tableOffmat}</th>
              <th scope="col">{COPY.tableLoad}</th>
              <th scope="col">{COPY.tableClub}</th>
              <th scope="col">{COPY.tableRun}</th>
              <th scope="col">{COPY.tableHr}</th>
              <th scope="col">{COPY.tableHiit}</th>
              <th scope="col">{COPY.tableWeight}</th>
            </tr>
          </thead>
          <tbody>
            {stats
              .filter((s) => s.has)
              .map((s) => (
                <tr key={s.monday}>
                  <th scope="row">{COPY.tableWeekLabel(week(s.monday), s.deload)}</th>
                  <td>
                    {s.requiredDone}/{s.required}
                  </td>
                  <td>{formatNumber(s.load)}</td>
                  <td>{s.clubRated}/4</td>
                  <td>{formatNumber(s.runPace)}</td>
                  <td>{formatNumber(s.hrRecovery)}</td>
                  <td>{formatNumber(s.hiitRounds)}</td>
                  <td>{formatNumber(s.afternoonWeight, 1)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function ProgressView({ data, monday, onFillWeek }: ProgressViewProps) {
  const model = progressModel(data, monday);
  const first = model.mondays[0] ?? monday;
  const verdict = (id: IndicatorVerdict['id']) =>
    model.indicators.find((v) => v.id === id) ?? model.indicators[0];

  if (model.tracked === 0) {
    return (
      <div className="om-prog">
        <div className="om-view-head">
          <p className="om-eyebrow">{COPY.eyebrowEmpty}</p>
          <h2 className="om-view-title">{COPY.title}</h2>
        </div>
        <div className="om-empty">
          <p className="om-empty__title">{COPY.emptyTitle}</p>
          <p className="om-card__hint">{COPY.emptyBody}</p>
          <Button onClick={onFillWeek}>{COPY.emptyCta}</Button>
        </div>
        <section className="om-inds-wrap" aria-labelledby="om-prog-tracked">
          <SectionLabel as="h3" id="om-prog-tracked">
            {COPY.tracked}
          </SectionLabel>
          <div className="om-inds">
            {INDICATORS.map((rule) => (
              <section key={rule.id} className="om-ind" aria-labelledby={`om-ind-${rule.id}`}>
                <div className="om-ind__top">
                  <div>
                    <h4 className="om-ind__name" id={`om-ind-${rule.id}`}>
                      {MEASURED[rule.id].name}
                    </h4>
                    <p className="om-ind__how">{MEASURED[rule.id].how}</p>
                  </div>
                  <Status status="none" />
                </div>
                <p className="om-ind__target">
                  {COPY.target} <strong>{MEASURED[rule.id].target}</strong>
                </p>
              </section>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const shown = (id: IndicatorVerdict['id']) => {
    const v = verdict(id);
    return v === undefined ? null : <Indicator verdict={v} mondays={model.mondays} />;
  };
  return (
    <div className="om-prog">
      <div className="om-view-head">
        <p className="om-eyebrow">{COPY.eyebrow(week(first), week(monday))}</p>
        <h2 className="om-view-title">{COPY.title}</h2>
      </div>
      <Tiles model={model} />
      <DoneChart model={model} current={monday} />
      <LoadChart model={model} current={monday} />
      <section className="om-inds-wrap" aria-labelledby="om-prog-inds">
        <SectionLabel as="h3" id="om-prog-inds">
          {COPY.indicators}
        </SectionLabel>
        <div className="om-inds">
          {shown('runPace')}
          <Regularity model={model} />
          {shown('hrRecovery')}
          {shown('hiitRounds')}
          <Force model={model} />
          {shown('afternoonWeight')}
        </div>
      </section>
      <DataTable stats={model.stats} />
    </div>
  );
}

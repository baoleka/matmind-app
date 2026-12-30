/**
 * Off the mat's data drawings (SPEC §7 "Off the mat", Progress; §8): the
 * weekly bar chart — one series, optionally a line over it (the mean of the
 * weeks before) and "!" flags — and the indicators' sparkline. The only
 * module of the screen that draws data (tests/icons.test.tsx).
 *
 * Geometry without measuring: x in % of the chart's width (SVG lengths take
 * percentages when the svg has no viewBox), y in px of a fixed height that
 * includes the axis labels. A bar is a fixed 16 px centred on its slot (a
 * translate), rounded at its data end only, growing from one baseline.
 *
 * Reading it: ONE tab stop per chart — the arrows move the selected week,
 * Home / End jump to the ends — and a polite readout under the plot says
 * that week; a tap on a week selects it too. The drawing itself is hidden
 * from assistive tech: the readout and the table under the charts carry
 * every value (a chart never gates a number).
 */
import { useId, useState, type KeyboardEvent } from 'react';

export interface WeekBar {
  /** The axis label ("W41"). */
  label: string;
  /** null or 0: no bar (no data, or nothing done). */
  value: number | null;
  /** The current week: its axis label always shows, in the text ink. */
  current: boolean;
  /** What the readout says when this week is selected. */
  readout: string;
  /** A warning flag over the bar ("!", explained by the chart's legend). */
  flag?: boolean;
}

export interface WeeklyBarsProps {
  /** The chart's accessible name (the focus stop's). */
  label: string;
  bars: readonly WeekBar[];
  /** The top of the scale. */
  max: number;
  /** Tick text at 0, half and the top. */
  tick: (value: number) => string;
  /** The value written over the last bar with data. */
  endLabel: (value: number) => string;
  /** A line over the bars, one value (or null: none) per week. */
  line?: readonly (number | null)[];
}

const HEIGHT = 180;
const PAD_TOP = 24;
const PAD_BOTTOM = 26;
const PLOT = HEIGHT - PAD_TOP - PAD_BOTTOM;
/** The left share of the width held by the tick labels (%). */
const LEFT = 10;
const BAR = 16;
const RADIUS = 4;

/** A clean top for a scale: 1, 2, 2.5 or 5 × a power of ten, at least `v`. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

export function WeeklyBars({ label, bars, max, tick, endLabel, line }: WeeklyBarsProps) {
  const readoutId = useId();
  const lastWithData = bars.reduce(
    (last, b, i) => (b.value !== null && b.value > 0 ? i : last),
    -1,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const selected = picked ?? (lastWithData >= 0 ? lastWithData : bars.length - 1);
  const n = bars.length;
  const slot = (100 - LEFT) / n;
  const cx = (i: number) => LEFT + slot * (i + 0.5);
  const y = (v: number) => PAD_TOP + PLOT - (Math.min(v, max) / max) * PLOT;
  const pct = (v: number) => `${v.toFixed(3)}%`;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Alt/Ctrl/Meta + arrows are the browser's (Back, Forward: review s5).
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = Math.min(n - 1, selected + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, selected - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next === null) return;
    e.preventDefault();
    setPicked(next);
  };

  const segments: { from: number; to: number }[] = [];
  const dots: number[] = [];
  if (line !== undefined) {
    line.forEach((v, i) => {
      if (v === null) return;
      const next = line[i + 1];
      if (next !== null && next !== undefined) segments.push({ from: i, to: i + 1 });
      const prev = line[i - 1];
      if ((prev === null || prev === undefined) && (next === null || next === undefined)) {
        dots.push(i);
      }
    });
  }
  const end = lastWithData >= 0 ? bars[lastWithData] : undefined;

  return (
    <figure className="om-chart">
      <div
        className="om-chart__plot"
        role="group"
        aria-roledescription="chart"
        aria-label={label}
        aria-describedby={readoutId}
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        <svg width="100%" height={HEIGHT} aria-hidden="true" focusable="false">
          <rect
            className="om-chart__col"
            x={pct(LEFT + slot * selected)}
            y={PAD_TOP - 8}
            width={pct(slot)}
            height={PLOT + 8}
            rx={RADIUS}
          />
          {[0, max / 2, max].map((t) => (
            <g key={t}>
              <line
                className={t === 0 ? 'om-chart__base' : 'om-chart__grid'}
                x1={pct(LEFT)}
                x2="100%"
                y1={y(t)}
                y2={y(t)}
              />
              <text className="om-chart__tick" x={pct(LEFT - 1.5)} y={y(t) + 4} textAnchor="end">
                {tick(t)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            if (b.value === null || b.value <= 0) return null;
            const h = (Math.min(b.value, max) / max) * PLOT;
            const top = PAD_TOP + PLOT - h;
            const square = Math.min(RADIUS, h);
            return (
              <g key={b.label} className="om-chart__bar" transform={`translate(${-BAR / 2} 0)`}>
                <rect x={pct(cx(i))} y={top} width={BAR} height={h} rx={Math.min(RADIUS, h / 2)} />
                <rect x={pct(cx(i))} y={top + h - square} width={BAR} height={square} />
              </g>
            );
          })}
          {segments.map(({ from, to }) => (
            <line
              key={`l${from}`}
              className="om-chart__line"
              x1={pct(cx(from))}
              x2={pct(cx(to))}
              y1={y(line?.[from] ?? 0)}
              y2={y(line?.[to] ?? 0)}
            />
          ))}
          {dots.map((i) => (
            <circle
              key={`d${i}`}
              className="om-chart__dot"
              cx={pct(cx(i))}
              cy={y(line?.[i] ?? 0)}
              r={4}
            />
          ))}
          {bars.map((b, i) =>
            b.flag === true && b.value !== null && b.value > 0 ? (
              <g key={`f${b.label}`} className="om-chart__flag">
                <circle cx={pct(cx(i))} cy={y(b.value) - 11} r={7} />
                <text x={pct(cx(i))} y={y(b.value) - 7.5} textAnchor="middle">
                  !
                </text>
              </g>
            ) : null,
          )}
          {end !== undefined && end.value !== null && (
            // Over the bar, its flag and the line, whichever is highest; on the
            // last slot it ends at the bar's right edge, never past the chart.
            <text
              className="om-chart__end"
              x={pct(cx(lastWithData))}
              dx={lastWithData === n - 1 ? BAR / 2 : 0}
              y={
                Math.min(
                  y(end.value) - (end.flag === true ? 16 : 0),
                  y(line?.[lastWithData] ?? 0),
                ) - 6
              }
              textAnchor={lastWithData === n - 1 ? 'end' : 'middle'}
            >
              {endLabel(end.value)}
            </text>
          )}
          {bars.map((b, i) =>
            b.current || (n - 1 - i) % 2 === 0 ? (
              <text
                key={`x${b.label}`}
                className={b.current ? 'om-chart__x is-current' : 'om-chart__x'}
                x={pct(cx(i))}
                y={HEIGHT - 8}
                textAnchor="middle"
              >
                {b.label}
              </text>
            ) : null,
          )}
          {bars.map((b, i) => (
            <rect
              key={`h${b.label}`}
              className="om-chart__hit"
              x={pct(LEFT + slot * i)}
              y={0}
              width={pct(slot)}
              height={HEIGHT}
              // The tap, not the touch: a finger that scrolls the page from here
              // picked a week on its way.
              onClick={() => setPicked(i)}
            />
          ))}
        </svg>
      </div>
      <figcaption className="om-chart__readout k-num" id={readoutId} aria-live="polite">
        {bars[selected]?.readout ?? ''}
      </figcaption>
    </figure>
  );
}

/**
 * An indicator's trend: one 2 px line over the weeks that have a value, its
 * last point a dot ringed in the card's surface. Decorative — the card says
 * the value, the target and the change in words.
 */
export function Sparkline({
  points,
  weeks,
}: {
  /** Index into `weeks` (oldest first) and value. */
  points: readonly { index: number; value: number }[];
  weeks: number;
}) {
  const W = 132;
  const H = 40;
  const pad = 5;
  if (points.length === 0) return null;
  const values = points.map((p) => p.value);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < 1e-9) {
    hi += 1;
    lo -= 1;
  }
  const x = (index: number) => pad + (index / Math.max(1, weeks - 1)) * (W - 2 * pad);
  const yv = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad);
  const last = points[points.length - 1];
  return (
    <svg
      className="om-spark"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden="true"
      focusable="false"
    >
      {points.length > 1 && (
        <polyline
          className="om-spark__line"
          points={points.map((p) => `${x(p.index).toFixed(1)},${yv(p.value).toFixed(1)}`).join(' ')}
        />
      )}
      {last !== undefined && (
        <circle className="om-spark__dot" cx={x(last.index)} cy={yv(last.value)} r={4} />
      )}
    </svg>
  );
}

/**
 * Compete's D-21 track (the planner's): four segments — D-21, D-14, D-7 and
 * D-Day, 7/7/7/2 days wide — the current one in the data hue, the ones gone
 * by in the strong border, and today's marker with its label (flipped to the
 * left past 70 %). Decorative: the countdown and the phase rows say it.
 */
export function PhaseTrack({
  current,
  marker,
  flip,
  labels,
  todayLabel,
}: {
  /** The current segment, -1 when before D-21. */
  current: number;
  /** Today's place along the track (%), null outside it. */
  marker: number | null;
  flip: boolean;
  labels: readonly [string, string, string, string];
  todayLabel: string;
}) {
  const widths = [7, 7, 7, 2];
  const gap = 0.8;
  const unit = (100 - gap * 3) / 23;
  const starts = widths.map((_, i) => widths.slice(0, i).reduce((a, w) => a + w * unit + gap, 0));
  const pct = (v: number) => `${v.toFixed(3)}%`;
  return (
    <svg className="om-track" width="100%" height={52} aria-hidden="true" focusable="false">
      {widths.map((w, i) => (
        <rect
          key={labels[i]}
          className={
            i === current
              ? 'om-track__seg is-on'
              : i < current
                ? 'om-track__seg is-past'
                : 'om-track__seg'
          }
          x={pct(starts[i] ?? 0)}
          y={18}
          width={pct(w * unit)}
          height={10}
          rx={2}
        />
      ))}
      {labels.map((label, i) => (
        <text key={`l${label}`} className="om-track__label" x={pct(starts[i] ?? 0)} y={46}>
          {label}
        </text>
      ))}
      {marker !== null && (
        <g className="om-track__now">
          <line x1={pct(marker)} x2={pct(marker)} y1={2} y2={34} />
          <text x={pct(marker)} dx={flip ? -6 : 6} y={11} textAnchor={flip ? 'end' : 'start'}>
            {todayLabel}
          </text>
        </g>
      )}
    </svg>
  );
}

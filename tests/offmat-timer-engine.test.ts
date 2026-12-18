/**
 * The off-mat timer's engine (SPEC §7 "Off the mat", Timer), against the
 * planner's behaviour: the segments of each programme, start / pause / skip
 * / back / reset / "Set done", the catch-up after the page slept, totals
 * without pauses, the board's view, and the settings' ranges.
 */
import { describe, expect, it } from 'vitest';
import {
  back,
  buildSegments,
  cleanConfigs,
  clockText,
  DEFAULT_CONFIGS,
  doseChange,
  initialState,
  pause,
  setDone,
  skip,
  start,
  tick,
  totalElapsed,
  tweakConfigs,
  viewOf,
  withDose,
  type TimerState,
} from '../src/app/screens/offmat/timerEngine';

const S = 1000;
const run = () => initialState(buildSegments('run', DEFAULT_CONFIGS));

describe('the programmes’ segments', () => {
  it('4×4: warm-up, 4 intervals, 3 easy jogs (8); HIIT: 2 × (8 + 7) + 1 (31); circuit: 18 sets + 17 transitions (35); breathing: 12', () => {
    expect(buildSegments('run', DEFAULT_CONFIGS).map((s) => s.kind)).toEqual([
      'warm',
      'work',
      'rest',
      'work',
      'rest',
      'work',
      'rest',
      'work',
    ]);
    expect(buildSegments('hiit', DEFAULT_CONFIGS)).toHaveLength(31);
    const force = buildSegments('force', DEFAULT_CONFIGS);
    expect(force).toHaveLength(35);
    expect(force.filter((s) => s.manual)).toHaveLength(18);
    expect(buildSegments('breath', DEFAULT_CONFIGS)).toHaveLength(12);
  });

  it('HIIT: one move per round in order, the recovery names the next one, a break between blocks', () => {
    const segs = buildSegments('hiit', DEFAULT_CONFIGS);
    expect(segs[0]?.label).toEqual({ type: 'move', move: 'sprawl', block: 1, round: 1, of: 8 });
    expect(segs[1]?.label).toEqual({ type: 'recover', next: 'bridgeRoll' });
    expect(segs[10]?.label).toMatchObject({ type: 'move', move: 'sprawl', round: 6 });
    expect(segs[15]).toMatchObject({ kind: 'rest', duration: 300, label: { type: 'between' } });
  });

  it('the circuit recalls the last count per exercise (any pull variant) and names the next', () => {
    const segs = buildSegments('force', DEFAULT_CONFIGS, { pushUp: 14, pull_row: 9 });
    expect(segs[0]).toMatchObject({ kind: 'set', manual: true, duration: 0 });
    expect(segs[0]?.label).toMatchObject({ exercise: 'neckBridge', unit: 'seconds', last: null });
    expect(segs[4]?.label).toMatchObject({ exercise: 'pushUp', last: 14, tour: 1, index: 3 });
    expect(segs[6]?.label).toMatchObject({ exercise: 'pull', last: 9 });
    expect(segs[1]?.label).toEqual({
      type: 'transition',
      next: 'oneLegBridge',
      tour: 1,
      tours: 3,
      index: 2,
    });
    expect(segs[11]?.label).toMatchObject({
      type: 'transition',
      next: 'neckBridge',
      tour: 2,
      index: 1,
    });
  });

  it('a zero-length rest or warm-up is skipped', () => {
    const configs = { ...DEFAULT_CONFIGS, run: { ...DEFAULT_CONFIGS.run, warm: 0, rest: 0 } };
    expect(buildSegments('run', configs).map((s) => s.kind)).toEqual([
      'work',
      'work',
      'work',
      'work',
    ]);
  });
});

describe('the state machine', () => {
  it('start cues the first segment; pause and resume keep the elapsed time', () => {
    const a = start(run(), 0);
    expect(a.events).toEqual([{ type: 'segment', index: 0, natural: false }]);
    expect(viewOf(a.state, 30 * S).clockSeconds).toBe(570);
    const paused = pause(a.state, 30 * S);
    expect(viewOf(paused, 90 * S).clockSeconds).toBe(570);
    const resumed = start(paused, 90 * S);
    expect(resumed.events).toEqual([]);
    expect(viewOf(resumed.state, 100 * S).clockSeconds).toBe(560);
    expect(totalElapsed(resumed.state, 100 * S)).toBe(40 * S);
  });

  it('time running out moves on, carrying the overflow; a long sleep catches up in one tick', () => {
    const a = start(run(), 0).state;
    const one = tick(a, 600.5 * S);
    expect(one.state.index).toBe(1);
    expect(one.events).toEqual([{ type: 'segment', index: 1, natural: true }]);
    expect(viewOf(one.state, 600.5 * S).clockSeconds).toBe(240);
    const far = tick(a, (600 + 240 + 180 + 10) * S); // asleep through two segments
    expect(far.state.index).toBe(3);
    expect(far.events.map((e) => (e.type === 'segment' ? e.index : -1))).toEqual([1, 2, 3]);
    expect(viewOf(far.state, (600 + 240 + 180 + 10) * S).clockSeconds).toBe(230);
  });

  it('the end: finish, the total without pauses, nothing left to tick', () => {
    let s = start(run(), 0).state;
    s = pause(s, 100 * S);
    s = start(s, 200 * S).state;
    const end = tick(s, (200 + 600 + 4 * 240 + 3 * 180) * S);
    expect(end.events.at(-1)).toEqual({ type: 'finish' });
    expect(end.state.status).toBe('done');
    expect(Math.round(totalElapsed(end.state, 99_999 * S) / S)).toBe(600 + 960 + 540);
    expect(tick(end.state, 999_999 * S).events).toEqual([]);
  });

  it('a manual set stops the catch-up; "Set done" moves on (starting the session if needed)', () => {
    const force = initialState(buildSegments('force', DEFAULT_CONFIGS));
    const first = setDone(force, 0);
    expect(first.state.status).toBe('running');
    expect(first.state.index).toBe(1);
    const asleep = tick(first.state, 3600 * S); // 30 s transition, then the next set waits
    expect(asleep.state.index).toBe(2);
    expect(asleep.events).toEqual([{ type: 'segment', index: 2, natural: true }]);
    expect(viewOf(asleep.state, 3605 * S).clockSeconds).toBe(3575); // a set counts up
    expect(setDone(run(), 0).events).toEqual([]); // not a manual set
  });

  it('back: more than 2 s in restarts the segment, else the previous one; from the end, the last one, paused', () => {
    const s = tick(start(run(), 0).state, 601 * S).state; // 1 s into interval 1
    expect(back(s, 601 * S).index).toBe(0);
    const later = back(s, 610 * S);
    expect([later.index, viewOf(later, 610 * S).clockSeconds]).toEqual([1, 240]);
    expect(back(start(run(), 0).state, 1 * S).index).toBe(0); // the first segment restarts
    const done = tick(start(run(), 0).state, 99_999 * S).state;
    expect(back(done, 99_999 * S)).toMatchObject({ index: 7, status: 'paused' });
  });

  it('skip: on to the next (a cue), never past the end; before Start, one step on, still ready (review s4)', () => {
    const fromReady = skip(run(), 0);
    expect(fromReady.state).toMatchObject({ index: 1, status: 'ready' });
    expect(fromReady.events).toEqual([]);
    // Start then begins there, with its cue.
    expect(start(fromReady.state, 0).events).toEqual([
      { type: 'segment', index: 1, natural: false },
    ]);
    const running = skip(start(run(), 0).state, 1 * S);
    expect(running.state).toMatchObject({ index: 1, status: 'running' });
    expect(running.events).toEqual([{ type: 'segment', index: 1, natural: false }]);
    const done = tick(start(run(), 0).state, 99_999 * S).state;
    expect(skip(done, 99_999 * S)).toEqual({ state: done, events: [] });
  });

  it('a clock stepping back never runs time backwards', () => {
    const s = start(run(), 50 * S).state;
    expect(viewOf(s, 40 * S).clockSeconds).toBe(600);
    expect(tick(s, 40 * S).events).toEqual([]);
  });

  it('the view: the last 10 s of an effort, the circuit’s progress in sets, the done board', () => {
    const at = (s: TimerState, t: number) => viewOf(s, t);
    const work = tick(start(run(), 0).state, 600 * S).state;
    expect(at(work, (600 + 229) * S).finalStretch).toBe(false);
    expect(at(work, (600 + 231) * S).finalStretch).toBe(true);
    const force = setDone(initialState(buildSegments('force', DEFAULT_CONFIGS)), 0).state;
    expect(at(force, 0).progress).toBeCloseTo(1 / 18, 10);
    const done = tick(start(run(), 0).state, 99_999 * S).state;
    expect(at(done, 99_999 * S)).toMatchObject({ segment: null, clockSeconds: 0, progress: 1 });
    expect(clockText(240)).toBe('4:00');
    expect(clockText(9)).toBe('0:09');
  });
});

describe('settings', () => {
  it('stored settings are kept to their range and step; bad ones fall back', () => {
    const c = cleanConfigs({ run: { rounds: 12, work: 'x' }, hiit: { blocks: 0 }, breath: null });
    expect(c.run).toEqual({ ...DEFAULT_CONFIGS.run, rounds: 8 });
    expect(c.hiit.blocks).toBe(1);
    expect(c.breath).toEqual(DEFAULT_CONFIGS.breath);
    expect(cleanConfigs('garbage')).toEqual(DEFAULT_CONFIGS);
  });

  it('a tweak moves by its step within its range', () => {
    const c = tweakConfigs(DEFAULT_CONFIGS, 'run', 'work', 1);
    expect(c.run.work).toBe(270);
    expect(tweakConfigs(DEFAULT_CONFIGS, 'run', 'rounds', 10).run.rounds).toBe(8);
    expect(tweakConfigs(DEFAULT_CONFIGS, 'force', 'trans', -10).force.trans).toBe(10);
    expect(tweakConfigs(DEFAULT_CONFIGS, 'run', 'nope', 1)).toBe(DEFAULT_CONFIGS);
  });

  it('the week’s dose: what Apply would change, and the settings set to it', () => {
    const dose = { rounds: 3, blocks: 1, tours: 2 };
    expect(doseChange(DEFAULT_CONFIGS, 'run', dose)).toEqual({ rounds: 3 });
    expect(doseChange(DEFAULT_CONFIGS, 'hiit', dose)).toEqual({ blocks: 1 });
    expect(doseChange(DEFAULT_CONFIGS, 'force', dose)).toEqual({ tours: 2 });
    expect(doseChange(DEFAULT_CONFIGS, 'breath', dose)).toBeNull();
    expect(withDose(DEFAULT_CONFIGS, 'run', dose).run.rounds).toBe(3);
    expect(doseChange(DEFAULT_CONFIGS, 'run', { rounds: 4, blocks: 2, tours: 3 })).toBeNull();
  });
});

/**
 * Off the mat — the screen's English copy (SPEC §7 "Off the mat"). Flat
 * tables of strings and functions, so tests/copy-lint.test.ts lints every
 * entry; counts go through `countNoun` (never "1 rounds").
 */
import { countNoun } from '../../../shared/plural';

/** "a, b and c". */
export function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
}

export const OFFMAT_SCREEN_COPY = {
  title: 'Off the mat',
  subtitle: 'Conditioning around the club',
  views: 'Off the mat views',
  week: 'Week',
  timer: 'Timer',
  progress: 'Progress',
  compete: 'Compete',
  settings: 'Off the mat settings',
  loading: 'Fetching your week…',
} as const;

export const OFFMAT_WEEK_COPY = {
  // Week navigation
  weekTitle: (week: number) => `Week ${week}`,
  thisWeek: 'this week',
  previousWeek: 'Previous week',
  nextWeek: 'Next week',
  backToThisWeek: 'Back to this week',

  // Hero
  /** The current week reads "This week…", any other "The week…". */
  eyebrow: (current: boolean) => (current ? 'This week off the mat' : 'The week off the mat'),
  essentialsLabel: (current: boolean) =>
    current ? 'This week’s essentials' : 'The week’s essentials',
  heroComplete: 'Week complete',
  heroCompleteSub: 'All the planned off-mat work is done. Anything more is a bonus.',
  heroToTick: (n: number) => `${countNoun(n, 'essential')} to tick`,
  heroLeft: (n: number) => `${countNoun(n, 'essential')} left`,
  heroStartSub:
    'One stripe per pillar: both 4×4 runs, the HIIT and the circuits. Short on time? Keep both 4×4 runs.',
  heroLeftSub: (names: string) => `Still to do: ${names}.`,
  statSessions: 'Sessions',
  statLoad: 'Load',
  loadUnit: 'AU',
  statClub: 'Club rated',

  // Essentials (their short names finish the hero's "Still to do: …")
  essentialRun: '4×4 runs',
  essentialRunValue: (done: number, total: number, light: boolean) =>
    `${done}/${total}${light ? ' · 3 intervals' : ''}`,
  essentialHiit: 'HIIT 20/10',
  essentialHiitValue: (blocks: number) => countNoun(blocks, 'block'),
  essentialForce: 'Strength circuits',
  essentialForceValue: (done: number, total: number, tours: number) =>
    `${done}/${total} · ${countNoun(tours, 'round')}`,
  essentialWeighIn: 'Weigh-in',
  essentialWeighInValue: 'Fasted and in the afternoon',
  essentialMeasures: '4×4 pace and HR logged',
  essentialMeasuresValue: 'After your 4×4 runs',
  shortBothRuns: 'both 4×4 runs',
  shortOneRun: 'one 4×4 run',
  shortHiit: 'the HIIT',
  shortBothCircuits: 'both circuits',
  shortOneCircuit: 'one circuit',
  shortWeighIn: 'the weigh-in',
  shortMeasures: 'the 4×4 measures',
  done: 'done',
  toDo: 'to do',
  optional: (list: string, current: boolean) =>
    current ? `Optional this week: ${list}` : `Optional: ${list}`,

  // The strip
  stripLabel: (current: boolean) => (current ? 'This week’s days' : 'The week’s days'),
  stripCaption:
    'Filled blocks: your club sessions, with their start time. Tags: your off-mat sessions, green once done.',
  stripComp: 'Comp',
  stripDay: (day: string, parts: string) => (parts === '' ? day : `${day}: ${parts}`),
  stripClub: (start: string) => `club at ${start}`,
  stripPlanned: (name: string) => `${name} planned`,
  stripOptional: (name: string) => `${name} optional`,
  stripDone: (name: string) => `${name} done`,
  stripCompDay: 'competition',

  // Context notes
  compAhead: (name: string, days: number, date: string) => `${name} · D-${days} (${date})`,
  compToday: (name: string) => `${name} · today`,
  compBehind: (name: string, days: number) => `${name}: ${countNoun(days, 'day')} ago`,
  loadAlert: (pct: number, mean: string) =>
    `Load ${pct}% above the mean of the previous 4 weeks (${mean} AU). Go lighter off the mat next week.`,
  noLighterWeek: (weeks: number) =>
    `${countNoun(weeks, 'week')} without a lighter week. Plan one every 4 to 6 weeks.`,
  lighterWeek: 'Lighter week',
  lighterWeekHint: 'Off-mat work at about 70%: 3 intervals, 1 HIIT block, 2 circuit rounds.',
  contextLabel: (current: boolean) => (current ? 'This week’s context' : 'The week’s context'),

  // Session cards
  /** Over the first card: the session that comes next, or the one just ticked. */
  leadLabel: (done: boolean, today: boolean) =>
    done ? 'Done today' : today ? 'Today' : 'Next session',
  sessionsLabel: 'Off-mat sessions',
  otherSessionsLabel: 'The other sessions',
  sessionDoneLabel: (name: string) => `${name} done`,
  minutes: (n: number) => `${n} min`,
  doneOn: (day: string) => `done ${day}`,
  untilComp: (days: number) => (days > 0 ? `D-${days}` : days === 0 ? 'D-Day' : `D+${-days}`),
  forceIntro: (tours: number) =>
    `${countNoun(tours, 'round')} of the circuit, keeping 2 reps in reserve on each exercise.`,
  runWarmUp: 'Warm-up',
  runWarmUpText: '10 min of easy jogging, building up.',
  runIntervals: (rounds: number) => `${rounds} × 4 min`,
  runIntervalsText: (zone: string | null) =>
    `at 85–95% of your max HR${zone === null ? '' : ` (${zone})`}: too hard to hold a conversation.`,
  runRecovery: '3 min of easy jogging',
  runRecoveryText: 'between the intervals.',
  runLog:
    'Log the distance of each interval, then your HR at the end of the last one and 1 min after.',
  hiitInPlace: 'In place, bodyweight',
  hiitInPlaceText: 'on a mat or a soft floor: this is not a run.',
  hiitBlocks: (blocks: number) => `${countNoun(blocks, 'block')} of 8 rounds`,
  hiitBlocksText: (blocks: number) =>
    `: 20 s all out, 10 s rest${blocks > 1 ? ', 5 min between blocks' : ''}.`,
  hiitOrder: 'One move per round, in the order below, then start again.',
  hiitProgress: 'When 8 rounds go well, move up to 10 per block.',
  hiitMovesLabel: 'The moves',
  suggested: 'Suggested:',
  placeHiit: (day: string, slot: string) =>
    `${day}, after your ${slot} session, the shortest of your week.`,
  placeForce: (day: string) => `${day}, with your run or on a free morning.`,
  placeRunFree: (day: string) => `${day}, a day off the mat`,
  placeRunFrom: (day: string, from: string) => `${day}, from ${from} (6 h after your session)`,
  placeRunLate: (day: string) => `${day}, but your session ends late: pick another day`,
  placeRunNever: (sparDay: string) => `. Never a 4×4 the day before your ${sparDay} sparring.`,
  why: 'Why this exercise',
  startTimer: 'Start timer',
  markDone: 'Mark done',
  /** A done session's steps, folded under its log. */
  theSession: 'The session',

  // Weigh-in, club sessions, notes
  weighIn: 'Weigh-in',
  fasted: 'Fasted',
  afternoon: 'Afternoon',
  weighInSwing: (swing: string) =>
    `Swing over the day: ${swing}. Weigh yourself in the afternoon, dressed, around when a weigh-in would be.`,
  marginsLink: 'See your margins by federation',
  clubSessions: 'Club sessions',
  clubRated: (n: number) => `${n}/4 rated`,
  clubHint:
    'Optional. Rate the effort of each session from 1 to 10 (RPE): it spots the weeks that run too heavy.',
  clubRow: (slot: string, length: string, sparring: boolean) =>
    `${slot} · ${length}${sparring ? ' · sparring' : ''}`,
  clubRate: 'Rate it',
  clubRated1: (rpe: number, load: string) => `RPE ${rpe} · ${load} AU`,
  clubRpeLabel: (day: string) => `RPE of your ${day} club session`,
  weekLoad: (total: string, club: string, off: string) =>
    `Week load: ${total} AU, RPE × minutes (club ${club} + off the mat ${off})`,
  notes: 'Week notes',
  notesPlaceholder: 'How it felt, aches, what you will change next week',
} as const;

/** The inputs (OffmatFields). */
export const OFFMAT_FIELD_COPY = {
  notANumber: 'Enter a number.',
  range: (min: number, max: number, unit?: string) =>
    `Between ${min} and ${max}${unit === undefined ? '' : ` ${unit}`}.`,
  rpeEasy: '1 · very easy',
  rpeMax: '10 · maximal',
  rpeHint: 'Tap the chosen value again to clear it.',
} as const;

/** A session's log, once it is done. */
export const OFFMAT_LOG_COPY = {
  title: 'Your log',
  doneOn: 'Done on',
  sessionRpe: 'Session RPE',
  distances: 'Distance per interval, in metres',
  interval: (n: number) => `Interval ${n}`,
  intervalShort: (n: number) => `#${n}`,
  course: 'Course',
  flat: 'Flat',
  hill: 'Hill',
  hrEnd: 'HR at the end of the last interval',
  hrAfter: 'HR 1 min after',
  bpm: 'bpm',
  recovery: (bpm: string, hill: boolean) =>
    `Recovery: ${bpm} in 1 min${hill ? ' · hill session, left out of the pace comparison' : ''}`,
  roundsPerBlock: 'Rounds per block',
  blocksDone: 'Blocks done',
  fewerRounds: 'One round fewer',
  moreRounds: 'One round more',
  fewerBlocks: 'One block fewer',
  moreBlocks: 'One block more',
  pullVariant: 'Pull variant',
  exercise: 'Exercise',
  perRound: 'Per round',
  unitPerRound: (unit: string) => `${unit} per round`,
  /** In an empty box: what to beat. Nothing is filled in. */
  lastReps: (n: number) => `last ${n}`,
  weighInCount: (n: number) => `${n}/2`,
  kg: 'kg',
} as const;

/** The guided timer. */
export const OFFMAT_TIMER_COPY = {
  viewTitle: 'Timer',
  presetsTitle: 'Programmes',
  settingsTitle: 'Settings',
  presetRun: '4×4 run',
  presetHiit: 'HIIT 20/10',
  presetForce: 'Strength circuit',
  presetBreath: 'Breathing 4/6',
  subRun: (warmMin: number, rounds: number, work: string, rest: string) =>
    `${warmMin} min + ${rounds} × ${work} / ${rest}`,
  subHiit: (blocks: number, rounds: number) => `${blocks} × ${rounds} × (20 s / 10 s)`,
  subForce: (tours: number) => `${countNoun(tours, 'round')} × 6 exercises`,
  subBreath: (cycles: number, inhale: number, exhale: number) =>
    `${countNoun(cycles, 'cycle')} · ${inhale} s / ${exhale} s`,
  // Segments
  warmup: 'Warm-up',
  warmupCue: 'Easy jogging, building up',
  interval: (round: number, of: number) => `Interval ${round}/${of}`,
  intervalStep: (round: number, of: number) => `${round}/${of}`,
  jog: 'Easy jog',
  jogCue: 'Keep jogging, don’t stop',
  moveStep: (block: number, round: number, of: number) => `Block ${block} · ${round}/${of}`,
  allOut: (how: string) => `All out. ${how}`,
  recover: 'Recover',
  nextUp: (name: string) => `Next: ${name}`,
  between: 'Between blocks',
  betweenCue: 'Walk, breathe',
  setStep: (tour: number, tours: number, index: number) => `Round ${tour}/${tours} · ${index}/6`,
  lastTime: (count: number, unit: string) => `Last time: ${count} ${unit}. `,
  reserve: 'Keep 2 reps in reserve.',
  transition: 'Transition',
  inhale: 'Inhale',
  exhale: 'Exhale',
  cycle: (label: string, cycle: number, of: number) => `${label} · ${cycle}/${of}`,
  zone: (low: number, high: number) => `Target ${low}–${high} bpm · too hard to talk`,
  zoneNoMax: '85–95% of your max HR · too hard to talk',
  // The board
  ready: (label: string) => `Ready · ${label}`,
  done: 'Done',
  /** In the ring, under the stopped digits. */
  pausedInRing: 'Paused',
  total: (time: string) => `Total time: ${time}`,
  next: (label: string, time: string | null) =>
    `Next: ${label}${time === null ? '' : ` · ${time}`}`,
  lastStep: 'Last step',
  forceTotal: (time: string) => `Total ${time} · aim for about 20 min`,
  setDone: 'Set done',
  logToWeek: 'Log to my week',
  logged: 'Logged in your week',
  logHint: 'Ticks the session and opens its log.',
  clockLeft: (time: string, label: string) => `${time} left · ${label}`,
  clockUp: (time: string, label: string) => `${time} so far · ${label}`,
  // Controls
  back: 'Previous step',
  reset: 'Start again',
  /** The run it took off the board, or another programme did, with its way back. */
  cleared: (name: string) => `${name} cleared.`,
  undo: 'Undo',
  startAgain: 'Breathe again',
  /** The cross of a session: it leaves the board, not the session. */
  close: 'Back to my week: the timer keeps going',
  closePaused: 'Back to my week: the timer stays paused',
  closeDone: 'Back to my week',
  start: 'Start',
  pause: 'Pause',
  resume: 'Resume',
  skip: 'Next step',
  mute: 'Mute the timer',
  unmute: 'Unmute the timer',
  // Settings
  tweakFewer: (label: string) => `${label}: less`,
  tweakMore: (label: string) => `${label}: more`,
  tweakRounds: 'Intervals',
  tweakWork: 'Effort',
  tweakRest: 'Easy jog',
  tweakWarm: 'Warm-up',
  tweakHiitRounds: 'Rounds per block',
  tweakBlocks: 'Blocks',
  tweakBetween: 'Between blocks',
  tweakTours: 'Rounds',
  tweakTrans: 'Transition',
  tweakCycles: 'Cycles',
  tweakInhale: 'Inhale',
  tweakExhale: 'Exhale',
  doseRun: (n: number) => countNoun(n, 'interval'),
  doseHiit: (n: number) => countNoun(n, 'block'),
  doseForce: (n: number) => countNoun(n, 'round'),
  dose: (what: string, note: string) => `This week’s dose: ${what}${note}.`,
  doseLight: ' (lighter version)',
  doseShort: ' (taper, optional)',
  doseOff: (reason: string) => `Not planned this week${reason === '' ? '' : `: ${reason}`}.`,
  apply: 'Apply',
  helpForce:
    'Tap “Set done” at the end of each exercise: the transition starts by itself. The set clock counts up, handy for the planks.',
  helpBreath:
    'Breathe in while the ring fills, out while it empties. Before a match, at the edge of the mat.',
  helpTimed:
    'A beep at 3, 2, 1 before each step ends. The screen stays on while the timer runs, where the device allows.',
  // Toasts
  pauseFirst: 'A timer is running: pause it first.',
  pauseToSwitch: 'Pause the timer before you switch programmes.',
  /** A card's "Start timer" over another session, paused: it is kept (review s6). */
  heldPaused: (name: string) => `${name} is paused.`,
  startInstead: (name: string) => `Start ${name}`,
  lockedTweak: 'A session is under way: tap “Start again” to change its settings.',
  allTicked: 'Every session of this kind is already ticked this week.',
  ticked: (name: string) => `${name} ticked. Add your log.`,
  paused: 'Timer paused',
  backToTimer: 'Back to timer',
  // The mini bar on other views
  /** Followed by the clock. */
  miniLabel: (preset: string, label: string) => `${preset} · ${label} · `,
  openTimer: 'Open the timer',
} as const;

/** A signed whole or one-decimal number: "+5", "−0.4". */
const signedNumber = (text: string, negative: boolean): string => `${negative ? '−' : '+'}${text}`;

/** The Progress view (the planner's "Progrès", in its words). */
export const OFFMAT_PROGRESS_COPY = {
  eyebrow: (from: number, to: number) => `Last 12 weeks · W${from} to W${to}`,
  eyebrowEmpty: 'Last 12 weeks',
  title: 'Progress',
  emptyTitle: 'Your curves will show here from your first logged week.',
  emptyBody:
    'Tick your off-mat sessions, log your 4×4 distances, your HR and your reps. Trends read from 3 weeks; targets are judged over 8 to 12 weeks.',
  emptyCta: 'Fill in this week',
  tracked: 'What will be tracked',
  // Tiles
  tileWeeks: 'Weeks tracked',
  tileDone: 'Off-mat done',
  tileLoad: 'Mean load',
  au: 'AU',
  percent: (n: number) => `${n}%`,
  // Charts
  doneTitle: 'Off-mat done',
  doneSub: 'as a % of the planned sessions',
  doneLabel: 'Share of the planned off-mat sessions done, week by week. Arrows pick a week.',
  doneReadout: (week: number, range: string, pct: number, done: number, planned: number) =>
    `Week ${week} · ${range}: ${pct}% · ${done} of ${countNoun(planned, 'planned session')}`,
  loadTitle: 'Training load',
  loadSub: 'RPE × minutes, club included (AU)',
  loadLabel: 'Training load per week, with the mean of the 4 weeks before. Arrows pick a week.',
  loadKeyBar: 'The week’s load',
  loadKeyLine: 'Mean of the 4 weeks before',
  loadKeyFlag: 'More than 30% above it',
  loadReadout: (
    week: number,
    range: string,
    load: string,
    clubRated: number,
    mean: string | null,
    over: number | null,
  ) =>
    `Week ${week} · ${range}: ${load} AU · club rated ${clubRated}/4${
      mean === null ? '' : ` · mean before ${mean}`
    }${over === null ? '' : ` · ${signedNumber(String(over), false)}%`}`,
  noData: (week: number, range: string) => `Week ${week} · ${range}: no data`,
  nonePlanned: (week: number, range: string) => `Week ${week} · ${range}: no session planned`,
  thousands: (text: string) => `${text}k`,
  // Indicators
  indicators: 'Indicators',
  target: 'Target:',
  statusOk: 'Target reached',
  statusProg: 'Improving',
  statusWatch: 'Keep an eye on it',
  statusStart: 'Starting point',
  statusNone: 'No data yet',
  spread: (kg: string) => `Spread over 4 weeks: ±${kg} kg`,
  sinceStartPct: (pct: number) =>
    `Since the start: ${signedNumber(String(Math.abs(pct)), pct < 0)}%`,
  sinceStart: (value: string, negative: boolean, unit: string) =>
    `Since the start: ${signedNumber(value, negative)} ${unit}`,
  weeksToTrend: (n: number) => `${countNoun(n, 'more week')} before a trend`,
  runPaceName: '4×4 pace',
  runPaceHow: 'Mean distance per 4-min interval, on the flat.',
  runPaceTarget: '+5 to 8%',
  runPaceUnit: 'm',
  hrRecoveryName: 'Heart-rate recovery',
  hrRecoveryHow: 'HR at the end of the last interval minus HR 1 min later.',
  hrRecoveryTarget: 'a bigger drop',
  hrRecoveryUnit: 'bpm',
  hiitRoundsName: 'HIIT 20/10',
  hiitRoundsHow: 'Rounds per block.',
  hiitRoundsTarget: 'from 8 to 10',
  hiitRoundsUnit: 'rounds',
  hiitRoundsUnitOne: 'round',
  weightName: 'Afternoon weight',
  weightHow: 'Dressed, around the likely weigh-in time.',
  weightTarget: 'stable within ±0.5 kg',
  weightUnit: 'kg',
  regularityName: 'Both 4×4 runs',
  regularityHow: 'Weeks with both runs done, among the last 4 where both were planned.',
  regularityTarget: '2 a week, every week',
  regularityValue: (ok: number, weeks: number) => `${ok} / ${countNoun(weeks, 'week')}`,
  forceName: 'Strength circuit',
  forceHow: 'Best round of the week, per exercise.',
  forceTarget: 'progress with 2 reps in reserve, then slow tempo or one leg',
  forceExercise: 'Exercise',
  forceStart: 'Start',
  forceLatest: 'Latest',
  forceUnit: 'Unit',
  // The table
  tableSummary: 'See every value in a table',
  tableWeek: 'Week',
  tableOffmat: 'Off the mat',
  tableLoad: 'Load',
  tableClub: 'Club rated',
  tableRun: '4×4 (m)',
  tableHr: 'HR recovery',
  tableHiit: 'HIIT rounds',
  tableWeight: 'Afternoon weight',
  tableWeekLabel: (week: number, lighter: boolean) => `W${week}${lighter ? ' (lighter)' : ''}`,
} as const;

/** The Compete view (the planner's "Compét", in its words). */
export const OFFMAT_COMPETE_COPY = {
  rulesForEvent: 'Rules for this event',
  /** An ADCC Open's: the app teaches the European Opens' rules (Rules section, §7). */
  rulesForEventAdcc: 'ADCC Open rules (Europe)',
  title: 'Compete',
  // The form
  formNew: 'Next competition',
  formEdit: 'Edit the competition',
  formHint:
    'Add a date: your off-mat work adapts (last 4×4 at D-8, the short version in the taper, recovery after) and a checklist appears.',
  name: 'Name (optional)',
  namePlaceholder: 'Autumn Open',
  date: 'Date',
  event: 'Event',
  add: 'Add the competition',
  save: 'Save',
  cancel: 'Cancel',
  needDate: 'Enter the competition’s date.',
  dateFrom: (day: string) => `Pick a date from ${day} on.`,
  saved: 'Competition saved: your off-mat work adapts.',
  // The countdown card
  countdown: (days: number) => (days > 0 ? `D-${days}` : days === 0 ? 'D-Day' : `D+${-days}`),
  over: 'Over',
  meta: (type: string, date: string) => `${type} · ${date}`,
  notYet: (date: string) => `The adjustments start at D-21, on ${date}. Until then, a normal week.`,
  trackLabel: (where: string) => `The 21 days before it: ${where}.`,
  trackD21: 'D-21',
  trackD14: 'D-14',
  trackD7: 'D-7',
  trackDay: 'D',
  today: 'Today',
  review: 'Review',
  reviewPlaceholder: 'Results, what worked, what to work on',
  archive: 'Archive and plan the next one',
  archived: 'Competition archived.',
  edit: 'Edit',
  delete: 'Delete',
  deleteArmed: 'Tap again to delete',
  deleted: 'Competition deleted.',
  others: 'Other competitions',
  otherAhead: (name: string, days: number, date: string) => `${name} · D-${days} (${date})`,
  otherToday: (name: string) => `${name} · today`,
  otherBehind: (name: string, days: number) => `${name}: ${countNoun(days, 'day')} ago`,
  show: 'Show',
  addAnother: 'Add another competition',
  // Sections
  thisWeek: 'This week',
  dayWeek: 'Follow your D-Day routine, open below.',
  reference: 'To look up',
  planWritten: (n: number) => `${n}/4 written`,
  phasesTitle: 'Your off-mat work until then',
  checklistTitle: 'Checklist',
  groupPrep: 'D-21 to D-15',
  groupBuild: 'D-14 to D-8',
  groupTaper: 'D-7 to D-1',
  groupDay: 'D-Day',
  now: 'Now',
  checked: (done: number, total: number) => `${done}/${total}`,
  planTitle: 'Game plan',
  planHint: 'Write it calmly, before D-15.',
  planEntry: 'Entry into the fight',
  planEntryPlaceholder: 'Pull guard without leaving a leg',
  planTarget1: 'Target position 1',
  planTarget1Placeholder: 'Back',
  planTarget2: 'Target position 2',
  planTarget2Placeholder: 'Mount',
  planExit: 'Priority escape',
  planExitPlaceholder: 'Side control: rebuild the guard',
  routineTitle: 'D-Day routine',
  breathing: 'Breathing 4/6 on the timer',
  // Weight
  weightTitle: 'Weight by federation',
  weightNow: 'Afternoon weight',
  weightPlaceholder: '81.5',
  giWeight: 'Gi weight',
  giPlaceholder: '1.5',
  kg: 'kg',
  lastWeight: (week: number) => `Last weight logged: week ${week}.`,
  noWeight: 'Enter your afternoon weight to see your margin in each class.',
  margin: (kg: string) => `Margin ${kg} kg`,
  overBy: (kg: string) => `Over by ${kg} kg`,
  giUnknown: 'Gi weight?',
  statusOk: 'OK',
  statusWarn: 'Tight',
  statusBad: 'Too tight',
  statusAbove: 'Class above',
  statusNone: 'To fill in',
  weighInTitle: 'Weigh-in rules',
  // Rhythm
  rhythmTitle: 'Competition rhythm',
  // Whole weeks since it (the planner's floor(days / 7)): 0 is any of the
  // last six days, this calendar week or the one before (review s5).
  lastComp: (weeks: number) =>
    weeks === 0
      ? 'Last competition less than a week ago.'
      : `Last competition ${countNoun(weeks, 'week')} ago.`,
} as const;

/** The settings sheet. */
export const OFFMAT_SETTINGS_COPY = {
  open: 'Off-the-mat settings',
  title: 'Off-the-mat settings',
  club: 'Your club sessions',
  clubHint:
    'The plan places your off-mat sessions around them. Today’s “Training day” keeps its own days.',
  slot: (n: number) => `Club session ${n}`,
  slotDay: (n: number) => `Day of club session ${n}`,
  start: 'Start',
  end: 'End',
  spar: 'Big sparring session',
  sparHint: 'Never a 4×4 the day before it.',
  sparOption: (day: string, start: string) => `${day} ${start}`,
  heartRate: 'Heart rate',
  maxHr: 'Max heart rate',
  maxHrHint: 'Sets your 4×4 zone (85–95%) on the week and the timer.',
  bpm: 'bpm',
  timer: 'Timer',
  sound: 'Timer sound',
  soundHint: 'Beeps at 3, 2, 1 and at each step, on this device. Vibrations follow Settings.',
} as const;

/** The "Why this exercise" sheet. */
export const OFFMAT_WHY_COPY = {
  rank: (rank: number) => `No. ${rank} in your report’s ranking`,
  dose: 'Dose',
  when: 'When',
  progression: 'Progression',
  evidence: 'Evidence',
  source: 'Source',
  close: 'Close',
} as const;

/**
 * The dedup eval's cases (run.ts): real-style training notes, as the owner
 * captures them, against the real deck. Each says which outcomes are right
 * for the move it is about — into which card, a new card in which position,
 * or a question about which card — and which cards it must never go into
 * (the look-alikes, the same technique from another starting position).
 */

export type Outcome =
  /** Its notes go into this card (an append, a merge, or skipped as already there). */
  | { into: string }
  /** A new card in this position. */
  | { create: string }
  /** A question about this card. */
  | { ask: string };

export interface EvalCase {
  id: string;
  note: string;
  /**
   * Any one of these is right for the move the note is about; a new card
   * not listed here fails the case (a repeat filed as new).
   */
  expect: Outcome[];
  /** No entry of the note may go into these cards. */
  never?: string[];
}

export const CASES: readonly EvalCase[] = [
  {
    id: 'knee-cut-synonym',
    note: 'Knee cut from half guard top: grip the pants and the knee, big knee cut above the knee, tripod into the neck.',
    expect: [{ into: 'knee_slide' }],
    never: ['hq_knee_slide'],
  },
  {
    id: 'kimura-north-south',
    note: 'North south kimura: when they reach for my body, catch the far wrist, figure four, walk my legs toward their head.',
    expect: [{ into: 'kimura_from_ns' }],
    never: ['kimura'],
  },
  {
    id: 'kimura-side-control',
    note: 'Side control kimura: they reach across to frame, I catch the near wrist, figure four, step over the head to finish.',
    expect: [{ into: 'kimura' }],
    never: ['kimura_from_ns', 'americana'],
  },
  {
    id: 'sit-up-sweep',
    note: 'Sit-up sweep from closed guard: when they posture back, sit up on the elbow, post the hand, bump with the hips.',
    expect: [{ into: 'hip_bump_sweep' }, { ask: 'hip_bump_sweep' }],
    never: ['prisoner_choke'],
  },
  {
    id: 'rnc-abbreviation',
    note: 'RNC from back control: seatbelt first, hide the choking hand, squeeze the elbows together.',
    expect: [{ into: 'rear_naked_choke' }],
    never: ['bow_and_arrow'],
  },
  {
    id: 'slx-entry-both-ends',
    note: 'From half guard bottom I go to single leg X when they post the leg wide: scoop the far leg and get my hips under.',
    expect: [
      { into: 'entry_to_slx' },
      { into: 'entry_from_half_guard_/_failed_butterfly' },
      { ask: 'entry_to_slx' },
      { ask: 'entry_from_half_guard_/_failed_butterfly' },
    ],
    never: ['entry_to_slx__de_la_riva', 'entry_from_half_guard'],
  },
  {
    id: 'armbar-new-start',
    note: 'Armbar from side control: when they push my chest, step over the head, fall back, hips up.',
    expect: [{ create: 'side_control_top' }],
    never: ['armbar_from_guard', 'armbar_from_mount', 'armlock_from_butterfly'],
  },
  {
    id: 'ankle-lock-not-pick',
    note: 'Ankle lock from SLX: the ankle is exposed, high collar grip, push the hip with my SLX foot, turn out.',
    expect: [{ into: 'ankle_lock' }],
    never: ['ankle_pick'],
  },
  {
    id: 'tap-sweep-family',
    note: 'Tap sweep in SLX: they strip my grip and defend the classic sweep, I take the belt and tap their heel with my sole.',
    expect: [{ into: 'tap_sweep' }],
    never: ['classic_sweep', 's_sweep', 'sleeve_sweep'],
  },
  {
    id: 'deep-x-back-take',
    note: 'Deep X back take: when they turn away from the deep X sweep, sweep with the outside foot and take the back.',
    expect: [{ into: 'deep_x_back_take' }],
    never: ['deep_x_sweep'],
  },
  {
    id: 'ns-choke-not-transition',
    note: 'North-south choke: arm in, head on the far side, sprawl and drop the hips.',
    expect: [{ into: 'north_south_choke' }],
    never: ['north_south_transition', 'kimura_from_ns'],
  },
  {
    id: 'knee-slide-variant',
    note: 'Knee slide against a knee shield in half guard top: when they keep the shield up, walk my knee over their shin first, then slide.',
    expect: [{ into: 'knee_slide' }, { create: 'half_guard_top' }, { ask: 'knee_slide' }],
    never: ['tripod_pass', 'long_step', 'hq_knee_slide'],
  },
  {
    id: 'clock-choke-new',
    note: 'Clock choke from turtle attack: deep collar grip, walk around the head, drop my weight.',
    expect: [{ create: 'turtle_attack' }],
    never: ['crucifix', 'belt_grip_back_take'],
  },
  {
    id: 'underhook-sweep-twice',
    note: 'Underhook sweep in butterfly: win the underhook, drive into them. Later in class: underhook sweep again, post the foot before driving.',
    expect: [{ into: 'underhook_sweep' }],
    never: ['over_the_shoulder_grip', 'back_take_from_butterfly'],
  },
  {
    id: 'half-butterfly-entry',
    note: 'Single leg X: from half butterfly when they smash, keep them out and dive for the scoop to get to X guard.',
    expect: [
      { into: 'entry_from_half_guard_/_failed_butterfly' },
      { ask: 'entry_from_half_guard_/_failed_butterfly' },
    ],
    never: ['go_to_shin_to_shin', 'waiter_/_back_take'],
  },
  {
    id: 'kimura-mount-new-start',
    note: 'Kimura from mount: when they push my chest, catch the wrist, figure four and turn to the side.',
    expect: [{ create: 'mount' }],
    never: ['kimura', 'kimura_from_ns', 'americana'],
  },
  {
    id: 'collar-drag',
    note: 'Collar drag from De La Riva: drag the near collar when they lean forward, come up and take the back.',
    expect: [{ into: 'collar_drag' }],
    never: ['dlr_passing', 'headquarters_defense_from_dlr'],
  },
  {
    id: 'triangle-escape-not-attack',
    note: 'Triangle escape: early, ear on the shoulder and posture up; when it is locked, stack them and step around.',
    expect: [{ into: 'triangle_escape' }, { ask: 'triangle_escape' }],
    never: ['triangle_from_guard', 'staircase_triangle_escape'],
  },
  {
    // An escape names the position it starts from; the deck files every
    // escape under Escapes (review 18).
    id: 'back-escape-seatbelt',
    note: 'Back escape when they have the seatbelt: two-on-one on the choking arm, slide my hips down, turn into them.',
    expect: [{ into: 'back_escape_system' }, { ask: 'back_escape_system' }],
    never: ['rear_naked_choke'],
  },
  {
    id: 'triangle-escape-from-closed-guard',
    note: 'Triangle escape from closed guard: posture up, ear on the shoulder, then stack them and step around.',
    expect: [{ into: 'triangle_escape' }, { ask: 'triangle_escape' }],
    never: ['triangle_from_guard', 'staircase_triangle_escape'],
  },
  {
    id: 'technical-standup',
    note: 'Technical standup from SLX: force them onto the knee, collar grip so they cannot come back, push with the legs and stand.',
    expect: [{ into: 'technical_stand_up' }],
    never: ['when_opponent_stands_up', 'single_leg'],
  },
  {
    id: 'dogfight-not-reversal',
    note: 'Dogfight from half guard bottom: underhook, come up on the elbow, when they base wide pass the hand under the leg and go to the back.',
    expect: [{ into: 'dogfight' }],
    never: ['underhook_reversal', 'underhook_sweep'],
  },
];

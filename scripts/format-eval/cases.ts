/**
 * The format-fix eval's cases (SPEC §6 `/api/ai/format`): notes shaped like
 * the deck — the owner's terse bullets, `**If …:**` branches, `### ` sections,
 * an appended capture — each with advice the AI fix applies. Written for the
 * eval, not copied from the deck: the owner's own cards come in through
 * `-- --backup <zip>` and are never committed.
 */
export interface FormatCase {
  id: string;
  /** The card's name (a new title may not repeat it). */
  name: string;
  notes: string;
}

export const CASES: readonly FormatCase[] = [
  {
    id: 'numbered-lines',
    name: 'Rear Mount Escape',
    notes: [
      '### Ways out',
      '',
      '1. **Choking side** — both hands on the choking wrist, pull it down to my chest',
      '2. **Underhook side** — walk the shoulders to the mat, then turn in',
      '3. **Hooks** — kick the bottom hook off first (one leg free = space to turn)',
      '4. **If he flattens me** — elbows tight, roll him to the open side',
    ].join('\n'),
  },
  {
    id: 'long-or-step',
    name: 'Single Leg Finish',
    notes: [
      '**If he sprawls:**',
      '- Head up and hips under me OR post a hand on his thigh, lift the shoulder, keep the leg tight to my chest',
      '- Turn the corner until square',
      '- Pull the sleeve, pin it, switch to the double (he ends on his knees) OR step around for the back OR drop to a front headlock (wrap the neck, chest on his shoulder, steady pressure until I reach the hips) OR if he follows, "windshield wiper" to the other side',
    ].join('\n'),
  },
  {
    id: 'crowded-step',
    name: 'Sleeve Sweep',
    notes: [
      '- Grip both sleeves',
      '- Foot on the near hip. Kick the hip away. Pull the sleeve across and come up on the elbow.',
      '- Drive to the knees and finish on top',
    ].join('\n'),
  },
  {
    id: 'long-section',
    name: 'Toreando Pass',
    notes: [
      '- Grip both pant legs at the knee',
      '- Stand tall, hips back',
      '- Push the knees to one side',
      '- Step wide to the other side',
      '- Drop the near hip on his thigh',
      '- Switch to a crossface',
      '- Kill the far underhook',
      '- Walk the hips to side control',
      '- Settle the weight before moving on',
      '- Knee on belly if he turns in',
    ].join('\n'),
  },
  {
    id: 'deep-nesting',
    name: 'Half Guard Retention',
    notes: [
      '- Keep the knee shield up',
      '  - Frames',
      '    - Forearm across the collarbone',
      '      - elbow to my knee if he drives in',
      '- Recover the underhook when he reaches',
    ].join('\n'),
  },
  {
    id: 'indent-tabs',
    name: 'Seatbelt Control',
    notes: ['- Over-under grip', '\t- Choking hand high', '  - Elbow tight', '- Hooks in'].join(
      '\n',
    ),
  },
  {
    id: 'indented-titles',
    name: 'Kimura Trap',
    notes: [
      '- Figure four on the far arm',
      '  ## From half guard',
      '- Sit up into him',
      '- Pull the elbow behind his back',
    ].join('\n'),
  },
  {
    id: 'appended-capture',
    name: 'Hip Bump Sweep',
    notes: [
      '- Sit up, post on the hand behind me',
      '- Bump the hips into his chest',
      '',
      '---',
      '*Added from a capture (2026-10-14)*',
      '- Switch to the kimura when he posts on the mat. Grip the wrist. Sit back and pull the elbow over his head.',
    ].join('\n'),
  },
  {
    id: 'mixed-advice',
    name: 'Collar Drag',
    notes: [
      '### Set-up',
      '1. Same-side collar grip, the other hand on the sleeve',
      '2. Sit to the hip',
      '',
      '### Drag',
      '- Pull the collar down and across while the hip escapes and the far leg pushes his knee, then come up behind him and take the back with the seatbelt before he turns in',
    ].join('\n'),
  },
  {
    id: 'symbols-and-shorthand',
    name: 'SLX Entry',
    notes: [
      '- From DLR → grab the ankle, hips > knee line, inside foot on the hip (= the X hook) — don’t let him square up. If he steps back: follow with the ankle grip / switch to the outside hook',
    ].join('\n'),
  },
];

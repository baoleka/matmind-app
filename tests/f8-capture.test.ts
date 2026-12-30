/**
 * F8 tests: Capture pure logic — share-target param merge (nonEmpty →
 * dedupe-substring → join newline, SPEC §7/§11), draft merging idempotency,
 * file-import kind detection, inbox source resolution.
 */
import { describe, expect, it } from 'vitest';
import {
  importKind,
  mergeIntoDraft,
  mergeShareText,
  readShareParams,
  resolveSource,
} from '../src/app/screens/capture/captureLogic';
import {
  ATTACH_CANDIDATE_LIMIT,
  attachFinder,
  draftAfterAttach,
  noteVideo,
} from '../src/app/screens/capture/attachLogic';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { extractVideoMatch } from '../src/shared/video';

describe('readShareParams', () => {
  it('returns null when no share params are present', () => {
    expect(readShareParams('')).toBeNull();
    expect(readShareParams('?item=abc')).toBeNull();
  });

  it('parses title/text/url individually', () => {
    expect(readShareParams('?text=hello')).toEqual({ title: null, text: 'hello', url: null });
    expect(readShareParams('?title=T&text=hello&url=https%3A%2F%2Fx.test')).toEqual({
      title: 'T',
      text: 'hello',
      url: 'https://x.test',
    });
  });

  it('treats present-but-empty params as present (share sheets send them)', () => {
    expect(readShareParams('?title=&text=note')).toEqual({ title: '', text: 'note', url: null });
  });
});

describe('mergeShareText (spec rule: [title,text,url] nonEmpty, dedupeSubstring, join \\n)', () => {
  it('joins distinct parts with newlines in [title, text, url] order', () => {
    expect(mergeShareText({ title: 'Title', text: 'Body', url: 'https://a.test' })).toBe(
      'Title\nBody\nhttps://a.test',
    );
  });

  it('drops empty and whitespace-only parts', () => {
    expect(mergeShareText({ title: '  ', text: 'Body', url: null })).toBe('Body');
    expect(mergeShareText({ title: null, text: null, url: null })).toBe('');
  });

  it('drops a part that is a substring of another (url inside text)', () => {
    expect(
      mergeShareText({
        title: null,
        text: 'watch this https://y.test/v?id=1 later',
        url: 'https://y.test/v?id=1',
      }),
    ).toBe('watch this https://y.test/v?id=1 later');
  });

  it('drops a title repeated at the start of the text (YouTube-style shares)', () => {
    expect(
      mergeShareText({
        title: 'Knee cut details',
        text: 'Knee cut details — grip the collar',
        url: null,
      }),
    ).toBe('Knee cut details — grip the collar');
  });

  it('keeps exactly one copy of identical parts', () => {
    expect(mergeShareText({ title: 'same', text: 'same', url: null })).toBe('same');
  });

  it('a later longer part supersedes an earlier shorter one without reordering survivors', () => {
    expect(mergeShareText({ title: 'abc', text: 'zzz', url: 'abc def' })).toBe('zzz\nabc def');
  });
});

describe('mergeIntoDraft', () => {
  it('fills an empty draft', () => {
    expect(mergeIntoDraft('', 'shared text')).toBe('shared text');
    expect(mergeIntoDraft('   \n', 'shared text')).toBe('shared text');
  });

  it('appends to an existing draft with a newline', () => {
    expect(mergeIntoDraft('my note', 'shared text')).toBe('my note\nshared text');
  });

  it('is idempotent (StrictMode double-effect safe)', () => {
    const once = mergeIntoDraft('my note', 'shared text');
    expect(mergeIntoDraft(once, 'shared text')).toBe(once);
  });

  it('keeps the longer text when one contains the other', () => {
    expect(mergeIntoDraft('knee cut', 'knee cut details')).toBe('knee cut details');
    expect(mergeIntoDraft('knee cut details', 'knee cut')).toBe('knee cut details');
  });

  it('ignores empty incoming text', () => {
    expect(mergeIntoDraft('draft', '  \n ')).toBe('draft');
  });

  it('a long run of spaces inside the draft is not re-read from each space (a `\\s+$` search did)', () => {
    // ~0.9 s at 40,000 spaces before, growing with the square; now linear.
    const draft = `a${' '.repeat(100_000)}b`;
    const start = performance.now();
    const merged = mergeIntoDraft(draft, 'shared text');
    expect(performance.now() - start).toBeLessThan(250);
    expect(merged).toBe(`${draft}\nshared text`);
  });

  it('trimEnd strips exactly what the `\\s+$` it replaced stripped, for every BMP character', () => {
    const differ: string[] = [];
    for (let code = 0; code <= 0xffff; code += 1) {
      const c = String.fromCharCode(code);
      const draft = `x${c}${c}`;
      if (draft.trimEnd() !== draft.replace(/\s+$/u, '')) differ.push(code.toString(16));
    }
    expect(differ).toEqual([]);
  });
});

describe('importKind', () => {
  it('accepts .md, .txt (text) and .docx (docx), case-insensitively', () => {
    expect(importKind('notes.md')).toBe('text');
    expect(importKind('NOTES.TXT')).toBe('text');
    expect(importKind('seminar.docx')).toBe('docx');
    expect(importKind('Seminar.DOCX')).toBe('docx');
  });

  it('rejects everything else', () => {
    expect(importKind('photo.jpg')).toBeNull();
    expect(importKind('archive.doc')).toBeNull();
    expect(importKind('noextension')).toBeNull();
  });
});

describe('resolveSource', () => {
  it('picks the most specific contributor: import > share > typed', () => {
    expect(resolveSource(false, false)).toBe('typed');
    expect(resolveSource(true, false)).toBe('share');
    expect(resolveSource(false, true)).toBe('import');
    expect(resolveSource(true, true)).toBe('import');
  });
});

describe('noteVideo (the link "Attach" takes, with the title that came with it)', () => {
  const OLD = 'https://youtu.be/AAAAAAAAAAA';
  const NEW = 'https://youtu.be/BBBBBBBBBBB';
  const taken = (draft: string, share: { title: string; text: string } | null) => {
    const video = noteVideo(draft, share);
    return video && [video.match.token, video.match.index, video.title];
  };

  it.each([
    ['no link', 'Knee cut', null, null],
    ['one typed or pasted: no title', `See ${OLD}`, null, [OLD, 4, '']],
    ['the one shared, under an older one', `${OLD}\nKimura\n${NEW}`, 'Kimura', [NEW, 36, 'Kimura']],
    [
      'the one shared, over one typed since',
      `Kimura\n${NEW}\n${OLD}`,
      'Kimura',
      [NEW, 7, 'Kimura'],
    ],
    ['the one shared is gone: the note’s first', `${OLD}\nKimura`, 'Kimura', [OLD, 0, '']],
    ['a share with no link', `${OLD}\nKimura`, 'Kimura', [OLD, 0, '']],
    [
      'an older link that begins like it is not it',
      `${NEW}?t=90\n${NEW}`,
      'Kimura',
      [NEW, 34, 'Kimura'],
    ],
  ] as const)('%s', (name, draft, title, expected) => {
    const text = name === 'a share with no link' ? 'Kimura' : `Kimura\n${NEW}`;
    expect(taken(draft, title === null ? null : { title, text })).toEqual(expected);
  });

  it('a share of two videos: one, then the other, before an older one', () => {
    const second = 'https://youtu.be/CCCCCCCCCCC';
    const share = { title: 'Seminar', text: `${NEW}\n${second}` };
    expect(taken(`${OLD}\n${NEW}\n${second}`, share)).toEqual([NEW, 29, 'Seminar']);
    expect(taken(`${OLD}\n${second}`, share)).toEqual([second, 29, 'Seminar']);
    expect(taken(OLD, share)).toEqual([OLD, 0, '']);
  });
});

describe('draftAfterAttach (what stays in the draft once the link is attached)', () => {
  const LINK = 'https://youtu.be/dQw4w9WgXcQ?t=90';
  /** Invisible format characters (Cf), built so no tool turns them into literals. */
  const ZWSP = String.fromCharCode(0x200b);
  const RLM = String.fromCharCode(0x200f);
  /** As Capture runs it: the match found in the draft, then the draft without it. */
  const after = (draft: string): string => {
    const match = extractVideoMatch(draft);
    if (match === null) throw new Error(`no video in ${draft}`);
    return draftAfterAttach(draft, match);
  };

  it.each([
    [LINK],
    [`${LINK}…`],
    [`${LINK}。`],
    [`“${LINK}”`],
    [`  « ${LINK} »  `],
    [`(${LINK}).`],
    [`<${LINK}>`], // Discord's no-embed form, a plain-text email autolink
    [`${LINK} ${ZWSP}`], // an invisible format character
    [`${RLM}${LINK}${RLM}`],
    [`${LINK} ???`],
  ])(
    'only punctuation, symbols or invisibles around the link is a pure link share: %j',
    (draft) => {
      expect(after(draft)).toBe('');
    },
  );

  it('an emoji or another symbol beside the link is nothing too (max review run 0, attachLogic.ts:29)', () => {
    // Built from code points so no tool rewrites them: 🔥 (So), ➡ + VS16 (So, Mn),
    // 👍 + a skin tone (So, Sk), € (Sc), ` (Sk).
    const fire = String.fromCodePoint(0x1f525);
    const arrow = String.fromCodePoint(0x27a1, 0xfe0f);
    const thumb = String.fromCodePoint(0x1f44d, 0x1f3fd);
    for (const decoration of [fire, arrow, thumb, '€', '`']) {
      expect(after(`${decoration} ${LINK}`), decoration).toBe('');
      expect(after(`${LINK} ${decoration}${decoration}`), decoration).toBe('');
    }
    // A word beside one is still a normal capture.
    expect(after(`Nice ${fire} ${LINK}`)).toBe(`Nice ${fire}`);
  });

  it('words around the link stay for a normal capture', () => {
    expect(after(`Underhook first: ${LINK}`)).toBe('Underhook first:');
    expect(after(`${LINK}\nthen the whizzer`)).toBe('then the whizzer');
    expect(after(`${LINK} #halfguard`)).toBe('#halfguard');
    expect(after(`@coach ${LINK}`)).toBe('@coach');
  });

  it('the link found is the one taken out, not an earlier copy of it inside another link', () => {
    const redirect = 'https://www.google.com/url?q=https://youtu.be/dQw4w9WgXcQ';
    expect(after(`${redirect} https://youtu.be/dQw4w9WgXcQ`)).toBe(redirect);
  });
});

describe('attachFinder (attach-video picker)', () => {
  const NOW = '2026-08-24T10:00:00.000Z';
  const position = (id: string, name: string, sort: number, deleted = false): PositionRow => ({
    id,
    name,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: sort,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: deleted ? NOW : null,
  });
  const technique = (
    id: string,
    positionId: string,
    name: string,
    sort: number,
    deleted = false,
  ): TechniqueRow => ({
    id,
    position_id: positionId,
    name,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: sort,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: deleted ? NOW : null,
  });

  const positions = [
    position('half_guard_bottom', 'Half Guard Bottom', 0),
    position('mount', 'Mount', 1),
    position('gone', 'Tombstoned', 2, true),
  ];
  const techniques = [
    technique('entry_to_slx', 'half_guard_bottom', 'Entry to SLX', 0),
    technique('old_sweep', 'half_guard_bottom', 'Old Sweep', 1, true),
    technique('armbar', 'mount', 'Armbar', 0),
    technique('orphan', 'gone', 'Orphan', 0),
  ];

  const find = attachFinder(positions, techniques);
  const ids = (query: string, finder = find): string[] => finder(query).rows.map((c) => c.id);

  it('lists live positions each followed by their live techniques', () => {
    expect(ids('')).toEqual(['half_guard_bottom', 'entry_to_slx', 'mount', 'armbar']);
    expect(ids('  ')).toEqual(ids(''));
    expect(find('').rows[1]).toMatchObject({
      kind: 'technique',
      positionName: 'Half Guard Bottom',
    });
    expect(find('')).toMatchObject({ more: 0, near: false });
  });

  it('matching a position surfaces its whole family; technique query narrows', () => {
    expect(ids('half guard')).toEqual(['half_guard_bottom', 'entry_to_slx']);
    expect(ids('armbar')).toEqual(['armbar']);
    expect(find('zzz')).toEqual({ rows: [], more: 0, near: false });
    expect(ids('orphan')).toEqual([]);
  });

  it('finds what the app’s search finds: words apart, a short name, the position a card is in (3.9)', () => {
    // The old filter wanted the letters typed in one stretch of the name.
    expect(ids('entry slx')).toEqual(['entry_to_slx']);
    expect(ids('single leg x')).toEqual(['entry_to_slx']);
    expect(ids('slx half guard')).toEqual(['entry_to_slx']);
    expect(ids('ARMBAR mount')).toEqual(['armbar']);
  });

  it('one letter wrong still finds it, and says so', () => {
    expect(find('armbaz')).toMatchObject({ near: true, rows: [{ id: 'armbar' }] });
    expect(find('armbar').near).toBe(false);
  });

  it('the best answer is first, and a position stays on top of its own cards', () => {
    const finder = attachFinder(
      [
        position('hg', 'Half Guard', 0),
        position('ks', 'Knee Shield', 1),
        position('m', 'Mount', 2),
      ],
      [
        technique('hg_knee', 'hg', 'Counter the Knee Shield', 0),
        technique('ks_sweep', 'ks', 'Old School', 0),
        technique('ks_named', 'ks', 'Knee Shield Sweep', 1),
        technique('m_arm', 'm', 'Armbar', 0),
      ],
    );
    expect(ids('knee shield', finder)).toEqual(['ks', 'ks_named', 'ks_sweep', 'hg_knee']);
  });

  it('stops at 40 rows and says how many are left; a word finds any of them', () => {
    const many = Array.from({ length: 60 }, (_, n) => technique(`t${n}`, 'mount', `Move ${n}`, n));
    const finder = attachFinder([position('mount', 'Mount', 0)], many);
    expect(finder('').rows).toHaveLength(ATTACH_CANDIDATE_LIMIT);
    expect(finder('').more).toBe(21);
    expect(finder('move').more).toBe(20);
    expect(ids('move 59', finder)).toEqual(['t59']);
    expect(finder('move 59').more).toBe(0);
  });
});

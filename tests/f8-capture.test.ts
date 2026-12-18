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
import { buildAttachCandidates, draftAfterAttach } from '../src/app/screens/capture/attachLogic';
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

describe('buildAttachCandidates (attach-video picker)', () => {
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

  it('lists live positions each followed by their live techniques', () => {
    const out = buildAttachCandidates(positions, techniques, '');
    expect(out.map((c) => c.id)).toEqual(['half_guard_bottom', 'entry_to_slx', 'mount', 'armbar']);
    expect(out[1]).toMatchObject({ kind: 'technique', positionName: 'Half Guard Bottom' });
  });

  it('matching a position surfaces its whole family; technique query narrows', () => {
    expect(buildAttachCandidates(positions, techniques, 'half guard').map((c) => c.id)).toEqual([
      'half_guard_bottom',
      'entry_to_slx',
    ]);
    expect(buildAttachCandidates(positions, techniques, 'armbar').map((c) => c.id)).toEqual([
      'armbar',
    ]);
    expect(buildAttachCandidates(positions, techniques, 'zzz')).toEqual([]);
  });
});

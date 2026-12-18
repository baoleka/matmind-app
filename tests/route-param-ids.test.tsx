/**
 * A content id survives its link (max review run 5, nav.ts:10). React Router
 * hands route params DECODED — it decodes the path per segment before
 * matching, `%2F` back to `/` in a splat — and the technique, Library and
 * Rehearse screens decoded them a second time. sanitizeId keeps '%', so an
 * id holding a valid escape (`kesa_70%30_pressure`, linked as `%2530`) came
 * out as another id: "Technique not found" from every link, the Library
 * position page gone, Rehearse back to free practice. The screens read their
 * params as given now.
 *
 * The graph's `#<id>` links keep the raw id (legacy deep links) and the
 * graph decodes its hash (`idFromHash`: a browser percent-encodes what a
 * fragment may not hold raw, é included) — so the builders escape '%' alone,
 * and the hash decodes back to the id.
 */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { describe, expect, it } from 'vitest';
import { libraryPositionPath, techniquePath } from '../src/app/nav';
import { idFromHash } from '../src/app/screens/graph/graphLogic';
import { parseDeepLink, urlForState } from '../src/app/screens/graph/urlState';
import { graphLink } from '../src/app/screens/technique/techniqueLogic';
import { drillHrefs } from '../src/shared/situation';

const IDS = [
  'kesa_70%30_pressure',
  '#1_armbar', // a hash that starts with '#' (B4 review round 3)
  '100%_guard',
  'entry_from_half_guard_/_failed_butterfly',
  'stance_&_grip_fighting',
  'é_pass',
  'plain_id',
];

function Probe({ name }: { name: string }) {
  return <p>{useParams()[name] ?? '(none)'}</p>;
}

/** The param the app's own route pattern hands its screen for `url`. */
function paramAt(url: string): string {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/technique/*" element={<Probe name="*" />} />
        <Route path="/library/:positionId" element={<Probe name="positionId" />} />
        <Route path="/rehearse/:techniqueId" element={<Probe name="techniqueId" />} />
      </Routes>
    </MemoryRouter>,
  );
  const text = /<p>([\s\S]*)<\/p>/.exec(html)?.[1] ?? '';
  // renderToStaticMarkup escapes `&`.
  return text.replaceAll('&amp;', '&');
}

describe('a route param is the id, as the router hands it', () => {
  it.each(IDS)('%s through /technique/*, /library/:id and /rehearse/:id', (id) => {
    expect(paramAt(techniquePath(id))).toBe(id);
    expect(paramAt(libraryPositionPath(id))).toBe(id);
    expect(paramAt(`/rehearse/${encodeURIComponent(id)}`)).toBe(id);
  });

  it('the screens read their param without decoding it again', () => {
    for (const file of [
      'src/app/screens/technique/TechniqueScreen.tsx',
      'src/app/screens/library/LibraryScreen.tsx',
      'src/app/screens/rehearse/RehearseScreen.tsx',
    ]) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/safeDecode\w*\(\s*params/u);
      expect(source, file).not.toMatch(/decodeURIComponent\(\s*params/u);
    }
  });
});

describe('a graph #id link decodes back to its id', () => {
  it.each(IDS)('%s through graphLink and the drill links', (id) => {
    // `new URL` serialises a fragment as a browser's location.hash does.
    const hashOf = (href: string): string => new URL(href, 'https://matmind.test').hash;
    expect(idFromHash(hashOf(graphLink(id)))).toBe(id);
    const hrefs = drillHrefs(id);
    expect(idFromHash(hashOf(hrefs.graphHref))).toBe(id);
    expect(idFromHash(hashOf(hrefs.tonightHref))).toBe(id);
  });

  it.each(IDS)('%s through the graph’s own address bar (urlForState → parseDeepLink)', (id) => {
    // The graph writes its selection into its URL; a refresh, a share or Back
    // reads it cold (B6 review round 1, urlState.ts:159).
    const url = urlForState({
      selected: id,
      sheet: null,
      filters: { search: '', conceptIds: [], type: null },
    });
    const parsed = new URL(url, 'https://matmind.test');
    expect(parseDeepLink({ hash: parsed.hash, search: parsed.search }).hashId).toBe(id);
  });

  it('a plain id keeps its legacy raw link', () => {
    expect(graphLink('entry_to_slx')).toBe('/graph#entry_to_slx');
    expect(drillHrefs('entry_to_slx').graphHref).toBe('/graph#entry_to_slx');
  });
});

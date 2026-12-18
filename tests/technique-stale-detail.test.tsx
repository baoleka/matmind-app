/**
 * A technique's live detail never answers for the previous id (max review
 * run 5, TechniqueScreen.tsx:150). dexie-react-hooks keeps its last result
 * for the first render after its dependencies change, and the technique
 * page stays mounted across /technique/y → /technique/x: x's view mounted
 * with y's detail (a reference page's, say), and the self-test that
 * `?test=1` asks for latched off before x's own detail arrived — x opened
 * with its notes in the clear. The editor's "Add to it instead" showed "This
 * technique no longer exists" for a frame the same way (the create mode's
 * `null`). `useTechnique` answers undefined (loading) until the query for
 * the id asked has answered.
 *
 * LIVE on the fake DOM, with a stand-in `useLiveQuery` that keeps its last
 * value while the querier re-runs on new dependencies, as dexie-react-hooks
 * does.
 */
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { useTechnique } from '../src/app/db/repo';
import { installFakeDom } from './helpers/fakeDom';
import { memorySyncDb } from './helpers/memorySyncDb';

vi.mock('dexie-react-hooks', async () => {
  const React = await import('react');
  return {
    useLiveQuery: (querier: () => unknown, deps: unknown[] = []) => {
      const [value, setValue] = React.useState<unknown>(undefined);
      React.useEffect(() => {
        let alive = true;
        void Promise.resolve(querier()).then((next) => {
          if (alive) setValue(next);
        });
        return () => {
          alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's own deps, as dexie-react-hooks
      }, deps);
      return value;
    },
  };
});

const NOW = '2026-10-31T10:00:00.000Z';

afterEach(() => {
  setDbForTesting(null);
});

function seed(): void {
  const { db, tables } = memorySyncDb();
  tables.positions?.rows.set('mount', {
    id: 'mount',
    name: 'Mount',
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
  });
  for (const [id, name] of [
    ['armbar', 'Armbar'],
    ['mount_basics', 'Mount basics'],
  ] as const) {
    tables.techniques?.rows.set(id, {
      id,
      position_id: 'mount',
      name,
      type: id === 'armbar' ? 'submission' : 'reference',
      leads_to: null,
      trigger: null,
      priority: null,
      cue: null,
      gi_only: 0,
      in_gameplan: 1,
      notes_md: '- Pinch the knees',
      sort_order: 0,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
    });
  }
  setDbForTesting(db);
}

/** Every render's answer, as `<id asked>:<loading | none | id answered>`. */
async function renders(ids: readonly (string | undefined)[]): Promise<string[]> {
  seed();
  const seen: string[] = [];
  function Probe({ id }: { id: string | undefined }) {
    const detail = useTechnique(id, NOW);
    const answer =
      detail === undefined ? 'loading' : detail === null ? 'none' : detail.technique.id;
    seen.push(`${id ?? 'new'}:${answer}`);
    return null;
  }
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.document.createElement('div') as unknown as Element);
  try {
    for (const id of ids) {
      await act(async () => {
        root.render(<Probe id={id} />);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  } finally {
    act(() => root.unmount());
    dom.uninstall();
  }
  return seen;
}

it('a new id is loading until its own detail answers — never the previous card’s', async () => {
  const seen = await renders(['mount_basics', 'armbar']);
  expect(seen).toContain('mount_basics:mount_basics');
  expect(seen).toContain('armbar:armbar');
  expect(seen.filter((entry) => entry.startsWith('armbar:'))).not.toContain('armbar:mount_basics');
});

it('the editor’s "Add to it instead": never "not found" before the card answers', async () => {
  const seen = await renders([undefined, 'armbar']);
  expect(seen).toContain('new:none');
  expect(seen).toContain('armbar:armbar');
  expect(seen).not.toContain('armbar:none');
});

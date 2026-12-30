/**
 * The Library (SPEC §7 Library): every position, and on the SAME element a
 * position's page. `/library` and `/library/:positionId` both render this
 * screen (routes.tsx), so the list is never unmounted between them:
 * - ≥ 840 px (`useWideLayout`): list and detail side by side (`.lb-split`),
 *   the open position's row `aria-current="page"`; the detail pane sticks
 *   and scrolls on its own.
 * - narrower: the position's page alone, the list kept alive but hidden in an
 *   <Activity> — Back shows it again with its DOM, search text and live data
 *   in place, so scroll restoration lands on the first frame.
 *
 * The list itself is LibraryList.tsx. Its state lives in the URL: `?q=` is the
 * search text, written with replace (typing never stacks entries); `?sort=` is
 * pushed (a deliberate change earns a back step), and an address without one
 * shows the last order picked on this device (librarySort.ts). Both ride along
 * into a position's URL, so the list beside the detail
 * keeps its filter and the way back restores it. The input keeps its own draft
 * of `?q=`: the router commits locations in a Transition, and a text input
 * controlled by a transition value loses keystrokes (and IME composition).
 *
 * "+" creates a position (`?new=position`, a linkable editor). The Inbox's
 * "Convert manually" lands here with router state `techniqueEditorPrefill`
 * (inboxLogic): the technique editor opens prefilled, saving marks the Inbox
 * item merged, and Cancel goes back to the note.
 */
import { Activity, Fragment, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { updateInboxItem, usePositionList } from '../../db/repo';
import { countNoun } from '../../../shared/plural';
import { keepUnfoldedHere, unfoldedHere } from '../../search/searchStore';
import { BookOpen, Icon, Library, Plus } from '../../ui/icons';
import { useWideLayout } from '../../ui/hooks/useMediaQuery';
import { useWallClock } from '../../ui/useWallClock';
import { Button } from '../../ui/kit/Button';
import { EmptyState } from '../../ui/kit/EmptyState';
import { IconButton } from '../../ui/kit/IconButton';
import { Screen } from '../../ui/kit/Screen';
import { Spinner } from '../../ui/kit/Spinner';
import { isAtEntry } from '../../ui/layout/entryKey';
import type { TechniqueEditorPrefill } from '../inbox/inboxLogic';
import { EditorCover } from './EditorSheet';
import {
  EDITOR_PARAMS,
  entryState,
  LIBRARY_QUERY_PARAM,
  libraryPositionPath,
  listSearch,
  withParam,
} from './libraryLogic';
import { LibraryList, LibraryPlaces } from './LibraryList';
import { LibraryPositionView } from './LibraryPositionView';
import { useLibrarySort } from './librarySort';
import { PositionEditor } from './PositionEditor';
import { TechniqueEditor } from './TechniqueEditor';
import {
  PaneScrollSave,
  SameViewScroll,
  useEditorParams,
  useListBack,
  useOncePerVisit,
  usePaneScroll,
} from './useLibraryNav';
import './library.css';

/** The Inbox's "Convert manually" router state (inboxLogic). */
function readPrefillState(state: unknown): TechniqueEditorPrefill | null {
  if (typeof state !== 'object' || state === null) return null;
  const candidate = (state as Record<string, unknown>)['techniqueEditorPrefill'];
  if (typeof candidate !== 'object' || candidate === null) return null;
  const record = candidate as Record<string, unknown>;
  if (
    typeof record['name'] !== 'string' ||
    typeof record['notesMd'] !== 'string' ||
    typeof record['inboxItemId'] !== 'string'
  ) {
    return null;
  }
  return {
    name: record['name'],
    notesMd: record['notesMd'],
    inboxItemId: record['inboxItemId'],
  };
}

export default function LibraryScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const wide = useWideLayout();
  const editor = useEditorParams();
  const list = usePositionList(useWallClock().toISOString());

  // The router hands the param decoded: it is the id as is (nav.ts).
  const positionId = params.positionId ?? null;
  const listQuery = listSearch(searchParams);
  const listBack = useListBack(`/library${listQuery}`);

  // The search draft (see the header): adopt a `?q=` this input did not
  // write — Back / Forward, a link — and ignore our own writes catching up.
  const urlQuery = searchParams.get(LIBRARY_QUERY_PARAM) ?? '';
  const [draft, setDraft] = useState({ text: urlQuery, url: urlQuery });
  let text = draft.text;
  if (draft.url !== urlQuery) {
    text = urlQuery === draft.text ? draft.text : urlQuery;
    setDraft({ text, url: urlQuery });
  }
  const writeQuery = (next: string) => {
    setDraft({ text: next, url: urlQuery });
    setSearchParams((prev) => withParam(prev, LIBRARY_QUERY_PARAM, next), { replace: true });
  };
  const [sort, writeSort] = useLibrarySort();

  const openPosition = (id: string) => {
    if (wide && id === positionId) return;
    const unfolded = unfoldedHere(text, 'library');
    void navigate(libraryPositionPath(id) + listQuery, { state: entryState('libraryList') });
    // Wide, the list stays beside the position: the groups it unfolded go onto
    // the new entry with it, so Back to that entry finds them as they were
    // (review 2026-12-17). The router's push is done by now.
    if (wide) keepUnfoldedHere(text, 'library', unfolded);
  };

  // The Inbox's "Convert manually" lands here with router state → open the
  // technique editor prefilled; saving marks the Inbox item merged and stays
  // here, with the card; Cancel goes back to the note.
  const prefill = readPrefillState(location.state);
  const oncePerVisit = useOncePerVisit();
  const takePrefill = (): boolean => isAtEntry(location.key) && oncePerVisit();
  const closePrefillEditor = () => {
    if (takePrefill()) void navigate(-1);
  };
  const onPrefillSaved = () => {
    if (prefill === null) return;
    // Before the editor's own close, which then has nothing left to do.
    if (takePrefill()) {
      void navigate(location.pathname + location.search, { replace: true, state: null });
    }
    void updateInboxItem(prefill.inboxItemId, { status: 'merged' }).catch(() => {
      // The item stays pending — the user can still discard it from the Inbox.
    });
  };
  const creating = searchParams.get('new') === 'position';

  // The detail pane scrolls on its own — a newly opened position starts at its
  // top, and Back / Forward return to where the pane was left (the shell
  // restores only the window; see usePaneScroll).
  const detailRef = useRef<HTMLElement>(null);
  usePaneScroll(detailRef, positionId ?? '');

  // ≥ 840 px this sits right above the pane's "New technique": two bare "+"
  // glyphs, one over the other, would read as one action, so the wide layout
  // labels both. A phone shows one of them at a time.
  const newPosition = wide ? (
    <Button variant="secondary" onClick={() => editor.open('new', 'position')}>
      <Icon icon={Plus} size={20} />
      New position
    </Button>
  ) : (
    <IconButton icon={Plus} label="New position" onClick={() => editor.open('new', 'position')} />
  );
  const subtitle = list !== undefined ? countNoun(list.length, 'position') : undefined;
  const listBody =
    list === undefined ? (
      <Spinner />
    ) : list.length === 0 ? (
      <>
        <EmptyState
          icon={Library}
          title="Your library is empty"
          body="Write down what you learn after training and file it from the Inbox, or start with a position."
          action={<Button onClick={() => editor.open('new', 'position')}>New position</Button>}
        />
        <LibraryPlaces />
      </>
    ) : (
      <LibraryList
        entries={list}
        text={text}
        onText={writeQuery}
        sort={sort}
        onSort={writeSort}
        currentId={wide ? positionId : null}
        onOpen={openPosition}
      />
    );
  // The open position's own editors render only while it is live (a deleted
  // or unknown id shows "Position not found", never an editor for it).
  const livePositionId = list?.some((e) => e.position.id === positionId) ? positionId : null;
  const editTechniqueId = searchParams.get('edit');
  const isAsked = EDITOR_PARAMS.some((param) => searchParams.has(param));
  // Every editor lives HERE, one keyed slot that both layouts render as the
  // same child: crossing 840 px (a rotation, a fold, a resize) swaps the
  // tree around it, never the editor — its draft survives. A closed one stays,
  // as it was, until its sheet has slid away (the Sheet's own exit).
  const editors = (
    <Fragment key="editors">
      {/* From a card's own page: its position is not read yet. */}
      {list === undefined && isAsked && <EditorCover />}
      <AnimatePresence>
        {creating && <PositionEditor key="new-position" onClose={editor.close} />}
        {prefill !== null && (
          <TechniqueEditor
            key={`inbox:${prefill.inboxItemId}`}
            defaultPositionId=""
            draftKey={`inbox:${prefill.inboxItemId}`}
            prefill={{ name: prefill.name, notesMd: prefill.notesMd }}
            onSaved={onPrefillSaved}
            onClose={closePrefillEditor}
          />
        )}
        {livePositionId !== null && searchParams.get('editpos') === '1' && (
          <PositionEditor
            key={`position:${livePositionId}`}
            positionId={livePositionId}
            onClose={editor.close}
            onDeleted={() => void navigate(`/library${listQuery}`, { replace: true })}
          />
        )}
        {livePositionId !== null && searchParams.get('new') === '1' && (
          <TechniqueEditor
            key={`new:${livePositionId}`}
            defaultPositionId={livePositionId}
            onClose={editor.close}
          />
        )}
        {livePositionId !== null && editTechniqueId !== null && editTechniqueId !== '' && (
          <TechniqueEditor
            key={`technique:${editTechniqueId}`}
            techniqueId={editTechniqueId}
            defaultPositionId={livePositionId}
            onClose={editor.close}
            onGone={editor.closeGone}
          />
        )}
      </AnimatePresence>
    </Fragment>
  );
  // What the page shows around the user's place (SameViewScroll): the split
  // view is one view whichever position is open, a narrow page is its path —
  // and a new query is a new list (the shell's reset to the top stands).
  const view = `${wide ? 'split' : location.pathname}?q=${urlQuery}`;

  if (wide) {
    const open = list?.find((e) => e.position.id === positionId);
    return (
      <>
        <SameViewScroll view={view} />
        <PaneScrollSave pane={detailRef} />
        <Screen
          variant="wide"
          title="Library"
          pageTitle={open?.position.name}
          subtitle={subtitle}
          headerRight={newPosition}
          search={false}
          bodyClassName="lb-split"
        >
          <section className="lb-split__list" aria-label="Browse">
            {listBody}
          </section>
          <section ref={detailRef} className="lb-split__detail" aria-label="Position">
            {positionId !== null ? (
              <LibraryPositionView positionId={positionId} variant="pane" />
            ) : list !== undefined && list.length > 0 ? (
              <EmptyState
                icon={BookOpen}
                title="Pick a position"
                body="Its techniques, notes and videos open here."
              />
            ) : null}
          </section>
        </Screen>
        {editors}
      </>
    );
  }

  return (
    <>
      <SameViewScroll view={view} />
      {positionId !== null && (
        <LibraryPositionView key="position" positionId={positionId} back={listBack} />
      )}
      {/* The list stays mounted under a position (hidden, not unmounted). */}
      <Activity key="list" mode={positionId !== null ? 'hidden' : 'visible'}>
        <Screen title="Library" subtitle={subtitle} headerRight={newPosition} search={false}>
          {listBody}
        </Screen>
      </Activity>
      {editors}
    </>
  );
}

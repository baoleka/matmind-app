/**
 * [F7] A position in the Library (SPEC §7): what you can do from it first —
 * its techniques, a row each — then your notes on it, then its videos. Long
 * notes show their start ("Show all notes"); over a long list of techniques
 * "Notes and videos" goes straight down to them. A row opens the technique
 * (/technique/*, F6b); its pencil opens the F7 technique editor.
 *
 * Rendered by LibraryScreen for `/library/:positionId`, in two variants:
 * - `screen` (narrow): the whole page, with a back control to the list (R-8 —
 *   in the loading and not-found states too);
 * - `pane` (≥ 840 px): the detail beside the list, with its own h2 header and
 *   no back control (the list is right there).
 *
 * Editors are linkable search params on this route (F6b's Edit button
 * deep-links here): `?editpos=1` → position editor, `?new=1` → new technique
 * (this position preselected), `?edit=<techniqueId>` → technique editor (id
 * URL-encoded in links; useSearchParams decodes on read). Opening and closing
 * go through useEditorParams (useLibraryNav.ts), which keeps the list's own
 * `?q=` / `?sort=`. The view only OPENS them: `PositionEditors` renders them,
 * from LibraryScreen's editors slot — the view itself sits at a different
 * place in the tree in each layout, so an editor inside it would remount,
 * and lose a dirty draft, whenever the window crosses 840 px.
 *
 * `positionId` arrives DECODED: the router decodes the param (ids contain
 * '/', '&', '.', even '%'), and LibraryScreen passes it on as is (nav.ts).
 */
import { useId, useRef, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { isReference } from '../../../shared/reviewCard';
import { whenLine } from '../../../shared/trigger';
import { positionKindLabel } from '../../ui/category';
import { BookOpen, Icon, Pencil, Plus } from '../../ui/icons';
import { useWallClock } from '../../ui/useWallClock';
import { PRIORITY_NAMES, StarredName } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Clip, isLongText } from '../../ui/kit/Clip';
import { EmptyState } from '../../ui/kit/EmptyState';
import { IconButton } from '../../ui/kit/IconButton';
import { ListRow } from '../../ui/kit/ListRow';
import { MasteryGlyph } from '../../ui/kit/MasteryGlyph';
import type { PageHeaderBack } from '../../ui/kit/PageHeader';
import { Screen } from '../../ui/kit/Screen';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Spinner } from '../../ui/kit/Spinner';
import { TextLink } from '../../ui/kit/TextLink';
import { navigateWithTransition } from '../../ui/layout/transitions';
import { AddVideoField } from '../../ui/video/AddVideoField';
import { VideoList } from '../../ui/video/VideoList';
import { DEFAULT_TECHNIQUE_TYPE } from '../technique/techniqueLogic';
import { usePositionDetail } from './libraryData';
import type { TechniqueListEntry } from './libraryData';
import { listSearch, techniqueDisplayName, techniquePath } from './libraryLogic';
import { NotesPreview } from './NotesPreview';
import { PositionEditor } from './PositionEditor';
import { TechniqueEditor } from './TechniqueEditor';
import { useEditorParams } from './useLibraryNav';
import './library.css';

/** A reference page's meta line: it is in the Library, never in Review. */
export const REFERENCE_ROW_LABEL = 'Reference, not a review card';

/** More techniques than this fill a phone: the notes get a way down to them. */
export const JUMP_FROM = 8;

/**
 * One technique, ONE kit row with two controls (R-4): the row opens the
 * technique, the pencil edits it — siblings, never nested, both ≥ 44 px. The
 * category is the leading disc (colour and glyph, named for screen readers);
 * the A-game star follows the name, the line under it says when to do it (a
 * B-game says so first, in words); at the end, how well it is known, and
 * "due" when it is. A reference page (shared/reviewCard.ts) is never asked:
 * its disc is the neutral book, its line says so, nothing sits at the end.
 */
function TechniqueRowItem({
  entry,
  onOpen,
  onEdit,
}: {
  entry: TechniqueListEntry;
  onOpen: () => void;
  onEdit: () => void;
}) {
  const { technique, status, level } = entry;
  const reference = isReference(technique);
  // A blank (whitespace-only) trigger is no trigger, as in Review (`hasTrigger`).
  const trigger = technique.trigger?.trim() ?? '';
  const meta = [
    technique.priority === 2 ? PRIORITY_NAMES[2] : '',
    trigger !== '' ? whenLine(trigger) : '',
  ].filter(Boolean);
  // An untyped technique is a `transition` everywhere else (its stop on the
  // map, its page): one category, one colour and glyph.
  const type =
    technique.type !== null && technique.type.trim() !== ''
      ? technique.type
      : DEFAULT_TECHNIQUE_TYPE;
  return (
    <ListRow
      leading={<CategoryAvatar type={type} ariaLabel={type} />}
      primary={
        <StarredName
          name={techniqueDisplayName(technique)}
          priority={reference ? null : technique.priority}
        />
      }
      secondary={reference ? REFERENCE_ROW_LABEL : meta.length > 0 ? meta.join(' · ') : undefined}
      trailing={
        reference ? undefined : (
          <span className="lb-row__end">
            <MasteryGlyph status={status} level={level} size={20} />
            {/* The stop says it to a screen reader. */}
            {status === 'due' && (
              <span className="lb-row__due" aria-hidden="true">
                due
              </span>
            )}
          </span>
        )
      }
      onClick={onOpen}
      chevron={false}
      secondaryAction={
        <IconButton icon={Pencil} label={`Edit ${technique.name}`} onClick={onEdit} />
      }
    />
  );
}

export interface LibraryPositionViewProps {
  /** The position id, already decoded. */
  positionId: string;
  /** The page's back control (`screen` only; the pane has none). */
  back?: PageHeaderBack;
  /** `screen` = the whole page (narrow) · `pane` = the detail beside the list (≥ 840 px). */
  variant?: 'screen' | 'pane';
}

export function LibraryPositionView({
  positionId,
  back,
  variant = 'screen',
}: LibraryPositionViewProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editor = useEditorParams();
  const titleId = useId();
  const after = useRef<HTMLElement | null>(null);
  const detail = usePositionDetail(positionId, useWallClock().toISOString());

  // The list's ?q= / ?sort= ride along, so the way back restores its filter.
  const listHref = `/library${listSearch(searchParams)}`;

  /** The frame of both variants: a Screen (h1 + back) or a pane section (h2). */
  const frame = (
    body: ReactNode,
    head?: { title: string; subtitle: string; actions: ReactNode },
  ) => {
    if (variant === 'screen') {
      return (
        <Screen
          title={head?.title ?? 'Library'}
          subtitle={head?.subtitle}
          back={back}
          headerRight={head?.actions}
        >
          {body}
        </Screen>
      );
    }
    return (
      <section className="lb-pane" aria-labelledby={head !== undefined ? titleId : undefined}>
        {head !== undefined && (
          <header className="lb-pane__head">
            <div className="lb-pane__heading">
              <h2 id={titleId} className="lb-pane__title">
                {head.title}
              </h2>
              <p className="lb-pane__subtitle">{head.subtitle}</p>
            </div>
            <div className="lb-pane__actions">{head.actions}</div>
          </header>
        )}
        {body}
      </section>
    );
  };

  if (detail === undefined) return frame(<Spinner />);
  if (detail === null) {
    return frame(
      <EmptyState
        icon={BookOpen}
        title="Position not found"
        body="It may have been renamed or deleted on another device."
        action={
          <Button variant="secondary" onClick={() => void navigate(listHref)}>
            Back to Library
          </Button>
        }
      />,
    );
  }

  const { position, entries } = detail;
  const actions = (
    <>
      <IconButton icon={Pencil} label="Edit position" onClick={() => editor.open('editpos', '1')} />
      {variant === 'pane' ? (
        // The pane sits under the list header's "New position" (≥ 840 px):
        // labelled, so the two "+" never read as the same action (A5).
        <Button variant="secondary" onClick={() => editor.open('new', '1')}>
          <Icon icon={Plus} size={20} />
          New technique
        </Button>
      ) : (
        <IconButton icon={Plus} label="New technique" onClick={() => editor.open('new', '1')} />
      )}
    </>
  );

  const hasNotes = position.notes_md.trim() !== '';
  const afterLabel = hasNotes ? 'Notes and videos' : 'Videos';
  // Sections under the Screen's h1, or under the pane's h2 (see `frame`).
  const section = variant === 'screen' ? 'h2' : 'h3';
  const jump = (): void => {
    after.current?.scrollIntoView({ block: 'start' });
    after.current?.focus({ preventScroll: true });
  };

  return frame(
    <>
      <div className="lb-head">
        <SectionLabel as={section}>
          {entries.length > 0 ? (
            <>
              {'Techniques · '}
              <span className="k-num">{entries.length}</span>
            </>
          ) : (
            'Techniques'
          )}
        </SectionLabel>
        {entries.length > JUMP_FROM && (
          <TextLink quiet onClick={jump}>
            {afterLabel}
          </TextLink>
        )}
      </div>
      {entries.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="No techniques yet"
          body="Add the first technique for this position."
          action={<Button onClick={() => editor.open('new', '1')}>Add technique</Button>}
        />
      ) : (
        // R-6: long lists skip off-screen rows (on the rows' parent).
        <Card padding="none" className="lb-techlist k-list--virtual k-list--wrap">
          {entries.map((entry) => (
            <TechniqueRowItem
              key={entry.technique.id}
              entry={entry}
              onOpen={() => navigateWithTransition(navigate, techniquePath(entry.technique.id))}
              onEdit={() => editor.open('edit', entry.technique.id)}
            />
          ))}
        </Card>
      )}

      <section ref={after} className="lb-after" tabIndex={-1} aria-label={afterLabel}>
        {hasNotes && (
          <>
            <SectionLabel as={section}>Notes</SectionLabel>
            <Card>
              <Clip key={position.id} long={isLongText(position.notes_md)} more="Show all notes">
                <NotesPreview
                  notesMd={position.notes_md}
                  mode="plain"
                  subheadLevel={variant === 'screen' ? 3 : 4}
                />
              </Clip>
            </Card>
          </>
        )}

        <SectionLabel as={section}>Videos</SectionLabel>
        <VideoList owner={{ kind: 'position', id: position.id }} />
        <AddVideoField owner={{ kind: 'position', id: position.id }} />
      </section>
    </>,
    { title: position.name, subtitle: positionKindLabel(position), actions },
  );
}

export interface PositionEditorsProps {
  /** The open position (decoded, and live — LibraryScreen renders this only then). */
  positionId: string;
  /** Where a deleted position's page goes: the list, with its `?q=` / `?sort=`. */
  listHref: string;
}

/**
 * The position route's editors (`?editpos=1`, `?new=1`, `?edit=<id>` — see the
 * header). LibraryScreen renders them in its editors slot, which keeps one
 * place in the tree in both layouts: rotating a tablet, unfolding a phone or
 * resizing a window across 840 px keeps an open editor and its draft.
 */
export function PositionEditors({ positionId, listHref }: PositionEditorsProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editor = useEditorParams();
  const editTechniqueId = searchParams.get('edit');
  return (
    <>
      {searchParams.get('editpos') === '1' && (
        <PositionEditor
          positionId={positionId}
          onClose={editor.close}
          onDeleted={() => void navigate(listHref, { replace: true })}
        />
      )}
      {searchParams.get('new') === '1' && (
        <TechniqueEditor defaultPositionId={positionId} onClose={editor.close} />
      )}
      {editTechniqueId !== null && editTechniqueId !== '' && (
        <TechniqueEditor
          techniqueId={editTechniqueId}
          defaultPositionId={positionId}
          onClose={editor.close}
        />
      )}
    </>
  );
}

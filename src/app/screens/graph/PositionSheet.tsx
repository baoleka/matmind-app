/**
 * Position bottom sheet on the graph (SPEC §7): opened by "Notes" on a
 * position's card — makes positions first-class without leaving the canvas.
 * Name, notes preview, videos (list + paste-to-add) and a Library jump; full
 * editing stays on the Library screen.
 *
 * `PositionSheetBody` is the content with no Sheet around it (Phase 1 spec
 * §1 CORRECTION): graph v2 owns ONE non-modal sheet for both of its kinds
 * and renders this inside it, or bare in the desktop side panel. A modal
 * `<dialog>` nested in that non-modal sheet would restore the scrim, swallow
 * canvas taps (defect D2) and steal Escape from the peel chain — which is
 * why the old modal `PositionSheet` wrapper (and `PositionSheetHost`, its
 * only importer) are gone (Phase 2 P2-T7).
 *
 * The head is the kit SheetHeader, as a technique's: what it is, its name on
 * the full width, the map's actions on it as named buttons. Layout is the
 * kit's plus one graph.css rule (`.g-possheet-missing`; GraphScreen, this
 * lazy chunk's only importer, loads that sheet) — no inline style (A7).
 */
import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router';
import { getDb } from '../../db/dexie';
import { libraryPositionPath } from '../../nav';
import { positionKindLabel } from '../../ui/category';
import { Library, X } from '../../ui/icons';
import { ActionBar, type ActionBarSlot, type ActionItem } from '../../ui/kit/ActionBar';
import { IconButton } from '../../ui/kit/IconButton';
import { PositionAvatar } from '../../ui/kit/PositionAvatar';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SheetHeader } from '../../ui/kit/SheetHeader';
import { Spinner } from '../../ui/kit/Spinner';
import { Stack } from '../../ui/kit/Stack';
import { AddVideoField } from '../../ui/video/AddVideoField';
import { VideoList } from '../../ui/video/VideoList';
import { NotesPreview } from '../library/NotesPreview';

export interface PositionSheetBodyProps {
  positionId: string;
  onClose: () => void;
  /** The position's name, once read: the accessible name of the sheet or panel around it. */
  onTitle?: (title: string | undefined) => void;
  /** The map's own actions; without them the bar holds "Library" alone. */
  actionBar?: ActionBarSlot;
}

export function PositionSheetBody({
  positionId,
  onClose,
  onTitle,
  actionBar,
}: PositionSheetBodyProps) {
  const navigate = useNavigate();
  const position = useLiveQuery(async () => {
    const row = await getDb().positions.get(positionId);
    return row !== undefined && row.deleted_at === null ? row : null;
  }, [positionId]);

  const name = position?.name;
  useEffect(() => {
    onTitle?.(name);
  }, [onTitle, name]);

  if (position === undefined) return <Spinner />;
  if (position === null) return <p className="g-possheet-missing">Position not found.</p>;

  // Where everything about it can be changed: its page in the Library.
  const library: ActionItem = {
    label: 'Library',
    icon: Library,
    ariaLabel: 'Open in Library',
    onClick: () => {
      onClose();
      void navigate(libraryPositionPath(position.id));
    },
  };
  const barLabel = `Actions for ${position.name}`;
  const own = <ActionBar label={barLabel} actions={[library]} />;

  return (
    <Stack gap={4}>
      <SheetHeader
        title={position.name}
        path={
          <>
            <PositionAvatar position={position} size={28} />
            {positionKindLabel(position)}
          </>
        }
        tools={<IconButton icon={X} label="Close" onClick={onClose} />}
      >
        {actionBar !== undefined ? actionBar(own, library, barLabel) : own}
      </SheetHeader>

      {position.notes_md.trim() !== '' && <NotesPreview notesMd={position.notes_md} mode="plain" />}

      <div>
        <SectionLabel>Videos</SectionLabel>
        <VideoList owner={{ kind: 'position', id: position.id }} />
        <AddVideoField owner={{ kind: 'position', id: position.id }} />
      </div>
    </Stack>
  );
}

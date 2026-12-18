/**
 * [F8] "Attach video" picker (SPEC §7 Capture): a detected YouTube,
 * Instagram, Google Drive or video-file link (its start time kept) can be
 * attached straight to a position or technique instead of going through the
 * inbox. Search + grouped candidates via the pure attachLogic.
 *
 * Candidates are kit rows (phase4 spec C-6): a position is a `strong` row,
 * each of its techniques an `indent={1}` child under it — the hierarchy is
 * the kit's `k-row--strong` / `k-row--indent`, not inline styles. A
 * technique names its position only when that row is not right above it.
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ParsedVideo } from '../../../shared/video';
import { getDb } from '../../db/dexie';
import { addMedia, type MediaOwner } from '../../db/repo';
import { haptic } from '../../pwa/haptics';
import { Card } from '../../ui/kit/Card';
import { ListRow } from '../../ui/kit/ListRow';
import { SearchField } from '../../ui/kit/SearchField';
import { Sheet } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { Stack } from '../../ui/kit/Stack';
import { toast } from '../../ui/kit/Toast';
import { VIDEO_COPY } from '../../ui/video/videoCopy';
import { addedMessage } from '../../ui/video/videoUiLogic';
import { buildAttachCandidates, type AttachCandidate } from './attachLogic';
import { CAPTURE_COPY } from './captureCopy';
import './capture.css';

export interface AttachVideoSheetProps {
  parsed: ParsedVideo;
  /** Prefilled label for the media row (share-target title, may be ''). */
  title: string;
  onClose: () => void;
  /** Called after a successful attach with the chosen owner + its name. */
  onAttached: (owner: MediaOwner, name: string) => void;
}

export interface AttachRow {
  candidate: AttachCandidate;
  /** The parent position's name, only where the row is not already under it. */
  secondary: string | undefined;
}

/**
 * The picker's rows: a technique listed right under its position (the
 * position matched, so its whole family follows it) does not repeat the
 * position's name; one whose position did not match names it.
 */
export function attachRows(candidates: readonly AttachCandidate[]): AttachRow[] {
  let under: string | null = null;
  return candidates.map((candidate) => {
    if (candidate.kind === 'position') {
      under = candidate.name;
      return { candidate, secondary: undefined };
    }
    const parent = candidate.positionName;
    return { candidate, secondary: parent !== null && parent !== under ? parent : undefined };
  });
}

export function AttachVideoSheet({ parsed, title, onClose, onAttached }: AttachVideoSheetProps) {
  const [query, setQuery] = useState('');
  const rows = useLiveQuery(async () => {
    const db = getDb();
    const [positions, techniques] = await Promise.all([
      db.positions.toArray(),
      db.techniques.toArray(),
    ]);
    return { positions, techniques };
  }, []);

  const candidates = useMemo(
    () => (rows !== undefined ? buildAttachCandidates(rows.positions, rows.techniques, query) : []),
    [rows, query],
  );

  const attach = (candidate: AttachCandidate): void => {
    haptic('success');
    const owner: MediaOwner = { kind: candidate.kind, id: candidate.id };
    addMedia(owner, parsed, title)
      .then(() => {
        toast(addedMessage(parsed, `Video attached to ${candidate.name}`), { kind: 'success' });
        onAttached(owner, candidate.name);
      })
      .catch(() => {
        toast(VIDEO_COPY.addFailed, { kind: 'error' });
      });
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={CAPTURE_COPY.attachTitle}
      initialSnap="full"
      historyKey="attach-video"
    >
      <Stack gap={3}>
        <SearchField label={CAPTURE_COPY.attachSearch} value={query} onChange={setQuery} />
        {rows === undefined ? (
          <Spinner />
        ) : candidates.length === 0 ? (
          <p className="cp-attach__empty" role="status">
            {query.trim() === '' ? CAPTURE_COPY.attachEmpty : CAPTURE_COPY.attachNone}
          </p>
        ) : (
          <Card padding="none" className="k-list--wrap">
            {attachRows(candidates).map(({ candidate, secondary }) => (
              <ListRow
                key={`${candidate.kind} ${candidate.id}`}
                onClick={() => attach(candidate)}
                indent={candidate.kind === 'technique' ? 1 : 0}
                strong={candidate.kind === 'position'}
                primary={candidate.name}
                secondary={secondary}
                chevron={false}
              />
            ))}
          </Card>
        )}
      </Stack>
    </Sheet>
  );
}

/** Video tab (SPEC §7): attached videos + paste-to-add. Works unchanged in
 * both the graph sheet and the standalone page (context-free). */
import { useMedia } from '../../db/repo';
import { Video } from '../../ui/icons';
import { EmptyState } from '../../ui/kit/EmptyState';
import { AddVideoField } from '../../ui/video/AddVideoField';
import { VIDEO_COPY } from '../../ui/video/videoCopy';
import { VideoList } from '../../ui/video/VideoList';

export function VideoTab({ techniqueId }: { techniqueId: string }) {
  const owner = { kind: 'technique', id: techniqueId } as const;
  const media = useMedia(owner);
  const empty = media !== undefined && media.length === 0;
  return (
    <div className="t-videotab">
      {empty ? (
        <EmptyState icon={Video} title={VIDEO_COPY.emptyTitle} body={VIDEO_COPY.emptyBody} />
      ) : (
        <VideoList owner={owner} />
      )}
      <AddVideoField owner={owner} />
    </div>
  );
}

/** Live video list for one owner; renders nothing when empty (hosts decide
 * the empty affordance). */
import { useMedia, type MediaOwner } from '../../db/repo';
import { VideoCard } from './VideoCard';
import './video.css';

export function VideoList({ owner }: { owner: MediaOwner }) {
  const media = useMedia(owner);
  if (media === undefined || media.length === 0) return null;
  return (
    <div className="v-list">
      {media.map((row) => (
        <VideoCard key={row.id} media={row} />
      ))}
    </div>
  );
}

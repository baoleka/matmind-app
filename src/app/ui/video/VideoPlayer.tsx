/**
 * The in-card players (SPEC §7 Video), mounted when the facade is tapped and
 * fed a src captured at that moment: an edit to the row ("Start here"
 * rewrites its url) never reloads a playing video. Each takes focus when it
 * mounts, so a keyboard user isn't dropped to <body> as the facade goes, and
 * says when it has something to show (`onReady`): until then the card keeps
 * the facade's picture behind it.
 */
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Icon } from '../icons';
import { VIDEO_COPY } from './videoCopy';
import { driveFit, type DriveFit } from './videoUiLogic';
import { useYoutubeClock } from './youtubeClock';

const FRAME_ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';

/** Whole seconds while it plays; null when it can't tell (an error, another video). */
export type OnSeconds = (seconds: number | null) => void;

export function YoutubePlayer({
  src,
  label,
  videoId,
  onSeconds,
  onReady,
}: {
  src: string;
  label: string;
  videoId: string;
  onSeconds: OnSeconds;
  onReady: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onFrameLoad = useYoutubeClock(frameRef, videoId, onSeconds);
  useEffect(() => {
    frameRef.current?.focus();
  }, []);
  return (
    <iframe
      ref={frameRef}
      src={src}
      title={label}
      allow={FRAME_ALLOW}
      allowFullScreen
      // YouTube refuses an embed that sends no referrer (Error 153).
      referrerPolicy="strict-origin-when-cross-origin"
      onLoad={() => {
        onFrameLoad();
        onReady();
      }}
    />
  );
}

/**
 * Drive's player, laid out wider than its frame and zoomed down to fit
 * (`driveFit`): the square card gets Drive's compact layout (the picture
 * clear, the controls under it), a tall full screen its phone layout (big
 * controls under the picture). It fits again whenever the frame resizes (Full
 * screen, Turn). CSS `zoom`, not a transform: Drive lays out and paints at the final
 * size, and when Drive's own fullscreen button puts the iframe in full screen
 * the browser sizes it 100 % but keeps its zoom (it would drop a transform),
 * so Drive's controls stay whole there too.
 */
export function DrivePlayer({
  src,
  label,
  onReady,
}: {
  src: string;
  label: string;
  onReady: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [fit, setFit] = useState<DriveFit | null>(null);
  useEffect(() => {
    frameRef.current?.focus();
  }, []);
  useEffect(() => {
    // The frame around the player (`.v-frame`). Its layout size, not its size
    // on screen, so a sheet's transform never skews the fit.
    const box = frameRef.current?.parentElement ?? null;
    if (box === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const size = entries.at(-1)?.contentRect;
      if (size !== undefined) setFit(driveFit(size.width, size.height));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return (
    <iframe
      ref={frameRef}
      src={src}
      title={label}
      allow={FRAME_ALLOW}
      allowFullScreen
      style={
        fit === null
          ? undefined
          : { width: `${fit.width}px`, height: `${fit.height}px`, zoom: fit.scale }
      }
      onLoad={onReady}
    />
  );
}

/** What went wrong with a file: it won't play, or it stopped loading (MEDIA_ERR_NETWORK). */
export type FileProblem = 'unplayable' | 'stalled';

export function fileProblemOf(code: number | undefined): FileProblem {
  return code === 2 ? 'stalled' : 'unplayable';
}

/** The parts of a <video> its handlers read (a fake element in tests). */
export interface VideoState {
  currentTime: number;
  duration: number;
  videoWidth: number;
  error: { code: number } | null;
}

/**
 * The browser's own player. The src's `#t=` media fragment opens it at the
 * start; one seek on `loadedmetadata` covers a browser that ignores it.
 */
export function FilePlayer({
  src,
  label,
  start,
  openUrl,
  onSeconds,
  onSoundOnly,
  onReady,
}: {
  src: string;
  label: string;
  start: number | null;
  openUrl: string;
  onSeconds: OnSeconds;
  onSoundOnly: () => void;
  onReady: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const openRef = useRef<HTMLAnchorElement>(null);
  /** What went wrong, and whether the player held focus when it did. */
  const [problem, setProblem] = useState<{ kind: FileProblem; hadFocus: boolean } | null>(null);
  useEffect(() => {
    videoRef.current?.focus();
  }, []);
  useEffect(() => {
    // The focused player is gone: its way out takes focus, never <body>.
    if (problem?.hadFocus === true) openRef.current?.focus();
  }, [problem]);

  if (problem !== null) {
    return (
      <div className="v-notice" role="status">
        <span>{problem.kind === 'stalled' ? VIDEO_COPY.fileStalled : VIDEO_COPY.fileError}</span>
        <a
          ref={openRef}
          className="v-open"
          href={openUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {VIDEO_COPY.openIt}
          <span className="k-visually-hidden">, opens in a new tab</span>
          <Icon icon={ExternalLink} size={16} />
        </a>
      </div>
    );
  }

  return (
    <video
      ref={videoRef}
      src={src}
      aria-label={label}
      controls
      playsInline
      autoPlay
      preload="metadata"
      onLoadedMetadata={(event) => {
        const video: VideoState = event.currentTarget;
        if (start !== null && video.currentTime < start - 0.5 && start < video.duration) {
          event.currentTarget.currentTime = start;
        }
        // HEVC .mov in a browser without HEVC: the sound plays, the picture doesn't.
        if (video.videoWidth === 0) onSoundOnly();
      }}
      onLoadedData={onReady}
      onTimeUpdate={(event) => onSeconds(Math.floor(event.currentTarget.currentTime))}
      onError={(event) => {
        const hadFocus = videoRef.current !== null && document.activeElement === videoRef.current;
        setProblem({ kind: fileProblemOf(event.currentTarget.error?.code), hadFocus });
        onSeconds(null);
        onReady();
      }}
    />
  );
}

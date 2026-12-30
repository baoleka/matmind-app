/**
 * One attached video (SPEC §7 Video), derived from its stored url alone
 * (videoCardModel).
 *
 * Playable — YouTube, Google Drive, a video file: a facade (YouTube's
 * thumbnail, else a placeholder) swaps for the player on tap, so nothing
 * loads until asked and an offline tap toasts instead of loading a dead
 * player. The picture stays behind the player until it has something to show,
 * a spinner where the play sign was. The player's src is captured at that tap,
 * so "Start here" (which rewrites the row's url) moves the chip without
 * reloading the video. Under it: the label, the start chip and Edit; then
 * "Start here · m:ss" while a YouTube or file video reports its time, Drive's
 * sharing hint, and the Open link, at the start.
 *
 * External — Instagram or any other link: a card that opens a new tab.
 *
 * Touch events stop propagating: the technique sheet attaches sibling-swipe
 * handlers to its whole content div, and a horizontal drag on a card must
 * not page to a sibling technique.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { MediaRow } from '../../../shared/types';
import { START_MAX_SECONDS } from '../../../shared/video';
import { formatTime } from '../../../shared/videoTime';
import { editMedia } from '../../db/media';
import { haptic } from '../../pwa/haptics';
import { ExternalLink, Icon, Maximize, Pencil, Play, RotateCw, Timer, Video, X } from '../icons';
import { Button } from '../kit/Button';
import { Spinner } from '../kit/Spinner';
import { toast } from '../kit/Toast';
import { fullscreenSupported, useFullscreen } from './fullscreen';
import { VIDEO_COPY } from './videoCopy';
import { VideoEditForm } from './VideoEditForm';
import { DrivePlayer, FilePlayer, YoutubePlayer } from './VideoPlayer';
import { playerSrc, stopTouch, videoCardModel, type VideoCardModel } from './videoUiLogic';
import { useOnline } from '../hooks/useOnline';

/** Translucent disc + filled play triangle over the thumbnail (the disc is CSS). */
function PlayGlyph() {
  return (
    <span className="v-facade__disc">
      <Play size={24} fill="currentColor" stroke="none" aria-hidden="true" />
    </span>
  );
}

/** A player's load comes ahead of its first paint: without the picture, a blank frame between. */
export const DRAW_MS = 300;

/** What the tap on a facade started: fixed until the card unmounts. */
interface Session {
  kind: 'youtube' | 'drive' | 'file';
  src: string;
  videoId: string;
  start: number | null;
  openUrl: string;
}

function EditButton({
  editing,
  onToggle,
  buttonRef,
}: {
  editing: boolean;
  onToggle: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="k-iconbtn"
      aria-label="Edit video"
      title="Edit video"
      aria-expanded={editing}
      onClick={() => {
        haptic('tick');
        onToggle();
      }}
    >
      <Icon icon={Pencil} />
    </button>
  );
}

function StartChip({ start }: { start: number }) {
  return (
    <span className="k-chip v-start">
      <Icon icon={Timer} size={16} />
      <span className="k-visually-hidden">Starts at </span>
      <span className="k-num">{formatTime(start)}</span>
    </span>
  );
}

function OpenLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      className="v-open"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => haptic('tick')}
    >
      {label}
      <span className="k-visually-hidden">, opens in a new tab</span>
      <Icon icon={ExternalLink} size={16} />
    </a>
  );
}

/** "Start here": the card's start becomes the player's time, with an Undo. */
function setStartHere(media: MediaRow, seconds: number, previous: number | null): void {
  const next = seconds === 0 ? null : seconds;
  editMedia(media.id, { startSeconds: next })
    .then((result) => {
      if (result !== 'saved') return;
      toast(next === null ? VIDEO_COPY.fromStart : `Starts at ${formatTime(next)}`, {
        kind: 'success',
        key: `video-start:${media.id}`,
        // A second tap within the toast's life: its words and Undo, not the first's
        // (dropped, the toast said 1:00 while 1:05 was stored: B4 review round 3).
        replace: true,
        actionLabel: 'Undo',
        onAction: () => {
          editMedia(media.id, { startSeconds: previous }).catch(() => {
            toast(VIDEO_COPY.updateFailed, { kind: 'error' });
          });
        },
      });
    })
    .catch(() => {
      toast(VIDEO_COPY.updateFailed, { kind: 'error' });
    });
}

function PlayableCard({ media, model }: { media: MediaRow; model: VideoCardModel }) {
  const online = useOnline();
  const [session, setSession] = useState<Session | null>(null);
  // The player has loaded, and a moment later it has drawn: the picture can go.
  const [isLoaded, setLoaded] = useState(false);
  const [isDrawn, setDrawn] = useState(false);
  const [clock, setClock] = useState<number | null>(null);
  const [soundOnly, setSoundOnly] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  // In-app full screen (Drive): the frame holding the player, never the iframe.
  const frameRef = useRef<HTMLDivElement>(null);
  const fullRef = useRef<HTMLButtonElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const wasFull = useRef(false);
  const full = useFullscreen(frameRef);

  useEffect(() => {
    if (!isLoaded) return undefined;
    const timer = setTimeout(() => setDrawn(true), DRAW_MS);
    return () => clearTimeout(timer);
  }, [isLoaded]);

  useEffect(() => {
    // Focus follows the player: into full screen, and back to its button.
    if (full.active) exitRef.current?.focus();
    else if (wasFull.current) fullRef.current?.focus();
    wasFull.current = full.active;
  }, [full.active]);

  const play = () => {
    haptic('tick');
    if (!online) {
      toast(VIDEO_COPY.needsConnection, { kind: 'info' });
      return;
    }
    const src = playerSrc(model, window.location.origin);
    const video = model.video;
    if (src === null || video === null) return;
    if (model.kind !== 'youtube' && model.kind !== 'drive' && model.kind !== 'file') return;
    setSession({
      kind: model.kind,
      src,
      videoId: video.providerId,
      start: model.start,
      openUrl: model.openUrl ?? src,
    });
  };

  const picture =
    model.thumbnailUrl !== null && !thumbFailed ? (
      // CORS (i.ytimg.com allows any origin): a plain <img> is no-cors, and
      // the service worker's CacheFirst never stores its opaque answer —
      // the yt-thumbs cache stayed empty (max review run 5, vite.config.ts:236).
      <img
        src={model.thumbnailUrl}
        alt=""
        // Behind the player it is the same picture, already here: painted at once.
        loading={session === null ? 'lazy' : 'eager'}
        decoding={session === null ? undefined : 'sync'}
        crossOrigin="anonymous"
        onError={() => setThumbFailed(true)}
      />
    ) : (
      <div className="v-facade__placeholder" aria-hidden="true" />
    );
  const onReady = () => setLoaded(true);

  const facadeLabel =
    model.playsFromStart && model.start !== null
      ? `Play ${model.label} from ${formatTime(model.start)}`
      : `Play ${model.label}`;
  // The player's time while it plays, up to the latest start a link holds.
  const here =
    session !== null && model.reportsTime && clock !== null && clock <= START_MAX_SECONDS
      ? clock
      : null;

  return (
    <div className="k-box v-card" onTouchStart={stopTouch} onTouchEnd={stopTouch}>
      {session === null ? (
        <button
          type="button"
          className={model.kind === 'drive' ? 'v-facade v-facade--drive' : 'v-facade'}
          aria-label={facadeLabel}
          onClick={play}
        >
          {picture}
          <span className="v-facade__play">
            <PlayGlyph />
          </span>
        </button>
      ) : (
        <div
          ref={frameRef}
          className={session.kind === 'drive' ? 'v-frame v-frame--drive' : 'v-frame'}
        >
          {!isDrawn && (
            <div className="v-frame__wait" aria-hidden="true">
              {picture}
              {/* A file's player is the browser's own, with a spinner of its own. */}
              {session.kind !== 'file' && (
                <span className="v-facade__play">
                  <span className="v-facade__disc">
                    <Spinner inline size={24} />
                  </span>
                </span>
              )}
            </div>
          )}
          {session.kind === 'youtube' ? (
            <YoutubePlayer
              src={session.src}
              label={model.label}
              videoId={session.videoId}
              onSeconds={setClock}
              onReady={onReady}
            />
          ) : session.kind === 'drive' ? (
            <DrivePlayer src={session.src} label={model.label} onReady={onReady} />
          ) : (
            <FilePlayer
              src={session.src}
              label={model.label}
              start={session.start}
              openUrl={session.openUrl}
              onSeconds={setClock}
              onSoundOnly={() => setSoundOnly(true)}
              onReady={onReady}
            />
          )}
          {full.active && (
            // Over the player, top left (Drive's own pop-out sits top right).
            <div className="v-frame__bar">
              <button
                ref={exitRef}
                type="button"
                className="k-iconbtn"
                aria-label={VIDEO_COPY.exitFullScreen}
                onClick={full.exit}
              >
                <Icon icon={X} />
              </button>
              {full.canTurn && (
                <button
                  type="button"
                  className="k-iconbtn"
                  aria-label={
                    full.turned === 'landscape'
                      ? VIDEO_COPY.turnToPortrait
                      : VIDEO_COPY.turnToLandscape
                  }
                  onClick={full.turn}
                >
                  <Icon icon={RotateCw} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="v-foot">
        <span className="v-label">{model.label}</span>
        {model.start !== null && <StartChip start={model.start} />}
        <EditButton
          editing={editing}
          buttonRef={editRef}
          onToggle={() => setEditing((on) => !on)}
        />
      </div>
      <div className="v-tools">
        <div className="v-tools__main">
          {here !== null && (
            <Button
              variant="secondary"
              ariaDisabled={(here === 0 ? null : here) === model.start}
              onClick={() => setStartHere(media, here, model.start)}
            >
              Start here · <span className="k-num">{formatTime(here)}</span>
            </Button>
          )}
          {session?.kind === 'drive' && fullscreenSupported() && (
            <button
              ref={fullRef}
              type="button"
              className="k-btn k-btn--secondary"
              onClick={() => {
                haptic('tick');
                full.enter();
              }}
            >
              <Icon icon={Maximize} size={16} />
              {VIDEO_COPY.fullScreen}
            </button>
          )}
          {soundOnly && <span className="v-hint">{VIDEO_COPY.soundOnly}</span>}
        </div>
        {model.openUrl !== null && <OpenLink href={model.openUrl} label={model.openLabel} />}
      </div>
      {session?.kind === 'drive' && <p className="v-note">{VIDEO_COPY.driveHint}</p>}
      {editing && (
        <VideoEditForm
          media={media}
          model={model}
          onDone={() => {
            setEditing(false);
            editRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function LinkCard({ media, model }: { media: MediaRow; model: VideoCardModel }) {
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const text = (
    <span className="v-external__text">
      <span className="v-label">{model.label}</span>
      <span className="v-external__hint">{model.hint}</span>
    </span>
  );
  return (
    <div className="k-box v-card v-card--link" onTouchStart={stopTouch} onTouchEnd={stopTouch}>
      <div className="v-card__row">
        {model.openUrl !== null ? (
          // Instagram or another site — opens in the native app / a new tab.
          <a
            className="v-card--external"
            href={model.openUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => haptic('tick')}
          >
            <span className="v-external__glyph">
              <Icon icon={ExternalLink} size={24} />
            </span>
            {text}
          </a>
        ) : (
          <div className="v-link-static">
            <span className="v-external__glyph">
              <Icon icon={Video} size={24} />
            </span>
            {text}
          </div>
        )}
        <EditButton
          editing={editing}
          buttonRef={editRef}
          onToggle={() => setEditing((on) => !on)}
        />
      </div>
      {editing && (
        <VideoEditForm
          media={media}
          model={model}
          onDone={() => {
            setEditing(false);
            editRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

export function VideoCard({ media }: { media: MediaRow }) {
  const model = videoCardModel(media);
  return model.kind === 'external' || model.kind === 'static' ? (
    <LinkCard media={media} model={model} />
  ) : (
    <PlayableCard media={media} model={model} />
  );
}

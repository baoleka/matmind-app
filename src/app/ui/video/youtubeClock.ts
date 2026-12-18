/**
 * The YouTube player's current time, read without YouTube's script (SPEC §7
 * Video, "Start here").
 *
 * The iframe embeds with `enablejsapi=1&origin=<page origin>`, and this speaks
 * the same postMessage handshake YouTube's own widget API (www-widgetapi.js)
 * does: post `{"event":"listening"}` to the player until it answers; it then
 * pushes `initialDelivery` / `infoDelivery` messages whose `info` carries
 * `currentTime`, `playerState` and `videoData.video_id`. Loading
 * https://www.youtube.com/iframe_api instead would run unpinned third-party
 * code in the app's origin, where the session token and the local data live.
 *
 * Read-only: no command is ever sent. If nothing arrives (the wire format
 * changes, a blocker strips it), no time is reported and "Start here" never
 * shows; playback is unaffected.
 */
import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from 'react';

export const YT_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

/** The widget API's cadence while it waits for the player. */
export const LISTEN_EVERY_MS = 250;
/** No answer by then: stop asking (the player stays fine, just silent). */
export const LISTEN_GIVE_UP_MS = 15_000;
const MESSAGE_MAX = 1_000_000;
/** `playerState` 1 = playing. */
const PLAYING = 1;

export interface YoutubeMessage {
  event: string;
  currentTime: number | null;
  playerState: number | null;
  videoId: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** One message from the player, or null for anything else. */
export function parseYoutubeMessage(data: unknown): YoutubeMessage | null {
  if (typeof data !== 'string' || data.length > MESSAGE_MAX) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.event !== 'string') return null;
  const info = parsed.info;
  const message: YoutubeMessage = {
    event: parsed.event,
    currentTime: null,
    playerState: null,
    videoId: null,
  };
  if (isRecord(info)) {
    const time = info.currentTime;
    if (typeof time === 'number' && Number.isFinite(time) && time >= 0) message.currentTime = time;
    if (typeof info.playerState === 'number') message.playerState = info.playerState;
    const videoData = info.videoData;
    // Read as it comes, an empty id too: it is not the card's video, so the
    // time hides until a delivery names the card's video again — never a
    // wrong-video time offered meanwhile (an end-screen pick still loading).
    if (isRecord(videoData) && typeof videoData.video_id === 'string') {
      message.videoId = videoData.video_id;
    }
  } else if (parsed.event === 'onStateChange' && typeof info === 'number') {
    message.playerState = info;
  }
  return message;
}

/** The time a delivery carries, else null. */
export function readYoutubeTime(data: unknown): number | null {
  const message = parseYoutubeMessage(data);
  if (message === null) return null;
  return message.event === 'infoDelivery' || message.event === 'initialDelivery'
    ? message.currentTime
    : null;
}

const LISTENING = JSON.stringify({ event: 'listening', id: 1, channel: 'widget' });

/**
 * Reports the player's whole-second time through `onSeconds` (null while it
 * plays another video, an end-screen pick). Returns the handler for the
 * iframe's `onLoad`, which (re)starts the handshake.
 *
 * The player's deliveries are DELTAS (the widget API merges each `info` into
 * what it knows): `videoData` comes once, when the video changes, and the
 * ticks after it carry only the time. So the video last named is kept, and
 * every time is read against it.
 */
export function useYoutubeClock(
  frameRef: RefObject<HTMLIFrameElement | null>,
  videoId: string,
  onSeconds: (seconds: number | null) => void,
): () => void {
  const timers = useRef<{
    every: ReturnType<typeof setInterval> | null;
    giveUp: ReturnType<typeof setTimeout> | null;
  }>({ every: null, giveUp: null });
  const played = useRef(false);
  /** The video the player last named; null until it names one. */
  const playing = useRef<string | null>(null);
  /** The frame has loaded, and its player has answered since. */
  const loaded = useRef(false);
  const answered = useRef(false);

  const stopAsking = useCallback(() => {
    const current = timers.current;
    if (current.every !== null) clearInterval(current.every);
    if (current.giveUp !== null) clearTimeout(current.giveUp);
    current.every = null;
    current.giveUp = null;
  }, []);

  const ask = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(LISTENING, YT_EMBED_ORIGIN);
  }, [frameRef]);

  const startAsking = useCallback(() => {
    stopAsking();
    ask();
    timers.current.every = setInterval(ask, LISTEN_EVERY_MS);
    timers.current.giveUp = setTimeout(stopAsking, LISTEN_GIVE_UP_MS);
  }, [ask, stopAsking]);

  const onFrameLoad = useCallback(() => {
    loaded.current = true;
    answered.current = false;
    startAsking();
  }, [startAsking]);

  // What a delivery does, with the latest videoId and onSeconds — kept out of
  // the effect's deps, so the effect re-runs only on mount and on an
  // <Activity> show, never on a parent's re-render (which would re-arm the
  // give-up for a player that never answers).
  const onDelivery = useEffectEvent((message: YoutubeMessage) => {
    if (message.videoId !== null && message.videoId !== playing.current) {
      playing.current = message.videoId;
      played.current = false;
    }
    if (playing.current !== null && playing.current !== videoId) {
      onSeconds(null); // another video: its time is not this card's
      return;
    }
    if (message.playerState === PLAYING) played.current = true;
    const time = message.currentTime;
    if (time === null) return;
    if (time >= 1) played.current = true;
    if (played.current) onSeconds(Math.floor(time));
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (event.origin !== YT_EMBED_ORIGIN || frame === null) return;
      if (event.source === null || event.source !== frame.contentWindow) return;
      const message = parseYoutubeMessage(event.data);
      if (message === null) return;
      if (message.event === 'readyToListen') {
        ask();
        return;
      }
      answered.current = true;
      stopAsking(); // the player answered
      onDelivery(message);
    };
    window.addEventListener('message', onMessage);
    // Shown again (the graph's <Activity>) before the player answered: ask again.
    if (loaded.current && !answered.current) startAsking();
    return () => {
      window.removeEventListener('message', onMessage);
      stopAsking();
    };
  }, [frameRef, ask, startAsking, stopAsking]);

  return onFrameLoad;
}

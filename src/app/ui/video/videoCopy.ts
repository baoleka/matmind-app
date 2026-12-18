/**
 * The video section's English copy (SPEC §7 Video): one table, linted with
 * the other copy tables (tests/copy-lint.test.ts), plus the names a card and
 * the Capture banner give each source.
 */
import type { ParsedVideo, VideoUrlProblem } from '../../../shared/video';

export const VIDEO_COPY = {
  emptyTitle: 'No videos yet',
  emptyBody:
    'Paste a YouTube, Google Drive or video file link to play it here. Other links open in a new tab.',
  linkPlaceholder: 'Paste a video link',
  needsConnection: 'Video needs a connection',
  added: 'Video added',
  addFailed: 'The video could not be added. Try again.',
  updated: 'Video updated',
  updateFailed: 'The change could not be saved. Try again.',
  startHint: '1:30, 90 or 1m30s',
  timeFormat: 'Use a time like 1:30, 90 or 1m30s.',
  fromStart: 'Plays from the beginning',
  driveHint: 'Not playing? In Drive, share it as “Anyone with the link”.',
  fullScreen: 'Full screen',
  exitFullScreen: 'Exit full screen',
  turnToLandscape: 'Turn to landscape',
  turnToPortrait: 'Turn to portrait',
  fileError: 'This file can’t play here.',
  fileStalled: 'The video stopped loading. Check the connection.',
  soundOnly: 'Only the sound plays here.',
  openIt: 'Open it',
  cantOpen: 'This link can’t open here.',
  opensInInstagram: 'Opens in Instagram',
  opensInNewTab: 'Opens in a new tab',
} as const;

/** The add form's message for each refused link. */
export const PROBLEM_COPY: Record<VideoUrlProblem, string> = {
  empty: 'Paste a video link first.',
  'not-a-link': 'That isn’t a link. Paste one that starts with https://',
  'too-long': 'That link is too long to save.',
  'youtube-id': 'That YouTube link looks cut off. Copy it again from YouTube.',
  'instagram-code': 'That Instagram link looks cut off. Copy it again from Instagram.',
  'drive-id': 'That Drive link looks cut off. Copy it again from Drive.',
};

/** Where a link comes from, in a word or two: "YouTube", "Video file", "tiktok.com". */
export function sourceName(video: ParsedVideo): string {
  switch (video.provider) {
    case 'youtube':
      return 'YouTube';
    case 'instagram':
      return 'Instagram';
    case 'drive':
      return 'Google Drive';
    case 'file':
      return 'Video file';
    case 'link':
      return video.host;
  }
}

/** Capture's banner title for a detected video (a plain link never gets one). */
export function captureBannerTitle(video: ParsedVideo): string {
  return video.provider === 'file' ? 'Video file detected' : `${sourceName(video)} video detected`;
}

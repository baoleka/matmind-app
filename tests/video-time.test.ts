/**
 * A video start typed by hand (shared/videoTime.ts): what the "Start at" box
 * reads, and the one form every start is shown in.
 */
import { describe, expect, it } from 'vitest';
import { parseStartParam, START_MAX_SECONDS } from '../src/shared/video';
import { formatTime, parseTimeText } from '../src/shared/videoTime';

describe('parseTimeText', () => {
  it.each([
    ['90', 90], // a bare number is seconds, as in a YouTube t= link
    ['0', 0],
    ['0:00', 0],
    ['1:30', 90],
    ['12:30', 750],
    ['1:5', 65],
    ['90:00', 5400],
    ['01:02:03', 3723],
    ['23:59:59', START_MAX_SECONDS],
    ['12.30', 750], // Android number pads have no ":"
    ['12,30', 750],
    ['12 30', 750],
    ['1.02.03', 3723],
    ['90s', 90],
    ['1m', 60],
    ['1m30', 90],
    ['1m30s', 90],
    ['1m 30s', 90],
    ['1h', 3600],
    ['1h2m3s', 3723],
    // A bare number after "h" is minutes — "1h30" is an hour and a half (FR) —
    // and after "m" seconds; an explicit unit always wins.
    ['1h30', 5400],
    ['1h 30', 5400],
    ['1h30m', 5400],
    ['2h5', 7500],
    ['1h30s', 3630],
    ['1h2m3', 3723],
    [' 12:30 ', 750],
    ['1M30S', 90],
  ])('reads %j as %i s', (text, seconds) => {
    expect(parseTimeText(text)).toBe(seconds);
  });

  it.each([
    '',
    '   ',
    '1.5', // a minute and a half, or 1:05? refused, not guessed
    '1,5',
    '12.3',
    '1:75',
    '1:02:75',
    '1.30:00', // mixed separators
    '24:00:00',
    '86400',
    '-30',
    'h',
    's',
    'abc',
    '1x',
    '12:30pm',
  ])('refuses %j', (text) => {
    expect(parseTimeText(text)).toBeNull();
  });
});

describe('formatTime', () => {
  it.each([
    [0, '0:00'],
    [5, '0:05'],
    [90, '1:30'],
    [750, '12:30'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3725, '1:02:05'],
    [START_MAX_SECONDS, '23:59:59'],
    [90.9, '1:30'],
    [-4, '0:00'],
  ])('formatTime(%s) is %s', (seconds, text) => {
    expect(formatTime(seconds)).toBe(text);
  });

  it('round-trips every second of a day through the box and through a link', () => {
    for (let seconds = 0; seconds <= START_MAX_SECONDS; seconds += 1) {
      const text = formatTime(seconds);
      if (parseTimeText(text) !== seconds) throw new Error(`${text} did not read as ${seconds}`);
      const fromLink = parseStartParam(String(seconds));
      if (fromLink !== (seconds === 0 ? null : seconds)) {
        throw new Error(`t=${seconds} read as ${String(fromLink)}`);
      }
    }
  });
});

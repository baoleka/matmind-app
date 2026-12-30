/**
 * The running timer, seen from another view of Off the mat (SPEC §7): its
 * programme, segment and clock, a play / pause, and a tap to open the Timer
 * view. Shown while a session is under way (running or paused), never before
 * it starts or after it ends.
 */
import { haptic } from '../../pwa/haptics';
import { Icon, Pause, Play } from '../../ui/icons';
import type { OffmatProfile } from '../../../shared/offmatWeek';
import { OFFMAT_TIMER_COPY as COPY } from './offmatCopy';
import { clockText } from './timerEngine';
import { timer, useTimer } from './timerStore';
import { PRESET_NAME, segmentWords } from './TimerView';

export function TimerMiniBar({ profile, onOpen }: { profile: OffmatProfile; onOpen: () => void }) {
  const snap = useTimer();
  if (snap.status !== 'running' && snap.status !== 'paused') return null;
  const seg = snap.view.segment;
  const label = seg === null ? '' : segmentWords(seg, profile).label;
  const running = snap.status === 'running';
  return (
    <div className="om-mini" data-seg={seg?.kind ?? 'done'}>
      <button
        type="button"
        className="om-mini__open"
        onClick={() => {
          haptic('tick');
          onOpen();
        }}
      >
        <span className="k-visually-hidden">{COPY.openTimer}: </span>
        <span className="om-mini__text">
          {COPY.miniLabel(PRESET_NAME[snap.preset], label)}
          <span className="k-num">{clockText(snap.view.clockSeconds)}</span>
        </span>
      </button>
      <button
        type="button"
        className="k-iconbtn"
        aria-label={running ? COPY.pause : COPY.resume}
        onClick={() => {
          haptic('tick');
          timer.toggle(Date.now());
        }}
      >
        <Icon icon={running ? Pause : Play} size={20} />
      </button>
    </div>
  );
}

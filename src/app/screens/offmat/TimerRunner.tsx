/**
 * The off-mat timer's runner (SPEC §7 "Off the mat", Timer), mounted by the
 * Off the mat screen whatever view shows, so a running session keeps going
 * across views:
 * - a 250 ms tick while it runs (the engine counts wall time, so a slow or
 *   throttled tick never slows the clock);
 * - the screen kept on while it runs (`useWakeLock`);
 * - back on the page: catch up, wake the audio, re-aim the cues;
 * - leaving the screen PAUSES it (nothing outside Off the mat shows the clock
 *   or could stop it), with a toast to come back. The pause waits a task, so
 *   React's StrictMode unmount-remount in development is not a leave.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useWakeLock } from '../../pwa/wakeLock';
import { toast } from '../../ui/kit/Toast';
import { OFFMAT_TIMER_COPY as COPY } from './offmatCopy';
import { TIMER_VIEW_PATH, timer, useTimer } from './timerStore';

/** How many runners are mounted (StrictMode mounts one twice). */
let mountedRunners = 0;

export const TIMER_TICK_MS = 250;

export function TimerRunner() {
  const { status } = useTimer();
  const navigate = useNavigate();
  const running = status === 'running';
  useWakeLock(running);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => timer.tick(Date.now()), TIMER_TICK_MS);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') timer.visible(Date.now());
      else timer.keep(Date.now());
    };
    // A reload, or a phone that closes the app: the run is found where it was.
    const onHide = (): void => timer.keep(Date.now());
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);

  useEffect(() => {
    mountedRunners += 1;
    return () => {
      mountedRunners -= 1;
      setTimeout(() => {
        if (mountedRunners > 0 || !timer.isRunning()) return;
        timer.pause(Date.now());
        toast(COPY.paused, {
          actionLabel: COPY.backToTimer,
          onAction: () => {
            void navigate(TIMER_VIEW_PATH);
          },
        });
      }, 0);
    };
  }, [navigate]);

  return null;
}

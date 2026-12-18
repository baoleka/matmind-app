/**
 * Whether the browser says it is online — one hook for every screen that
 * greys out an AI action or words a save differently offline. `navigator.onLine`
 * false is reliable (no network at all); true only means "maybe", so a request
 * can still fail and its own error line says so.
 */
import { useSyncExternalStore } from 'react';

function subscribe(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function readOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, readOnline, () => true);
}

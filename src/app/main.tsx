/**
 * App entry. The PWA update flow (useRegisterSW, §11) is wired inside
 * App.tsx (PwaUpdater) so it can drive the toast host.
 *
 * Before the first render: the stored preferences are applied — theme,
 * reduced motion and text size onto <html> (index.html already set the theme
 * and the text size before first paint), haptics kept in step with other
 * tabs — and the browser's own scroll restoration is turned off, because the
 * shell restores per history entry itself (ui/layout/useScrollRestore.ts,
 * phase4 spec SR-5).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initTheme } from './ui/theme';
import { initReducedMotion } from './screens/settings/motionStore';
import { initTextSize } from './screens/settings/textSizeStore';
import { initHaptics } from './screens/settings/hapticsStore';
// window.__matmindDb for the perf harness — dev, vitest and VITE_SMOKE builds only.
import './db/devHook';
import './ui/fonts.css';
import './ui/tokens.css';

// data-theme is already set by the inline script in index.html; this keeps it
// (and the theme-color meta) in sync with Settings and OS scheme changes.
initTheme();
// Mirrors the in-app "Reduce motion" preference onto <html data-reduced-motion>.
initReducedMotion();
// Mirrors Settings → Text size onto <html data-text-size> (and other tabs' changes).
initTextSize();
// Follows Settings → Haptics across tabs; haptic() reads it on every call.
initHaptics();

// The shell restores scroll per history entry; the browser must not race it.
// Guarded so this module stays importable where `history` is absent or locked.
try {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
} catch {
  // No History API scroll restoration — nothing to turn off.
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('missing #root');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

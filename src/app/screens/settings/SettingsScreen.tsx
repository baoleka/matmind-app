/**
 * Settings (SPEC §7), what you change most first: your belt and your weekly
 * target, how the app looks, the AI; then the sync and your backup, the
 * figures, your account, and last what cannot be taken back. One column on a phone; from 840 px two
 * of them, the second starting at the stats.
 *
 * Every visual of its own lives in settings.css (`st-*`, v2 tokens only; the
 * two-step confirms' fuse is the kit's, tokens.css): no inline style and no
 * colour computed here.
 */
import { useEffect, useState } from 'react';
import { WEEKLY_TARGET_MAX, WEEKLY_TARGET_MIN } from '../../../shared/constants';
import { apiExportBlob, isSignInRejection } from '../../api/client';
import { BUILD, buildDateLabel } from '../../buildInfo';
import { haptic } from '../../pwa/haptics';
import { useSmartBack } from '../../ui/hooks/useSmartBack';
import { Icon, Minus, Plus } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { ListRow } from '../../ui/kit/ListRow';
import { Screen } from '../../ui/kit/Screen';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { Stack } from '../../ui/kit/Stack';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { toast } from '../../ui/kit/Toast';
import { setTheme, THEME_OPTIONS, useTheme } from '../../ui/theme';
import { AccountSection } from './AccountSection';
import { BeltRow } from './BeltRow';
import { hapticsSupported, setHapticsEnabled, useHapticsEnabled } from './hapticsStore';
import { setReducedMotion, useReducedMotionPreference } from './motionStore';
import { hapticsHint, SETTINGS_COPY } from './settingsCopy';
import { formatBytes } from './settingsLogic';
import { setAiEnabled, useAiEnabled, weeklyTarget } from './settingsStore';
import { StatsSection } from './StatsSection';
import { DangerSection, SyncSection } from './SyncSection';
import { setTextSize, TEXT_SIZE_OPTIONS, useTextSize } from './textSizeStore';
import './settings.css';

export default function SettingsScreen() {
  const back = useSmartBack('/');
  return (
    <Screen
      title={SETTINGS_COPY.title}
      back={{ onBack: back }}
      variant="wide"
      bodyClassName="st-body"
    >
      <div className="st-col">
        <TrainingSection />
        <AppearanceSection />
        <AiSection />
        <SyncSection />
        <BackupSection />
      </div>
      <div className="st-col">
        <StatsSection />
        <AccountSection />
        <DangerSection />
        <AboutSection />
      </div>
    </Screen>
  );
}

/**
 * Your belt (BeltRow.tsx), then the weekly target.
 *
 * Weekly target (Phase 3 spec §3.3): active days per week for the weeks-on-
 * track line, 1–7 (default 5 = the 4 training days + 1). Persisted by
 * settingsStore.weeklyTarget; Today and the Review summary read it through
 * `weeklyTarget.use()`, so a tap here re-evaluates their week line live —
 * nothing is stored per week, history is simply re-read against the new
 * target. The buttons are disabled at the bounds.
 */
function TrainingSection() {
  const target = weeklyTarget.use();
  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.training}</SectionLabel>
      <Card padding="none">
        <BeltRow />
        <ListRow
          primary={SETTINGS_COPY.weeklyTarget}
          secondary={SETTINGS_COPY.weeklyTargetHint}
          trailing={
            <Stack direction="row" gap={1} align="center">
              <button
                type="button"
                className="k-iconbtn"
                aria-label="Fewer days"
                disabled={target <= WEEKLY_TARGET_MIN}
                onClick={() => weeklyTarget.set(Math.max(WEEKLY_TARGET_MIN, target - 1))}
              >
                <Icon icon={Minus} />
              </button>
              <strong className="k-num" aria-live="polite">
                {target}
              </strong>
              <button
                type="button"
                className="k-iconbtn"
                aria-label="More days"
                disabled={target >= WEEKLY_TARGET_MAX}
                onClick={() => weeklyTarget.set(Math.min(WEEKLY_TARGET_MAX, target + 1))}
              >
                <Icon icon={Plus} />
              </button>
            </Stack>
          }
        />
      </Card>
    </section>
  );
}

/**
 * Appearance (S-1..S-4), in order: theme, text size, reduce motion, haptics.
 * Each control writes its store and the store owns the effect (`<html
 * data-text-size>`, the gate inside `haptic()`), so nothing else here reads
 * them. SegmentedControl fires its own tick — no second haptic (S-2).
 *
 * Haptics: where the browser cannot vibrate (Firefox ≥ 129, iOS) the switch
 * is disabled and reads off — nothing would vibrate either way. Switching
 * it ON gives one confirming tick: the Toggle's own tick fires before the
 * store flips, so the gate swallowed it. Switching OFF, the Toggle's tick is
 * the last vibration. Either way a flip is felt exactly once.
 */
function AppearanceSection() {
  const theme = useTheme();
  const textSize = useTextSize();
  const reducedMotion = useReducedMotionPreference();
  const hapticsOn = useHapticsEnabled();
  const canVibrate = hapticsSupported();
  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.appearance}</SectionLabel>
      <Card padding="none">
        <div className="st-pref">
          <div className="st-pref__label">Theme</div>
          <SegmentedControl
            options={THEME_OPTIONS}
            value={theme}
            onChange={setTheme}
            ariaLabel="Theme"
          />
        </div>
        <div className="st-pref">
          <div className="st-pref__label">Text size</div>
          <SegmentedControl
            options={TEXT_SIZE_OPTIONS}
            value={textSize}
            onChange={setTextSize}
            ariaLabel="Text size"
          />
        </div>
        <SwitchRow
          label="Reduce motion"
          hint={SETTINGS_COPY.reduceMotionHint}
          on={reducedMotion === 'reduce'}
          onChange={(on) => setReducedMotion(on ? 'reduce' : 'system')}
        />
        <SwitchRow
          label="Haptics"
          hint={hapticsHint(canVibrate)}
          on={canVibrate && hapticsOn}
          onChange={(on) => {
            setHapticsEnabled(on);
            if (on) haptic('tick');
          }}
          disabled={!canVibrate}
        />
      </Card>
    </section>
  );
}

function AiSection() {
  const enabled = useAiEnabled();
  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.ai}</SectionLabel>
      <Card padding="none">
        <SwitchRow
          label="AI assistance"
          hint={SETTINGS_COPY.aiHint}
          on={enabled}
          onChange={setAiEnabled}
        />
      </Card>
    </section>
  );
}

async function downloadExport(): Promise<void> {
  // Goes through the api client wrapper so a 401 (a revoked session)
  // dispatches AUTH_REQUIRED_EVENT: the shell shows the unlock screen and says
  // why. It still throws, so the caller skips its own "check your connection"
  // toast for it (isSignInRejection).
  const blob = await apiExportBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const day = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `matmind-export-${day}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** What the app keeps on this device, of what it may; null where the browser won't say. */
function useStorageEstimate(): { usage: number; quota: number } | null {
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    // Safari 15.2–16 has a StorageManager without estimate(): calling it threw
    // here and every visit showed the crash card (max review run 5,
    // SettingsScreen.tsx:478). No estimate → no line.
    if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
      return;
    }
    void navigator.storage
      .estimate()
      .then((est) => {
        setStorage({ usage: est.usage ?? 0, quota: est.quota ?? 0 });
      })
      .catch(() => undefined); // estimate can reject (private mode) — just hide the line
  }, []);
  return storage;
}

function BackupSection() {
  const [exporting, setExporting] = useState(false);
  const storage = useStorageEstimate();

  const download = async (): Promise<void> => {
    setExporting(true);
    try {
      await downloadExport();
      toast(SETTINGS_COPY.downloaded, { kind: 'success' });
    } catch (err) {
      if (!isSignInRejection(err)) toast(SETTINGS_COPY.notDownloaded, { kind: 'error' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.backup}</SectionLabel>
      <Card className="st-card">
        <Button variant="secondary" full loading={exporting} onClick={() => void download()}>
          {SETTINGS_COPY.download}
        </Button>
        <p className="st-note">{SETTINGS_COPY.downloadHint}</p>
        {storage !== null && storage.quota > 0 && (
          <p className="st-note">
            {SETTINGS_COPY.storage(formatBytes(storage.usage), formatBytes(storage.quota))}
          </p>
        )}
      </Card>
    </section>
  );
}

/** Which build this device runs (compare devices after a deploy). */
function AboutSection() {
  const date = buildDateLabel(BUILD.committedAt);
  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.about}</SectionLabel>
      <Card padding="none">
        <ListRow
          primary="Build"
          // The commit's date, on this device's clock.
          secondary={date === null ? undefined : `Committed ${date}`}
          trailing={<span className="st-build">{BUILD.sha}</span>}
        />
      </Card>
    </section>
  );
}

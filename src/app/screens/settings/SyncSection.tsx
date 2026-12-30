/**
 * Settings → Sync, and the one thing in the Danger zone (SPEC §4, §7): where
 * the sync stands in words, what the server refused, and a fresh copy from
 * the server. "Force full resync" and "Clear local data & re-bootstrap" were
 * two names of that last one (the redesign of 2026-12 made them one).
 */
import { useState } from 'react';
import { countNoun } from '../../../shared/plural';
import type { SyncStatus } from '../../../shared/types';
import { isSignInRejection } from '../../api/client';
import { bootstrap, discardFailedChanges, triggerSync, useSyncStatus } from '../../sync/engine';
import {
  CircleCheck,
  CloudOff,
  Icon,
  RotateCw,
  TriangleAlert,
  type LucideIcon,
} from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { ConfirmButton } from '../../ui/kit/ConfirmButton';
import { ListRow } from '../../ui/kit/ListRow';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { toast } from '../../ui/kit/Toast';
import { resyncBlockReasons, SETTINGS_COPY, syncWords } from './settingsCopy';
import './settings.css';

/** The sign of each state. Idle with changes left to send is not done: no green check. */
type SyncMark = 'done' | 'busy' | 'offline' | 'error';

const MARK_ICONS: Readonly<Record<SyncMark, LucideIcon>> = {
  done: CircleCheck,
  busy: RotateCw,
  offline: CloudOff,
  error: TriangleAlert,
};

function syncMark({ state, pending }: SyncStatus): SyncMark {
  if (state === 'offline' || state === 'error') return state;
  return state === 'idle' && pending === 0 ? 'done' : 'busy';
}

export function SyncSection() {
  const status = useSyncStatus();
  const { title, hint } = syncWords(status);
  const mark = syncMark(status);
  const failed = status.deadLettered;
  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.sync}</SectionLabel>
      <Card padding="none">
        {/* Said when it changes: a tap on "Sync now" answers here. */}
        <div role="status">
          <ListRow
            leading={
              <Icon icon={MARK_ICONS[mark]} size={20} className={`st-sync st-sync--${mark}`} />
            }
            primary={title}
            secondary={hint ?? undefined}
          />
        </div>
        {failed > 0 && (
          <ListRow
            leading={<Icon icon={TriangleAlert} size={20} className="st-sync st-sync--error" />}
            primary={countNoun(failed, 'failed change')}
            secondary={SETTINGS_COPY.failedHint}
          />
        )}
        <div className="st-foot">
          <Button variant="secondary" full onClick={() => triggerSync()}>
            {SETTINGS_COPY.syncNow}
          </Button>
          {failed > 0 && (
            // The server rejected them, so it never had them: dropping them
            // unblocks the reload, which then restores the server copy
            // (owner decision 2026-10-09).
            <ConfirmButton
              label={SETTINGS_COPY.discardFailed}
              armedLabel={SETTINGS_COPY.discardArmed}
              variant="danger"
              onConfirm={() => void discardFailedChanges()}
            />
          )}
        </div>
      </Card>
    </section>
  );
}

/** What to do before a reload is possible, a line each; nothing when it is. */
export function BlockedReasons({ reasons }: { reasons: readonly string[] }) {
  return reasons.map((reason) => (
    <p key={reason} className="st-note st-note--warning">
      <Icon icon={TriangleAlert} size={16} className="st-note__icon" />
      <span>{reason}</span>
    </p>
  ));
}

export function DangerSection() {
  const status = useSyncStatus();
  const [reloading, setReloading] = useState(false);
  const reasons = resyncBlockReasons(status);

  const reload = async (): Promise<void> => {
    setReloading(true);
    try {
      await bootstrap();
      toast(SETTINGS_COPY.reloaded, { kind: 'success' });
    } catch (err) {
      if (!isSignInRejection(err)) toast(SETTINGS_COPY.notReloaded, { kind: 'error' });
    } finally {
      setReloading(false);
    }
  };

  return (
    <section>
      <SectionLabel as="h2" tone="danger">
        {SETTINGS_COPY.danger}
      </SectionLabel>
      <Card className="st-card">
        <p className="st-note">{SETTINGS_COPY.reloadHint}</p>
        <ConfirmButton
          label={SETTINGS_COPY.reload}
          armedLabel={SETTINGS_COPY.reloadArmed}
          variant="danger"
          disabled={reasons.length > 0}
          loading={reloading}
          onConfirm={() => void reload()}
        />
        <BlockedReasons reasons={reasons} />
      </Card>
    </section>
  );
}

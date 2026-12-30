/**
 * Off the mat's settings (SPEC §7 "Off the mat"): the club schedule — four
 * sessions, each a day, a start and an end —, the big sparring session (no
 * 4×4 on its eve), the max heart rate (the 4×4's zone on the Week view and
 * the timer) and the timer's sound. The schedule, the sparring session and
 * the max HR are profile inputs (`offmat_entries`, synced, one row each);
 * the sound is this device's (`matmind.offmat-sound`). A modal sheet; the
 * platform Back closes it. Club sessions here are the planner's own: Today's
 * "Training day" keeps its days (SPEC §3 known limits).
 */
import { PROFILE_SCOPE, type ClubId } from '../../../shared/offmatEntry';
import type { ClubSlot, OffmatProfile } from '../../../shared/offmatWeek';
import { setOffmatEntries } from '../../db/offmat';
import { Field } from '../../ui/kit/Field';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { Sheet } from '../../ui/kit/Sheet';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { NumberField } from './OffmatFields';
import { OFFMAT_SETTINGS_COPY as COPY } from './offmatCopy';
import { weekdayShort } from './offmatFormat';
import { timer, timerSound } from './timerStore';
import { useOptimisticValue } from './useOptimisticValue';

export interface SettingsSheetProps {
  open: boolean;
  profile: OffmatProfile;
  onClose: () => void;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
/** What a time input hands over once complete ('' while cleared or half-typed). */
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function writeProfile(key: string, value: number | string): Promise<number> {
  return setOffmatEntries([{ scope: PROFILE_SCOPE, key, value }]);
}

/** A native time picker; only a complete time is handed over (a cleared one keeps the last). */
function TimeField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (time: string) => void;
}) {
  return (
    <Field label={label} htmlFor={id} className="om-field">
      <input
        id={id}
        type="time"
        className="k-input om-time k-num"
        value={value}
        required
        onChange={(e) => {
          if (CLOCK.test(e.target.value)) onChange(e.target.value);
        }}
      />
    </Field>
  );
}

function SlotEditor({ slot, n }: { slot: ClubSlot; n: number }) {
  const day = useOptimisticValue(slot.day);
  const start = useOptimisticValue(slot.start);
  const end = useOptimisticValue(slot.end);
  const key = (field: 'day' | 'start' | 'end') => `club.${slot.id}.${field}`;
  return (
    <fieldset className="k-box om-slot">
      <legend className="om-slot__legend">{COPY.slot(n)}</legend>
      <SegmentedControl
        ariaLabel={COPY.slotDay(n)}
        options={DAYS.map((d) => ({ value: String(d), label: weekdayShort(d) }))}
        value={String(day.value)}
        onChange={(v) => {
          const next = Number(v);
          day.run(next, () => writeProfile(key('day'), next));
        }}
      />
      <div className="om-pair">
        <TimeField
          id={`om-slot-${slot.id}-start`}
          label={COPY.start}
          value={start.value}
          onChange={(t) => start.run(t, () => writeProfile(key('start'), t))}
        />
        <TimeField
          id={`om-slot-${slot.id}-end`}
          label={COPY.end}
          value={end.value}
          onChange={(t) => end.run(t, () => writeProfile(key('end'), t))}
        />
      </div>
    </fieldset>
  );
}

function SparPicker({ profile }: { profile: OffmatProfile }) {
  const spar = useOptimisticValue<ClubId>(profile.spar);
  return (
    <SegmentedControl
      ariaLabel={COPY.spar}
      options={profile.club.map((slot) => ({
        value: slot.id,
        label: COPY.sparOption(weekdayShort(slot.day), slot.start),
      }))}
      value={spar.value}
      onChange={(id) => spar.run(id, () => writeProfile('spar', id))}
    />
  );
}

function SoundSwitch() {
  const on = timerSound.use();
  return (
    <div className="k-card om-switch">
      <SwitchRow
        label={COPY.sound}
        hint={COPY.soundHint}
        on={on}
        onChange={(next) => timer.soundChanged(next, Date.now())}
      />
    </div>
  );
}

/** The sheet's content (markup and interaction tests mount it directly). */
export function SettingsBody({ profile }: { profile: OffmatProfile }) {
  return (
    <div className="om-settings">
      <section className="om-settings__group" aria-labelledby="om-set-club">
        <h3 className="om-settings__title" id="om-set-club">
          {COPY.club}
        </h3>
        <p className="om-card__hint">{COPY.clubHint}</p>
        {profile.club.map((slot, i) => (
          <SlotEditor key={slot.id} slot={slot} n={i + 1} />
        ))}
      </section>
      <section className="om-settings__group" aria-labelledby="om-set-spar">
        <h3 className="om-settings__title" id="om-set-spar">
          {COPY.spar}
        </h3>
        <p className="om-card__hint">{COPY.sparHint}</p>
        <SparPicker profile={profile} />
      </section>
      <section className="om-settings__group" aria-labelledby="om-set-hr">
        <h3 className="om-settings__title" id="om-set-hr">
          {COPY.heartRate}
        </h3>
        <NumberField
          id="om-set-fcmax"
          label={COPY.maxHr}
          scope={PROFILE_SCOPE}
          inputKey="fcmax"
          value={profile.fcmax}
          unit={COPY.bpm}
          min={100}
          max={250}
          hint={COPY.maxHrHint}
        />
      </section>
      <section className="om-settings__group" aria-labelledby="om-set-timer">
        <h3 className="om-settings__title" id="om-set-timer">
          {COPY.timer}
        </h3>
        <SoundSwitch />
      </section>
    </div>
  );
}

export function SettingsSheet({ open, profile, onClose }: SettingsSheetProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={COPY.title}
      historyKey="offmat-settings"
      initialSnap="full"
    >
      {open && <SettingsBody profile={profile} />}
    </Sheet>
  );
}

/**
 * Rules (SPEC §7 "Rules") — the athlete's division: belt, year of birth and
 * "I enter masters" (offered once old enough), written to Off the mat's
 * synced `profile` scope in ONE transaction (`setOffmatEntries`). Shown in
 * the division sheet.
 */
import { useId, useState } from 'react';
import { BORN_MAX, BORN_MIN, DEFAULT_BELT, PROFILE_SCOPE } from '../../../shared/offmatEntry';
import { mastersEligible } from '../../../shared/rules/division';
import { BELTS, type Belt, type RulesProfile } from '../../../shared/rules/types';
import { setOffmatEntries } from '../../db/offmat';
import { BELT_OPTIONS } from '../../ui/belts';
import { Button } from '../../ui/kit/Button';
import { Field } from '../../ui/kit/Field';
import { SelectField } from '../../ui/kit/SelectField';
import { toast } from '../../ui/kit/Toast';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { RULES_COPY as COPY } from './rulesCopy';

export interface DivisionFormProps {
  profile: RulesProfile | null;
  /** With no division yet: the belt picked on the page ("Can I…?"), the form's start (else white). */
  picked?: Belt | null;
  /** The year divisions are counted in (this year, or the next competition's). */
  year: number;
  onSaved?: () => void;
}

/** A typed year of birth, or null when empty or out of range. */
export function parseBorn(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{4}$/.test(trimmed)) return null;
  const year = Number(trimmed);
  return year >= BORN_MIN && year <= BORN_MAX ? year : null;
}

export function DivisionForm({ profile, picked = null, year, onSaved }: DivisionFormProps) {
  const id = useId();
  // The belt tapped here, else the one stored — picked in Settings or on the
  // other device, it shows here at once —, else the page's, else the default.
  // Saved only when it is not the one stored: this sheet, opened before that
  // pick came in, would otherwise write its default over it.
  const stored = profile?.belt ?? null;
  const [tapped, setTapped] = useState<Belt | null>(null);
  const belt = tapped ?? stored ?? picked ?? DEFAULT_BELT;
  const [bornText, setBornText] = useState(
    profile?.born === null || profile === null ? '' : String(profile.born),
  );
  const [masters, setMasters] = useState(profile?.masters ?? false);
  // What was stored when the form opened: saving writes only what changed
  // since (a default the profile does not hold yet counts as changed). The
  // other device's change to another input used to be written back over
  // (max review run 2, CompeteView.tsx:137 — this form had the same snapshot).
  const [opened] = useState(() => ({
    born: profile?.born ?? null,
    masters: profile?.masters ?? null,
  }));
  const [saving, setSaving] = useState(false);
  const born = parseBorn(bornText);
  const bornError = bornText.trim() !== '' && born === null;
  const eligible = mastersEligible({ belt, born, masters: false }, year);

  const save = (): void => {
    if (bornError) return;
    setSaving(true);
    // Masters is written only when the form offers it: not yet eligible in the
    // year counted (no competition near), a choice made for a later year stays.
    setOffmatEntries([
      ...(belt !== stored ? [{ scope: PROFILE_SCOPE, key: 'belt', value: belt }] : []),
      ...(born !== opened.born ? [{ scope: PROFILE_SCOPE, key: 'born', value: born }] : []),
      ...(eligible && masters !== opened.masters
        ? [{ scope: PROFILE_SCOPE, key: 'masters', value: masters ? true : null }]
        : []),
    ])
      .then(() => {
        toast(COPY.divisionSaved, { kind: 'success' });
        onSaved?.();
      })
      .catch(() => toast(COPY.divisionFailed, { kind: 'error' }))
      .finally(() => setSaving(false));
  };

  return (
    <form
      className="ru-division-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <SelectField
        id={`${id}-belt`}
        label={COPY.belt}
        value={belt}
        onChange={(value) => {
          if ((BELTS as readonly string[]).includes(value)) setTapped(value as Belt);
        }}
        options={BELT_OPTIONS}
      />
      <Field
        label={COPY.born}
        htmlFor={`${id}-born`}
        hint={COPY.bornHint}
        error={bornError ? `${BORN_MIN}–${BORN_MAX}` : undefined}
      >
        <input
          id={`${id}-born`}
          className="k-input k-num ru-born"
          inputMode="numeric"
          autoComplete="bday-year"
          maxLength={4}
          value={bornText}
          aria-invalid={bornError}
          onChange={(e) => setBornText(e.target.value)}
        />
      </Field>
      {eligible && (
        <div className="ru-switch">
          <SwitchRow
            label={COPY.masters}
            hint={COPY.mastersHint}
            on={masters}
            onChange={setMasters}
          />
        </div>
      )}
      <Button type="submit" full loading={saving} ariaDisabled={bornError}>
        {COPY.saveDivision}
      </Button>
    </form>
  );
}

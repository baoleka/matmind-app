/**
 * Your belt (SPEC §7 "Settings"): the one synced input Today, Off the mat and
 * the Rules read (`profile.belt`, SPEC §3). The Rules' division sheet writes
 * the same one, so both always agree. A pick shows at once; one that could not
 * be stored says so in a toast, and the stored belt is back.
 *
 * "Not set" is on the list only while no belt is stored: the belt drawn is
 * then the default one, as on Today. While the stored one loads, the control
 * holds its room out of sight: nothing under the row moves, and no belt shows
 * that could be the wrong one.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { DEFAULT_BELT, PROFILE_SCOPE, type ProfileBelt } from '../../../shared/offmatEntry';
import { loadProfileBelt, setOffmatEntries } from '../../db/offmat';
import { BELT_OPTIONS } from '../../ui/belts';
import { InlineSelect } from '../../ui/kit/InlineSelect';
import { ListRow } from '../../ui/kit/ListRow';
import { useOptimisticValue } from '../offmat/useOptimisticValue';
import { SETTINGS_COPY } from './settingsCopy';
import './settings.css';

const NOT_SET = { value: 'unset', label: SETTINGS_COPY.beltNotSet } as const;

export function BeltRow() {
  // undefined while it loads.
  const { value: belt, run } = useOptimisticValue(useLiveQuery(loadProfileBelt));
  const loading = belt === undefined;

  const pick = (next: ProfileBelt | typeof NOT_SET.value): void => {
    if (next === NOT_SET.value) return;
    run(next, () => setOffmatEntries([{ scope: PROFILE_SCOPE, key: 'belt', value: next }]));
  };

  return (
    <ListRow
      primary={SETTINGS_COPY.belt}
      secondary={SETTINGS_COPY.beltHint}
      trailing={
        <div className={loading ? 'st-beltpick st-beltpick--loading' : 'st-beltpick'}>
          <span
            className="st-belt"
            data-belt={loading ? undefined : (belt ?? DEFAULT_BELT)}
            aria-hidden="true"
          />
          <InlineSelect
            label={SETTINGS_COPY.belt}
            value={belt ?? NOT_SET.value}
            onChange={pick}
            options={loading || belt === null ? [NOT_SET, ...BELT_OPTIONS] : BELT_OPTIONS}
          />
        </div>
      }
    />
  );
}

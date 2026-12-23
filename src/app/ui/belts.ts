/**
 * The belts by name (SPEC §7): one table for all that offers or names one —
 * Settings, the Rules, the drawn belt. Their colours are tokens.css's, by
 * `data-belt`.
 */
import { PROFILE_BELTS, type ProfileBelt } from '../../shared/offmatEntry';

export const BELT_NAME: Readonly<Record<ProfileBelt, string>> = {
  white: 'White',
  blue: 'Blue',
  purple: 'Purple',
  brown: 'Brown',
  black: 'Black',
};

/** Every belt, as a list offers them: white to black. */
export const BELT_OPTIONS: readonly { value: ProfileBelt; label: string }[] = PROFILE_BELTS.map(
  (belt) => ({ value: belt, label: BELT_NAME[belt] }),
);

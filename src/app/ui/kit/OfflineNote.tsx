/**
 * OfflineNote — why a button that asks the server is off (SPEC §8): the same
 * words wherever one is, then what still works. It stands under the button,
 * and it is said when the connection drops while you are there.
 */
import type { ReactNode } from 'react';
import { CloudOff, Icon } from '../icons';

/** What every such button needs. */
export const NEEDS_CONNECTION = 'Needs a connection.';

export function OfflineNote({ children, id }: { children?: ReactNode; id?: string }) {
  return (
    <p className="k-offline" role="status" id={id}>
      <Icon icon={CloudOff} size={16} className="k-offline__icon" />
      <span>
        {NEEDS_CONNECTION}
        {children !== undefined && <> {children}</>}
      </span>
    </p>
  );
}

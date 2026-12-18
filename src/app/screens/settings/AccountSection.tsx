/**
 * Settings → Account and security (SPEC §5, §7): the password, folded until
 * you want to change it, then the two ways out — other devices, this one.
 */
import { useState } from 'react';
import { AUTH_PASSWORD_MIN_LENGTH } from '../../../shared/constants';
import {
  apiAuthChangePassword,
  apiAuthLogout,
  apiAuthLogoutAll,
  AUTH_REQUIRED_EVENT,
  clearStoredToken,
  deriveKey,
  getStoredToken,
  isSignInRejection,
  type AuthRequiredDetail,
} from '../../api/client';
import { haptic } from '../../pwa/haptics';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { ConfirmButton } from '../../ui/kit/ConfirmButton';
import { Disclosure } from '../../ui/kit/Disclosure';
import { PasswordField } from '../../ui/kit/PasswordField';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { toast } from '../../ui/kit/Toast';
import { SETTINGS_COPY } from './settingsCopy';
import './settings.css';

/** What is wrong with the three fields before anything is sent, or null. */
export function passwordProblem(current: string, next: string, confirm: string): string | null {
  if (current === '' || next === '' || confirm === '') return SETTINGS_COPY.passwordMissing;
  if (next.length < AUTH_PASSWORD_MIN_LENGTH) return SETTINGS_COPY.passwordShort;
  if (next !== confirm) return SETTINGS_COPY.passwordsDiffer;
  return null;
}

function PasswordForm({ onChanged }: { onChanged: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const change = async (): Promise<void> => {
    const wrong = passwordProblem(current, next, confirm);
    setProblem(wrong);
    if (wrong !== null) return;
    setBusy(true);
    try {
      const [currentKey, newKey] = await Promise.all([deriveKey(current), deriveKey(next)]);
      if (!(await apiAuthChangePassword(currentKey, newKey))) {
        setProblem(SETTINGS_COPY.passwordWrong);
        return;
      }
      haptic('success');
      toast(SETTINGS_COPY.passwordChanged, { kind: 'success' });
      onChanged();
    } catch (err) {
      // A 401: the unlock screen is up and says why (§5 "401").
      if (!isSignInRejection(err)) setProblem(SETTINGS_COPY.passwordFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="st-form"
      onSubmit={(event) => {
        event.preventDefault();
        void change();
      }}
    >
      <PasswordField
        value={current}
        onChange={setCurrent}
        label={SETTINGS_COPY.currentPassword}
        autoComplete="current-password"
        disabled={busy}
      />
      <PasswordField
        value={next}
        onChange={setNext}
        label={SETTINGS_COPY.newPassword}
        autoComplete="new-password"
        disabled={busy}
      />
      <PasswordField
        value={confirm}
        onChange={setConfirm}
        label={SETTINGS_COPY.confirmPassword}
        autoComplete="new-password"
        disabled={busy}
      />
      {problem !== null && (
        <p className="k-field__error" role="alert">
          {problem}
        </p>
      )}
      <Button type="submit" variant="secondary" full loading={busy}>
        {SETTINGS_COPY.changePassword}
      </Button>
    </form>
  );
}

export function AccountSection() {
  const [changing, setChanging] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  const logoutAll = async (): Promise<void> => {
    setLoggingOutAll(true);
    try {
      await apiAuthLogoutAll();
      toast(SETTINGS_COPY.othersLoggedOut, { kind: 'success' });
    } catch (err) {
      if (!isSignInRejection(err)) toast(SETTINGS_COPY.notReached, { kind: 'error' });
    } finally {
      setLoggingOutAll(false);
    }
  };

  const logout = async (): Promise<void> => {
    // The store is cleared first: a request sent meanwhile goes out with no
    // token, and any 401 from now on finds nothing stored — signed out
    // quietly, never "token rejected" (§5 "401").
    const token = getStoredToken();
    clearStoredToken();
    try {
      await apiAuthLogout(token);
    } catch {
      // Server unreachable — still logged out locally; the session expires later.
    }
    // A logout refused nothing: the shell signs out without an error toast.
    // The device keeps its data, and the next sign-in resumes it (§5 "401").
    const detail: AuthRequiredDetail = { reason: 'logout' };
    window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail }));
  };

  return (
    <section>
      <SectionLabel as="h2">{SETTINGS_COPY.account}</SectionLabel>
      <Card padding="none">
        <Disclosure
          label={SETTINGS_COPY.changePassword}
          className="st-fold"
          open={changing}
          onToggle={setChanging}
        >
          <PasswordForm onChanged={() => setChanging(false)} />
        </Disclosure>
        <div className="st-foot">
          <Button variant="secondary" full loading={loggingOutAll} onClick={() => void logoutAll()}>
            {SETTINGS_COPY.logoutOthers}
          </Button>
          <ConfirmButton
            label={SETTINGS_COPY.logout}
            armedLabel={SETTINGS_COPY.logoutArmed}
            variant="secondary"
            onConfirm={() => void logout()}
          />
          <p className="st-note">{SETTINGS_COPY.logoutHint}</p>
        </div>
      </Card>
    </section>
  );
}

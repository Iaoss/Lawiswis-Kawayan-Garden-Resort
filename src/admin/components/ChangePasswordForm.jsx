import React, { useState } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { auth } from '../../firebase/firebase';
import { logStaffActivity } from '../lib/activityLog';
import { sendStaffRequest } from '../lib/staffApi';

// "Change password" in Edit profile: the signed-in staff member types their
// current password (e.g. the one an admin generated) and a new one.
export function getNewPasswordError(current, next, confirm) {
  if (!current) return 'Enter your current password.';
  if (next.length < 8) return 'The new password needs at least 8 characters.';
  if (next === current) return 'Choose a password different from the current one.';
  if (next !== confirm) return 'The two new passwords don’t match.';
  return '';
}

const AUTH_MESSAGES = {
  'auth/wrong-password': 'The current password is wrong.',
  'auth/invalid-credential': 'The current password is wrong.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/weak-password': 'Choose a stronger password.',
  'auth/requires-recent-login': 'Please sign out, sign in again, then change your password.',
};

// `forced`: shown at sign-in after an admin reset the password to the
// default; always open, and `onChanged` runs once the new one is saved.
export default function ChangePasswordForm({ forced = false, onChanged } = {}) {
  const [open, setOpen] = useState(forced);
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [status, setStatus] = useState({ busy: false, error: '', done: false });
  const set = key => event => setForm(previous => ({ ...previous, [key]: event.target.value }));

  const submit = async event => {
    event.preventDefault();
    const error = getNewPasswordError(form.current, form.next, form.confirm);
    if (error) { setStatus({ busy: false, error, done: false }); return; }
    const user = auth.currentUser;
    if (!user?.email) { setStatus({ busy: false, error: 'Your session has ended. Please sign in again.', done: false }); return; }
    setStatus({ busy: true, error: '', done: false });
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, form.current));
      await updatePassword(user, form.next);
      logStaffActivity('staff_password_changed', 'Changed their own password');
      // Clears "must change password" after a reset (harmless otherwise).
      try {
        await sendStaffRequest('staff-users', { action: 'password-changed' });
      } catch (markError) {
        console.error('Could not clear the password-change reminder:', markError);
      }
      setForm({ current: '', next: '', confirm: '' });
      setStatus({ busy: false, error: '', done: true });
      onChanged?.();
    } catch (changeError) {
      setStatus({ busy: false, error: AUTH_MESSAGES[changeError?.code] || 'Your password could not be changed. Please try again.', done: false });
    }
  };

  const box = { width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: 9, border: '1px solid #d1d5db', fontSize: 13, fontFamily: 'inherit', background: '#fff', color: '#111827' };
  return (
    <section style={{ marginTop: 10, background: '#fff', borderRadius: 14, padding: '14px 18px', color: '#111827', boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }}>
      {!forced && <button type="button" aria-expanded={open} onClick={() => { setOpen(value => !value); setStatus({ busy: false, error: '', done: false }); }}
        style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: 0, background: 'transparent', padding: 0, cursor: 'pointer', font: '600 13px inherit', color: '#111827' }}>
        <span><i className="ti ti-lock" aria-hidden="true" /> Change password</span>
        <i className={`ti ${open ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true" />
      </button>}
      {status.done && !open && <p role="status" style={{ margin: '8px 0 0', fontSize: 12, color: '#15803d' }}>Your password was changed.</p>}
      {open && (
        <form onSubmit={submit} style={{ display: 'grid', gap: 10, marginTop: forced ? 0 : 12 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 600, color: '#4b5563' }}>{forced ? 'Current password (the one the admin gave you)' : 'Current password'}
            <input type="password" autoComplete="current-password" value={form.current} onChange={set('current')} style={box} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 600, color: '#4b5563' }}>New password
            <input type="password" autoComplete="new-password" value={form.next} onChange={set('next')} style={box} placeholder="At least 8 characters" />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 600, color: '#4b5563' }}>Type the new password again
            <input type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} style={box} />
          </label>
          {status.error && <p role="alert" style={{ margin: 0, fontSize: 12, color: '#b91c1c' }}>{status.error}</p>}
          {status.done && <p role="status" style={{ margin: 0, fontSize: 12, color: '#15803d' }}>Your password was changed.</p>}
          <button type="submit" disabled={status.busy}
            style={{ justifySelf: 'end', border: 0, borderRadius: 9, padding: '9px 16px', background: '#9cb56f', color: '#0a1a0a', fontWeight: 700, fontSize: 13, cursor: status.busy ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
            {status.busy ? 'Saving…' : 'Change password'}
          </button>
        </form>
      )}
    </section>
  );
}

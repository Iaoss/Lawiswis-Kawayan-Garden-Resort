import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { useLocation } from 'react-router-dom';
import { auth, db } from '../../firebase/firebase';
import ChangePasswordForm from './ChangePasswordForm';

const STAFF_AREA = /^\/(admin|receptionist|housekeeper)(\/|$)/;

// After an admin resets a password to the default, the staff member must
// choose their own before using the system. Shown over every staff page.
export default function ForcePasswordChange() {
  const { pathname } = useLocation();
  const [uid, setUid] = useState(null);
  const [mustChange, setMustChange] = useState(false);

  useEffect(() => onAuthStateChanged(auth, user => setUid(user?.uid || null)), []);
  useEffect(() => {
    if (!uid) { setMustChange(false); return undefined; }
    return onSnapshot(doc(db, 'users', uid),
      snapshot => setMustChange(snapshot.data()?.mustChangePassword === true),
      () => setMustChange(false));
  }, [uid]);

  if (!mustChange || !STAFF_AREA.test(pathname) || pathname === '/admin/login') return null;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="force-password-title"
      style={{ position: 'fixed', inset: 0, zIndex: 5000, background: 'rgba(10,26,10,0.72)', display: 'grid', placeItems: 'center', padding: 16, fontFamily: "'Poppins', sans-serif" }}>
      <div style={{ width: '100%', maxWidth: 420 }}>
        <div style={{ background: '#fff', borderRadius: 14, padding: '18px 18px 4px', color: '#111827' }}>
          <h2 id="force-password-title" style={{ margin: '0 0 6px', fontSize: 18, color: '#163c2b' }}>Choose a new password</h2>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: '#4b5563' }}>
            An admin reset your password. Please set your own password before you continue.
          </p>
        </div>
        <ChangePasswordForm forced onChanged={() => setMustChange(false)} />
        <button type="button" onClick={() => signOut(auth)}
          style={{ marginTop: 10, background: 'transparent', border: 0, color: '#e5e7eb', fontSize: 12.5, cursor: 'pointer', textDecoration: 'underline', fontFamily: 'inherit' }}>
          Sign out
        </button>
      </div>
    </div>
  );
}

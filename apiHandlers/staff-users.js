// POST /api/staff-users
//
// Admin-only staff account actions that need the server.
//
//   { action: 'delete-user', uid }
//     Permanently deletes a staff account: the login (Firebase Auth) and the
//     users/{uid} record. An admin can't delete their own account or the last
//     active admin. Past records (bookings, payments, the Activity Log) keep
//     the staff member's name.
//
//   { action: 'request-access', features: [featureId], reason }   (receptionists)
//   { action: 'cancel-access-request' }                           (receptionists)
//     A receptionist asks an admin for extra access (see src/lib/staffAccess).
//     Saved as users/{uid}.accessRequest; admins are notified and approve it
//     in User Management (Access), which clears the request.
//
//   { action: 'reset-password', uid }
//     Gives the account a new generated password and returns it once, so the
//     admin can hand it over (for staff whose email can't receive the reset
//     link). The staff member can change it in Edit profile. Not for the
//     admin's own account.

import { randomInt } from 'crypto';
import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '../lib/firebaseAdmin';
import { verifyStaff } from '../lib/verifyStaff';
import { logActivity } from '../lib/activityLog';
import { sendStaffPush } from '../lib/staffPush';
import { getAccessRequestError, getAccessFeature } from '../src/lib/staffAccess';

// Easy to read out and type: no 0/O or 1/l/I. e.g. "Kawayan-7KD4-M9QX".
const PASSWORD_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function generateStaffPassword() {
  const pick = n => Array.from({ length: n }, () => PASSWORD_LETTERS[randomInt(PASSWORD_LETTERS.length)]).join('');
  return `Kawayan-${pick(4)}-${pick(4)}`;
}

async function resetPassword(staff, uid, res) {
  if (uid === staff.uid) return res.status(400).json({ error: 'Change your own password in Edit profile.' });
  const ref = adminDb.collection('users').doc(uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) return res.status(404).json({ error: 'That staff account no longer exists.' });
  const target = snapshot.data() || {};
  const password = generateStaffPassword();
  try {
    await getAuth().updateUser(uid, { password });
  } catch (error) {
    console.error('Could not reset the password:', error);
    return res.status(500).json({ error: 'The password could not be reset. Please try again.' });
  }
  await ref.set({ passwordResetAt: new Date().toISOString(), passwordResetBy: staff.name || staff.email || 'Admin' }, { merge: true });
  const who = target.name || target.email || 'a staff member';
  await logActivity(staff, {
    action: 'staff_password_reset',
    summary: `Reset the password of ${who}${target.email ? ` (${target.email})` : ''} to a new generated password`,
    details: { uid, email: target.email || '' },
  });
  return res.status(200).json({ password, name: who, email: target.email || '' });
}

async function requestAccess(staff, body, res) {
  const ref = adminDb.collection('users').doc(staff.uid);
  if (body.action === 'cancel-access-request') {
    await ref.set({ accessRequest: null }, { merge: true });
    return res.status(200).json({ cancelled: true });
  }
  const features = Array.isArray(body.features) ? [...new Set(body.features)] : [];
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const error = getAccessRequestError(features, reason);
  if (error) return res.status(400).json({ error });
  const request = { features, reason, status: 'pending', requestedAt: new Date().toISOString() };
  await ref.set({ accessRequest: request }, { merge: true });
  const who = staff.name || staff.email || 'A receptionist';
  const labels = features.map(id => getAccessFeature(id)?.label || id).join(', ');
  await logActivity(staff, {
    action: 'staff_access_requested',
    summary: `${who} asked for access to ${labels}${reason ? ` (${reason})` : ''}`,
    details: { features, reason },
  });
  try {
    await sendStaffPush({ roles: ['admin'], title: 'Access request', body: `${who} asked for: ${labels}`, url: '/admin/users' });
  } catch (pushError) {
    console.error('Access request push failed:', pushError);
  }
  return res.status(200).json({ request });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!adminDb) return res.status(500).json({ error: 'Service is not configured.' });

  let staff;
  try {
    staff = await verifyStaff(req);
  } catch (error) {
    console.error('Staff verification failed:', error);
    return res.status(503).json({ error: 'Staff verification is temporarily unavailable. Please try again later.' });
  }
  if (!staff) return res.status(401).json({ error: 'Please sign in again.' });
  const { action, uid } = req.body || {};
  if ((action === 'request-access' || action === 'cancel-access-request') && staff.role === 'receptionist') {
    return requestAccess(staff, req.body || {}, res);
  }
  if (staff.role !== 'admin') return res.status(403).json({ error: 'Only admins can manage staff accounts.' });

  if (action !== 'delete-user' && action !== 'reset-password') return res.status(400).json({ error: 'Unknown action.' });
  if (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return res.status(400).json({ error: 'Choose a staff account.' });
  if (action === 'reset-password') return resetPassword(staff, uid, res);
  if (uid === staff.uid) return res.status(400).json({ error: 'You can’t delete your own account.' });

  const ref = adminDb.collection('users').doc(uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) return res.status(404).json({ error: 'That staff account no longer exists.' });
  const target = snapshot.data() || {};

  if (String(target.role || '').toLowerCase() === 'admin' && (target.status || 'active') === 'active') {
    const admins = await adminDb.collection('users').where('role', '==', 'admin').get();
    const otherActive = admins.docs.filter(doc => doc.id !== uid && (doc.data().status || 'active') === 'active');
    if (otherActive.length === 0) return res.status(400).json({ error: 'This is the last active admin, so it can’t be deleted.' });
  }

  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    // Already gone from Auth: still remove the staff record.
    if (error?.code !== 'auth/user-not-found') {
      console.error('Could not delete the login:', error);
      return res.status(500).json({ error: 'The login could not be deleted. Please try again.' });
    }
  }
  await ref.delete();

  const who = target.name || target.email || 'a staff member';
  await logActivity(staff, {
    action: 'staff_account_deleted',
    summary: `Deleted the ${target.customRoleName || target.role || 'staff'} account of ${who}${target.email ? ` (${target.email})` : ''}`,
    details: { uid, email: target.email || '', role: target.role || '', customRoleName: target.customRoleName || '' },
  });
  return res.status(200).json({ deleted: true, name: who });
}

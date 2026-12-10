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
//     Sets the account's password to the default (DEFAULT_STAFF_PASSWORD), so
//     the admin can tell the staff member (no email needed). The staff member
//     must choose a new password the next time they sign in. Not for the
//     admin's own account.
//
//   { action: 'password-changed' }   (any signed-in staff member)
//     Called after a staff member sets their own password: clears the
//     "must change password" mark.
//
//   { action: 'update-email', uid, email }
//     Changes a staff member's email, which is also their login.

import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '../lib/firebaseAdmin';
import { verifyStaff } from '../lib/verifyStaff';
import { logActivity } from '../lib/activityLog';
import { sendStaffPush } from '../lib/staffPush';
import { getAccessRequestError, getAccessFeature } from '../src/lib/staffAccess';

// The password a reset gives an account. The staff member must change it
// when they next sign in.
export const DEFAULT_STAFF_PASSWORD = 'Kawayan2026';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function resetPassword(staff, uid, res) {
  if (uid === staff.uid) return res.status(400).json({ error: 'Change your own password in Edit profile.' });
  const ref = adminDb.collection('users').doc(uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) return res.status(404).json({ error: 'That staff account no longer exists.' });
  const target = snapshot.data() || {};
  const password = DEFAULT_STAFF_PASSWORD;
  try {
    await getAuth().updateUser(uid, { password });
  } catch (error) {
    console.error('Could not reset the password:', error);
    return res.status(500).json({ error: 'The password could not be reset. Please try again.' });
  }
  await ref.set({ passwordResetAt: new Date().toISOString(), passwordResetBy: staff.name || staff.email || 'Admin', mustChangePassword: true }, { merge: true });
  const who = target.name || target.email || 'a staff member';
  await logActivity(staff, {
    action: 'staff_password_reset',
    summary: `Reset the password of ${who}${target.email ? ` (${target.email})` : ''} to the default password`,
    details: { uid, email: target.email || '' },
  });
  return res.status(200).json({ password, name: who, email: target.email || '' });
}

async function updateEmail(staff, uid, body, res) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(email) || email.length > 120) return res.status(400).json({ error: 'Enter a valid email address.' });
  const ref = adminDb.collection('users').doc(uid);
  const snapshot = await ref.get();
  if (!snapshot.exists) return res.status(404).json({ error: 'That staff account no longer exists.' });
  const target = snapshot.data() || {};
  const oldEmail = String(target.email || '');
  if (oldEmail.toLowerCase() === email) return res.status(200).json({ email, unchanged: true });
  try {
    await getAuth().updateUser(uid, { email });
  } catch (error) {
    if (error?.code === 'auth/email-already-exists') return res.status(409).json({ error: 'Another account already uses that email.' });
    if (error?.code === 'auth/invalid-email') return res.status(400).json({ error: 'Enter a valid email address.' });
    console.error('Could not change the email:', error);
    return res.status(500).json({ error: 'The email could not be changed. Please try again.' });
  }
  await ref.set({ email }, { merge: true });
  const who = target.name || oldEmail || 'a staff member';
  await logActivity(staff, {
    action: 'staff_email_changed',
    summary: `Changed the email of ${who} from ${oldEmail || '(none)'} to ${email}`,
    details: { uid, from: oldEmail, to: email },
  });
  return res.status(200).json({ email });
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
    staff = await verifyStaff(req, { allowedRoles: ['admin', 'receptionist', 'housekeeper'] });
  } catch (error) {
    console.error('Staff verification failed:', error);
    return res.status(503).json({ error: 'Staff verification is temporarily unavailable. Please try again later.' });
  }
  if (!staff) return res.status(401).json({ error: 'Please sign in again.' });
  const { action, uid } = req.body || {};
  if (action === 'password-changed') {
    await adminDb.collection('users').doc(staff.uid).set({ mustChangePassword: false, passwordChangedAt: new Date().toISOString() }, { merge: true });
    return res.status(200).json({ ok: true });
  }
  if ((action === 'request-access' || action === 'cancel-access-request') && staff.role === 'receptionist') {
    return requestAccess(staff, req.body || {}, res);
  }
  if (staff.role !== 'admin') return res.status(403).json({ error: 'Only admins can manage staff accounts.' });

  if (!['delete-user', 'reset-password', 'update-email'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
  if (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return res.status(400).json({ error: 'Choose a staff account.' });
  if (action === 'reset-password') return resetPassword(staff, uid, res);
  if (action === 'update-email') return updateEmail(staff, uid, req.body || {}, res);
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

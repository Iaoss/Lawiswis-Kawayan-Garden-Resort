import staffUsers from '../../apiHandlers/staff-users';
import resortAvailability from '../../apiHandlers/resort-availability';
import { getAuth } from 'firebase-admin/auth';
import { adminDb } from '../../lib/firebaseAdmin';
import { verifyStaff } from '../../lib/verifyStaff';

jest.mock('firebase-admin/auth', () => ({ getAuth: jest.fn() }), { virtual: true });
jest.mock('../../lib/firebaseAdmin', () => ({
  adminDb: { doc: jest.fn(), collection: jest.fn() },
  FieldValue: { serverTimestamp: jest.fn() },
}));
jest.mock('../../lib/verifyStaff', () => ({ verifyStaff: jest.fn() }));
jest.mock('../../lib/activityLog', () => ({ logActivity: jest.fn() }));
jest.mock('../../lib/email', () => ({ sendClosureNoticeEmail: jest.fn() }));
jest.mock('../../lib/staffPush', () => ({ sendStaffPush: jest.fn() }));

function response() {
  return {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
}

beforeEach(() => jest.clearAllMocks());

test('staff deletion distinguishes a verification outage from an invalid session', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const res = response();
  verifyStaff.mockRejectedValueOnce(Object.assign(new Error('Quota exceeded'), { code: 8 }));
  await staffUsers({ method: 'POST' }, res);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith({ error: expect.stringMatching(/temporarily unavailable/i) });

  verifyStaff.mockResolvedValueOnce(null);
  await staffUsers({ method: 'POST' }, res);
  expect(res.status).toHaveBeenLastCalledWith(401);
  log.mockRestore();
});

test('an active admin can delete another staff account', async () => {
  const res = response();
  const removeLogin = jest.fn().mockResolvedValue();
  const removeRecord = jest.fn().mockResolvedValue();
  getAuth.mockReturnValue({ deleteUser: removeLogin });
  verifyStaff.mockResolvedValue({ uid: 'admin-id', role: 'admin' });
  adminDb.collection.mockReturnValue({
    doc: jest.fn().mockReturnValue({
      get: jest.fn().mockResolvedValue({ exists: true, data: () => ({ name: 'Staff member', role: 'receptionist' }) }),
      delete: removeRecord,
    }),
  });
  await staffUsers({ method: 'POST', body: { action: 'delete-user', uid: 'staff-id' } }, res);
  expect(removeLogin).toHaveBeenCalledWith('staff-id');
  expect(removeRecord).toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(200);
});

test('an admin cannot delete their own account', async () => {
  const res = response();
  verifyStaff.mockResolvedValue({ uid: 'admin-id', role: 'admin' });
  await staffUsers({ method: 'POST', body: { action: 'delete-user', uid: 'admin-id' } }, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(adminDb.collection).not.toHaveBeenCalled();
});

test('resetting a password sets the default one and asks for a new one at sign-in', async () => {
  const res = response();
  const updateUser = jest.fn().mockResolvedValue();
  const set = jest.fn().mockResolvedValue();
  getAuth.mockReturnValue({ updateUser });
  verifyStaff.mockResolvedValue({ uid: 'admin-id', role: 'admin', name: 'Admin' });
  adminDb.collection.mockReturnValue({
    doc: jest.fn().mockReturnValue({ get: jest.fn().mockResolvedValue({ exists: true, data: () => ({ name: 'Housekeeper', email: 'hk@example.com' }) }), set }),
  });
  await staffUsers({ method: 'POST', body: { action: 'reset-password', uid: 'staff-id' } }, res);
  expect(res.status).toHaveBeenCalledWith(200);
  const { password } = res.json.mock.calls[0][0];
  expect(password).toBe('Kawayan2026');
  expect(updateUser).toHaveBeenCalledWith('staff-id', { password: 'Kawayan2026' });
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ mustChangePassword: true }), { merge: true });
});

test('an admin can change a staff member’s email (their login)', async () => {
  const res = response();
  const updateUser = jest.fn().mockResolvedValue();
  const set = jest.fn().mockResolvedValue();
  getAuth.mockReturnValue({ updateUser });
  verifyStaff.mockResolvedValue({ uid: 'admin-id', role: 'admin', name: 'Admin' });
  adminDb.collection.mockReturnValue({
    doc: jest.fn().mockReturnValue({ get: jest.fn().mockResolvedValue({ exists: true, data: () => ({ name: 'Ana', email: 'old@example.com' }) }), set }),
  });
  await staffUsers({ method: 'POST', body: { action: 'update-email', uid: 'staff-id', email: ' New@Gmail.com ' } }, res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(updateUser).toHaveBeenCalledWith('staff-id', { email: 'new@gmail.com' });
  expect(set).toHaveBeenCalledWith({ email: 'new@gmail.com' }, { merge: true });

  updateUser.mockRejectedValueOnce(Object.assign(new Error('taken'), { code: 'auth/email-already-exists' }));
  await staffUsers({ method: 'POST', body: { action: 'update-email', uid: 'staff-id', email: 'taken@gmail.com' } }, res);
  expect(res.status).toHaveBeenLastCalledWith(409);

  await staffUsers({ method: 'POST', body: { action: 'update-email', uid: 'staff-id', email: 'not-an-email' } }, res);
  expect(res.status).toHaveBeenLastCalledWith(400);
});

test('any staff member can clear their own "change password" mark', async () => {
  const res = response();
  const set = jest.fn().mockResolvedValue();
  const doc = jest.fn().mockReturnValue({ set });
  verifyStaff.mockResolvedValue({ uid: 'hk-id', role: 'housekeeper' });
  adminDb.collection.mockReturnValue({ doc });
  await staffUsers({ method: 'POST', body: { action: 'password-changed' } }, res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(doc).toHaveBeenCalledWith('hk-id');
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ mustChangePassword: false }), { merge: true });

  await staffUsers({ method: 'POST', body: { action: 'update-email', uid: 'x', email: 'a@b.co' } }, res);
  expect(res.status).toHaveBeenLastCalledWith(403);
});

test('a receptionist can request access but not reset passwords', async () => {
  const res = response();
  const set = jest.fn().mockResolvedValue();
  verifyStaff.mockResolvedValue({ uid: 'recep-id', role: 'receptionist', name: 'Recep' });
  adminDb.collection.mockReturnValue({ doc: jest.fn().mockReturnValue({ set }) });
  await staffUsers({ method: 'POST', body: { action: 'request-access', features: ['reports'], reason: 'Month-end report' } }, res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(set).toHaveBeenCalledWith({ accessRequest: expect.objectContaining({ features: ['reports'], status: 'pending' }) }, { merge: true });

  await staffUsers({ method: 'POST', body: { action: 'reset-password', uid: 'admin-id' } }, res);
  expect(res.status).toHaveBeenLastCalledWith(403);
});

test('availability fails closed when Firestore is unavailable', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const res = response();
  adminDb.doc.mockReturnValue({ get: jest.fn().mockRejectedValue(new Error('Quota exceeded')) });
  await resortAvailability({ method: 'GET' }, res);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith({ error: expect.stringMatching(/temporarily unavailable/i) });
  log.mockRestore();
});

test('availability returns the saved closure status', async () => {
  const res = response();
  adminDb.doc.mockReturnValue({
    get: jest.fn().mockResolvedValue({ exists: true, data: () => ({ available: false, reason: 'Maintenance' }) }),
  });
  await resortAvailability({ method: 'GET' }, res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ available: false, reason: 'Maintenance' }));
});

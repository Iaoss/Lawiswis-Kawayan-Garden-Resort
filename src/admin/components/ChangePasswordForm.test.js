import { getNewPasswordError } from './ChangePasswordForm';

jest.mock('../../firebase/firebase', () => ({ auth: {} }));
jest.mock('firebase/auth', () => ({}), { virtual: true });
jest.mock('../lib/activityLog', () => ({ logStaffActivity: jest.fn() }));

test('new password checks', () => {
  expect(getNewPasswordError('', 'abcdefgh', 'abcdefgh')).toMatch(/current/);
  expect(getNewPasswordError('Kawayan-ABCD-EFGH', 'short', 'short')).toMatch(/8 characters/);
  expect(getNewPasswordError('same-password', 'same-password', 'same-password')).toMatch(/different/);
  expect(getNewPasswordError('old-password', 'new-password1', 'new-password2')).toMatch(/match/);
  expect(getNewPasswordError('old-password', 'new-password1', 'new-password1')).toBe('');
});

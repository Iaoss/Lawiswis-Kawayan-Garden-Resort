import { getHoldExpiresMs, holdsRoom, isUnpaidOnlineGroup, GROUP_HOLD_MINUTES } from './unpaidBookings';
import { getReservationRemarks } from './reservationRemarks';

const made = new Date('2026-12-08T02:00:00Z').getTime();
const hour = 3600000;
const group = { type: 'corporate', paymentMethod: 'online', status: 'pending', amountPaid: 0, createdAt: new Date(made).toISOString() };

test('an unpaid online group holds its rooms for a while, then lets go', () => {
  expect(isUnpaidOnlineGroup(group)).toBe(true);
  expect(getHoldExpiresMs(group)).toBe(made + GROUP_HOLD_MINUTES * 60000);
  expect(holdsRoom(group, made + 30 * 60000)).toBe(true);
  expect(holdsRoom(group, made + 2 * hour)).toBe(false);
});

test('opening the payment page again renews the hold', () => {
  const retried = { ...group, lastCheckoutSession: { createdAt: new Date(made + 3 * hour).toISOString() } };
  expect(holdsRoom(retried, made + 3.5 * hour)).toBe(true);
});

test('paid, desk and government groups keep their rooms', () => {
  for (const r of [
    { ...group, amountPaid: 1000 },
    { ...group, status: 'confirmed' },
    { ...group, paymentMethod: 'agency' },
    { ...group, paymentMethod: 'cash' },
  ]) {
    expect(getHoldExpiresMs(r)).toBeNull();
    expect(holdsRoom(r, made + 48 * hour)).toBe(true);
  }
});

test('room blocks follow the group hold end while pending', () => {
  const block = { type: 'corporate-room', status: 'pending', paymentStatus: 'paid', groupHoldUntil: new Date(made + hour).toISOString() };
  expect(holdsRoom(block, made + 30 * 60000)).toBe(true);
  expect(holdsRoom(block, made + 2 * hour)).toBe(false);
  // Confirmed with the group (deposit paid): held for good.
  expect(holdsRoom({ ...block, status: 'confirmed' }, made + 48 * hour)).toBe(true);
  // Older blocks without a hold end: unchanged.
  expect(holdsRoom({ type: 'corporate-room', status: 'pending' }, made + 48 * hour)).toBe(true);
});

test('staff see why the payment page failed', () => {
  const remarks = getReservationRemarks({ ...group, lastCheckoutError: { message: 'amount is invalid' } });
  expect(remarks.some(item => item.type === 'checkout-error' && item.text.includes('amount is invalid'))).toBe(true);
});

import { ONLINE_OVERNIGHT_TIME_SLOTS, OVERNIGHT_TIME_SLOTS, getOvernightCutoffError } from './bookingPricing';

test('online booking offers the three check-in times, not the after-9 PM walk-in option', () => {
  expect(ONLINE_OVERNIGHT_TIME_SLOTS.map(slot => slot.checkIn)).toEqual(['11:00 AM', '3:00 PM', '7:00 PM']);
  expect(OVERNIGHT_TIME_SLOTS.some(slot => slot.lateArrival)).toBe(true);
});

test('after 9 PM today, online guests are sent to the front desk', () => {
  // 9:30 PM in Manila on Dec 7, 2026.
  const now = new Date('2026-12-07T21:30:00+08:00');
  expect(getOvernightCutoffError('2026-12-07', 'evening', now, { online: true })).toMatch(/Walk in at the front desk/);
  // Staff (walk-ins) still have the late arrival option tonight.
  expect(getOvernightCutoffError('2026-12-07', 'evening', now)).toMatch(/later check-in time/);
});

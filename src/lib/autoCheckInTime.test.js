import { canAutoCheckIn, clockMinutes } from './reservationStatus';

// Manila is UTC+8.
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`);
const dayTour = { status: 'confirmed', checkIn: '2026-12-10', checkOut: '2026-12-10', bookingType: 'daytour', tourPeriod: 'day', checkInTime: '8:00 AM', totalAmount: 1000, amountPaid: 1000 };

test('reads clock times', () => {
  expect(clockMinutes('8:00 AM')).toBe(480);
  expect(clockMinutes('12:00 PM')).toBe(720);
  expect(clockMinutes('12:30 AM')).toBe(30);
  expect(clockMinutes('Flexible')).toBeNull();
});

test('paid at midnight for an 8 AM day tour: not checked in yet', () => {
  expect(canAutoCheckIn(dayTour, at('2026-12-10', '00:01'))).toBe(false);
  expect(canAutoCheckIn(dayTour, at('2026-12-10', '05:59'))).toBe(false);
});

test('from two hours before the booked time: checked in', () => {
  expect(canAutoCheckIn(dayTour, at('2026-12-10', '06:00'))).toBe(true);
  expect(canAutoCheckIn(dayTour, at('2026-12-10', '09:30'))).toBe(true);
});

test('a later day of the stay, or no time saved: date rule as before', () => {
  const stay = { ...dayTour, bookingType: 'overnight', checkOut: '2026-12-12', checkInTime: '3:00 PM' };
  expect(canAutoCheckIn(stay, at('2026-12-11', '00:30'))).toBe(true);
  expect(canAutoCheckIn({ ...stay, checkInTime: '' , bookingType: 'overnight' }, at('2026-12-10', '00:30'))).toBe(true);
});

test('still needs to be paid in full', () => {
  expect(canAutoCheckIn({ ...dayTour, amountPaid: 500 }, at('2026-12-10', '09:00'))).toBe(false);
});

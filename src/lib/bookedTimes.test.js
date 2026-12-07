import { bookedCheckInTime, bookedCheckOutTime, formatClock24 } from './bookedTimes';
import { getHourlyExtensionFee, getScheduledCheckOutMs } from './reservationStatus';

test('formats 24-hour times', () => {
  expect(formatClock24('08:00')).toBe('8:00 AM');
  expect(formatClock24('17:30')).toBe('5:30 PM');
  expect(formatClock24('00:00')).toBe('12:00 AM');
  expect(formatClock24('nope')).toBe('');
});

test('old group bookings saved as "Flexible…" use their real block', () => {
  const dayTour = { roomBookingType: 'daytour', tourPeriod: 'day', checkIn: '2026-12-10', checkOut: '2026-12-10', checkInTime: 'Flexible day-tour arrival', checkOutTime: 'Flexible day-tour departure', preferredCheckInTime: '08:00', preferredCheckOutTime: '17:00' };
  expect(bookedCheckInTime(dayTour)).toBe('8:00 AM');
  expect(bookedCheckOutTime(dayTour)).toBe('5:00 PM');
  // 5:00 PM Manila, not the 12 noon default.
  expect(getScheduledCheckOutMs(dayTour)).toBe(Date.parse('2026-12-10T17:00:00+08:00'));

  const nightTour = { ...dayTour, tourPeriod: 'night', preferredCheckInTime: '17:00', preferredCheckOutTime: '00:00' };
  expect(bookedCheckOutTime(nightTour)).toBe('10:00 PM');

  const overnight = { roomBookingType: 'overnight', checkInTime: 'Flexible check-in', checkOutTime: 'Flexible check-out', preferredCheckInTime: '15:00', preferredCheckOutTime: '12:00' };
  expect(bookedCheckInTime(overnight)).toBe('3:00 PM');
  expect(bookedCheckOutTime(overnight)).toBe('12:00 PM');
});

test('normal bookings keep their saved times', () => {
  expect(bookedCheckInTime({ checkInTime: '7:00 PM' })).toBe('7:00 PM');
  expect(bookedCheckOutTime({ checkOutTime: '4:00 PM' })).toBe('4:00 PM');
});

test('extension fee uses the group package price per night when there is no room rate', () => {
  const group = { type: 'corporate', totalAmount: 60000, checkIn: '2026-12-10', checkOut: '2026-12-12' };
  // 30,000 per night × 10% × 3 hours
  expect(getHourlyExtensionFee(group, 3)).toBe(9000);
  expect(getHourlyExtensionFee({ baseRate: 3000 }, 10)).toBe(3000);
});

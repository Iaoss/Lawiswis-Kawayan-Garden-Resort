import { getCrowd, manilaToday } from './crowdLevel';

// 2026-12-09 10:00 in Manila (02:00 UTC).
const NOW = Date.parse('2026-12-09T02:00:00Z');

const booking = (id, checkIn, checkOut, guests, extra = {}) => ({
  id, checkIn, checkOut, adults: guests, status: 'confirmed', type: 'walk-in', ...extra,
});

test('Manila date is used, not the server date', () => {
  expect(manilaToday(Date.parse('2026-12-09T17:00:00Z'))).toBe('2026-12-10');
});

test('the live count is only today, not the busiest day of the coming week', () => {
  const reservations = [
    booking('a', '2026-12-09', '2026-12-10', 1),
    // A big group later in the week does not show up as today's crowd.
    { id: 'g', type: 'corporate', status: 'pending', checkIn: '2026-12-12', checkOut: '2026-12-13', totalGuests: 55 },
  ];
  const crowd = getCrowd(reservations, { now: NOW });
  expect(crowd.guestCount).toBe(1);
  expect(crowd.today).toBe(true);
  expect(crowd.message).toContain('~1 guest booked today');
});

test('expired unpaid holds and checked-out guests are not counted today', () => {
  const reservations = [
    booking('a', '2026-12-09', '2026-12-10', 1),
    booking('b', '2026-12-09', '2026-12-10', 20, { type: 'online', status: 'pending', amountPaid: 0, createdAt: '2026-12-08T00:00:00Z' }),
    booking('c', '2026-12-08', '2026-12-10', 30, { status: 'checked-out' }),
  ];
  expect(getCrowd(reservations, { now: NOW }).guestCount).toBe(1);
});

test('with the guest\'s dates it reports the busiest date of the stay', () => {
  const reservations = [
    booking('a', '2026-12-09', '2026-12-10', 1),
    { id: 'g', type: 'corporate', status: 'confirmed', checkIn: '2026-12-12', checkOut: '2026-12-13', totalGuests: 55 },
  ];
  const crowd = getCrowd(reservations, { startDate: '2026-12-11', endDate: '2026-12-13', now: NOW });
  expect(crowd.guestCount).toBe(55);
  expect(crowd.busiestDate).toBe('2026-12-12');
  expect(crowd.today).toBe(false);
});

test('no guests today reads naturally', () => {
  expect(getCrowd([], { now: NOW }).message).toContain('No guests booked today');
});

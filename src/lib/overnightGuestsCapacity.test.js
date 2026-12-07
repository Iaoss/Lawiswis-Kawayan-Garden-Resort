import { peopleOnDate } from './resortCapacity';

const group = {
  id: 'g1', type: 'corporate', status: 'checked-in', paymentStatus: 'paid', amountPaid: 50000, totalAmount: 53500,
  totalGuests: 30, adults: 30, roomBookingType: 'overnight', checkIn: '2026-12-10', checkOut: '2026-12-11',
};

test('a group counts every guest overnight when no number was given', () => {
  expect(peopleOnDate([group], '2026-12-10').overnight).toBe(30);
});

test('only the guests staying overnight count for the night', () => {
  const stayed = { ...group, overnightGuests: 4, overnightGuestsFrom: '2026-12-10', stayedOverFromTour: true };
  const totals = peopleOnDate([stayed], '2026-12-10');
  expect(totals.overnight).toBe(4);
  expect(totals.day).toBe(26); // the rest were there for the day tour
});

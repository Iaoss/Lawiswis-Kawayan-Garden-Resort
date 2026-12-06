import { findReturningGuests, isStayOver } from './returningGuests';

// 12:07 PM on 6 Dec 2026, Philippine time.
const noon = Date.parse('2026-12-06T12:07:00+08:00');

describe('isStayOver: bookings that can no longer share a bill', () => {
  it('a day tour that started at 8 AM but was never checked in is over', () => {
    expect(isStayOver({ status: 'pending', checkIn: '2026-12-06', checkOut: '2026-12-06', checkInTime: '8:00 AM', checkOutTime: '5:00 PM' }, noon)).toBe(true);
  });
  it('a guest checked in until 5 PM today is still staying', () => {
    expect(isStayOver({ status: 'checked-in', checkIn: '2026-12-06', checkOut: '2026-12-06', checkInTime: '8:00 AM', checkOutTime: '5:00 PM' }, noon)).toBe(false);
  });
  it('a checked-in guest whose check-out time passed is over', () => {
    expect(isStayOver({ status: 'checked-in', checkIn: '2026-12-05', checkOut: '2026-12-06', checkInTime: '3:00 PM', checkOutTime: '12:00 PM' }, noon)).toBe(true);
  });
  it('a booking later today or on a later day is not over', () => {
    expect(isStayOver({ status: 'confirmed', checkIn: '2026-12-06', checkOut: '2026-12-07', checkInTime: '3:00 PM', checkOutTime: '12:00 PM' }, noon)).toBe(false);
    expect(isStayOver({ status: 'pending', checkIn: '2026-12-20', checkOut: '2026-12-21' }, noon)).toBe(false);
  });
});

it('a returning guest only offers bookings that are not over yet', () => {
  const realNow = Date.now;
  Date.now = () => noon;
  try {
    const [guest] = findReturningGuests([
      { id: 'old', guestName: 'Baek Eunho', phone: '09654380988', status: 'pending', checkIn: '2026-12-06', checkOut: '2026-12-06', checkInTime: '8:00 AM', checkOutTime: '5:00 PM' },
      { id: 'next', guestName: 'Baek Eunho', phone: '09654380988', status: 'confirmed', checkIn: '2026-12-20', checkOut: '2026-12-21' },
    ], 'baek');
    expect(guest.activeBookings.map(b => b.id)).toEqual(['next']);
  } finally {
    Date.now = realNow;
  }
});

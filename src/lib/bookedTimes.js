// The booked check-in and check-out times of a reservation, as "8:00 AM".
//
// Group bookings made before Dec 2026 saved the words "Flexible check-in" /
// "Flexible day-tour arrival" instead of a time, with the real block kept in
// preferredCheckInTime / preferredCheckOutTime ("08:00", 24-hour). This reads
// those too, so old bookings show and behave like new ones. Group tours run
// 8 AM – 5 PM (day) and 5 PM – 10 PM (night).

const HAS_CLOCK = /\d{1,2}:\d{2}\s*[AP]\.?\s*M/i;

// "08:00" → "8:00 AM", "17:30" → "5:30 PM". Returns '' for anything else.
export function formatClock24(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return '';
  const hours = Number(match[1]);
  if (hours > 23 || Number(match[2]) > 59) return '';
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

const TOUR_TIMES = { day: ['8:00 AM', '5:00 PM'], night: ['5:00 PM', '10:00 PM'] };

function resolve(reservation, saved, preferred, index) {
  if (HAS_CLOCK.test(String(saved || ''))) return saved;
  if (reservation?.roomBookingType === 'daytour' || reservation?.bookingType === 'daytour') {
    return TOUR_TIMES[reservation.tourPeriod === 'night' ? 'night' : 'day'][index];
  }
  return formatClock24(preferred) || saved || '';
}

export function bookedCheckInTime(reservation = {}) {
  return resolve(reservation, reservation.checkInTime, reservation.preferredCheckInTime, 0);
}

export function bookedCheckOutTime(reservation = {}) {
  return resolve(reservation, reservation.checkOutTime, reservation.preferredCheckOutTime, 1);
}

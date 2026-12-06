// Returning guests: find someone who booked before (by name, mobile or
// email) to fill in their details for a new booking, and list their active
// bookings so the new stay can be added to one of them (one bill).
import { splitGuestName } from '../../lib/nameValidation';

const ACTIVE = ['pending', 'confirmed', 'checked-in'];
const digits = value => String(value || '').replace(/\D/g, '');
const lower = value => String(value || '').trim().toLowerCase();
const toMs = value => (value?.toMillis ? value.toMillis() : value?.seconds ? value.seconds * 1000 : Date.parse(value) || 0);

// The same person across bookings: mobile number first, then email, then name.
export function guestKeyOf(reservation = {}) {
  const phone = digits(reservation.phone);
  if (phone.length >= 10) return `phone:${phone.slice(-10)}`;
  const email = lower(reservation.email);
  if (email) return `email:${email}`;
  return `name:${lower(reservation.guestName)}`;
}

// Contact details to fill in a new booking form.
export function guestPrefillFrom(reservation = {}) {
  const split = splitGuestName(reservation.guestName || '');
  return {
    firstName: String(reservation.firstName || split.firstName || '').trim(),
    lastName: String(reservation.lastName || split.lastName || '').trim(),
    phone: String(reservation.phone || ''),
    email: String(reservation.email || ''),
    address: String(reservation.address || ''),
    preferredContactMethod: String(reservation.preferredContactMethod || ''),
    contactLink: String(reservation.contactLink || ''),
  };
}

export const isActiveBooking = reservation => ACTIVE.includes(lower(reservation.status))
  && reservation.type !== 'corporate-room';

// "3:00 PM" → [15, 0]. Missing or unreadable → the fallback hour.
function clockOf(time, fallbackHour) {
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(String(time || ''));
  if (!match) return [fallbackHour, 0];
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  return [hour, Number(match[2])];
}
const dateKeyOf = value => {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  const ms = toMs(value);
  return ms ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : '';
};
// A date and clock time at the resort (Philippine time, UTC+8), in ms.
const resortTime = (dateKey, [hour, minute]) => Date.parse(`${dateKey}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`);

// A booking that can no longer share a bill with a new stay: the guest
// already left (check-out time passed), or they never checked in and the
// check-in time has passed.
export function isStayOver(booking = {}, now = Date.now()) {
  const checkIn = dateKeyOf(booking.checkIn);
  const checkOut = dateKeyOf(booking.checkOut) || checkIn;
  if (!checkIn) return false;
  if (now >= resortTime(checkOut, clockOf(booking.checkOutTime, 12))) return true;
  return lower(booking.status) !== 'checked-in' && now >= resortTime(checkIn, clockOf(booking.checkInTime, 14));
}

// Up to `limit` guests matching the search (2+ characters), newest first.
export function findReturningGuests(reservations = [], query = '', { limit = 6 } = {}) {
  const text = lower(query);
  const queryDigits = digits(query);
  if (text.length < 2) return [];
  const groups = new Map();
  reservations.forEach(r => {
    if (!r || r.type === 'corporate-room' || !r.guestName) return;
    const matches = lower(r.guestName).includes(text)
      || (queryDigits.length >= 4 && digits(r.phone).includes(queryDigits))
      || (text.includes('@') && lower(r.email).includes(text))
      || (text.length >= 3 && lower(r.email).includes(text));
    if (!matches) return;
    const key = guestKeyOf(r);
    const group = groups.get(key) || { key, bookings: [] };
    group.bookings.push(r);
    groups.set(key, group);
  });
  return [...groups.values()]
    .map(group => {
      const bookings = group.bookings.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
      // The booking whose group is shown when several rooms are linked.
      const leads = bookings.filter(isActiveBooking).filter(b => !b.groupId || b.groupId === b.id).filter(b => !isStayOver(b));
      return {
        key: group.key,
        ...guestPrefillFrom(bookings[0]),
        guestName: bookings[0].guestName,
        bookingCount: bookings.length,
        lastStay: bookings[0].checkIn || '',
        activeBookings: leads,
      };
    })
    .sort((a, b) => String(b.lastStay).localeCompare(String(a.lastStay)))
    .slice(0, limit);
}

// Opens Walk-In for a new booking for this guest (Reservations → "Book again",
// Customers → "Book again"): saves their details and active bookings for the
// Walk-In page to fill in, and returns the page to go to.
export function prepareBookAgain(guest = {}, reservations = []) {
  const key = guestKeyOf(guest);
  const activeBookings = reservations
    .filter(x => guestKeyOf(x) === key && isActiveBooking(x) && (!x.groupId || x.groupId === x.id))
    .filter(x => !isStayOver(x))
    .map(x => ({ id: x.id, roomNumber: x.roomNumber || '', checkIn: x.checkIn || '', checkOut: x.checkOut || '', checkInTime: x.checkInTime || '', checkOutTime: x.checkOutTime || '', status: x.status || '' }));
  const reservation = {
    guestName: guest.guestName, firstName: guest.firstName, lastName: guest.lastName, phone: guest.phone, email: guest.email,
    address: guest.address, preferredContactMethod: guest.preferredContactMethod, contactLink: guest.contactLink,
  };
  try { sessionStorage.setItem('lkgr_walkin_prefill', JSON.stringify({ reservation, activeBookings })); } catch { /* storage blocked: Walk-In opens empty */ }
  return `${window.location.pathname.startsWith('/receptionist') ? '/receptionist' : '/admin'}/walkin`;
}

// Smart suggestions for walk-ins: given how many guests there are, which of
// the free rooms fit them best, and which cottage size suits the group.
import { COTTAGE_OPTIONS, getGuestCountViolation, getRoomMaximumGuests, stayRangesOverlap } from './bookingPricing';
import { priceBookingDetails } from './bookingDetails';

// Rooms that can hold the whole group, picked the same way as the website's
// "Recommended for your group" (see pickRecommendedRooms): up to 2 rooms made
// for exactly this many guests (a couple room with an extra bed counts for
// 3), then 1 room with a little more space. Each has an estimated total for
// this booking and a short reason.
export function suggestRooms(rooms, details, limit = 3) {
  if (!details || !Array.isArray(rooms)) return [];
  const guests = details.adults + details.children;
  const entries = rooms
    .filter(room => !getGuestCountViolation(room, details.adults, details.children))
    .map(room => {
      let total = null;
      try { total = priceBookingDetails(room, details).subtotalAmount; } catch { total = null; }
      const maxGuests = getRoomMaximumGuests(room);
      return { room, total, price: total, maxGuests, spare: maxGuests ? maxGuests - guests : 99 };
    })
    .filter(item => item.total !== null);
  return pickRecommendedRooms(entries).recommended.slice(0, limit).map(item => ({
    ...item,
    reason: item.spare === 0 ? `Exact fit for ${guests}` : item.spare < 99 ? `Fits ${guests}, room for +${item.spare} more` : `Fits ${guests}`,
  }));
}

// The smallest, cheapest cottage that seats the group. Groups over 20 are
// pointed to the pavilion plus more cottages.
export function suggestCottage(guests) {
  const options = COTTAGE_OPTIONS.filter(option => option.id && option.maxGuests >= guests)
    .sort((a, b) => a.maxGuests - b.maxGuests || a.price - b.price);
  if (options.length) return { cottage: options[0], note: '' };
  const pavilion = COTTAGE_OPTIONS.find(option => option.id === 'pavilion');
  return { cottage: pavilion, note: `More than ${pavilion.maxGuests} guests: add another cottage for the rest of the group.` };
}

// Shown when no single free room holds the whole group.
export function groupTooLargeNote(rooms, details) {
  if (!details) return '';
  const guests = details.adults + details.children;
  const biggest = Math.max(0, ...rooms.map(room => getRoomMaximumGuests(room) || 0));
  if (guests >= 15) return `Groups of ${guests} can be booked as a corporate / big group package, or split across several rooms.`;
  if (biggest && guests > biggest) return `No single free room holds ${guests} guests (largest free room: ${biggest}). Split the group across rooms with separate bookings.`;
  return 'No free room matches this group size for these dates. Try other dates or split the group.';
}

const shiftDateKey = (dateKey, days) => {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const daysApart = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000);

// When the dates a guest asked for are taken, the closest free dates for the
// same room and the same length of stay, nearest first (later dates win a
// tie). `bookedRanges` are the room's other active bookings as
// { checkIn, checkOut }; candidates must start on or after `minDate` and end
// on or before `maxDate` (date keys).
export function findNearestOpenDates({ checkIn, checkOut, bookedRanges = [], minDate, maxDate, count = 3, searchDays = 60 }) {
  if (!checkIn || !checkOut) return [];
  const length = Math.max(0, daysApart(checkIn, checkOut));
  const isFree = (start, end) => !bookedRanges.some(range => range?.checkIn
    && stayRangesOverlap(start, end, range.checkIn.slice(0, 10), String(range.checkOut || range.checkIn).slice(0, 10)));
  const results = [];
  for (let distance = 1; distance <= searchDays && results.length < count; distance += 1) {
    for (const offset of [distance, -distance]) {
      const start = shiftDateKey(checkIn, offset);
      const end = shiftDateKey(start, length);
      if ((minDate && start < minDate) || (maxDate && end > maxDate)) continue;
      if (isFree(start, end)) results.push({ checkIn: start, checkOut: end, daysFromRequested: offset });
      if (results.length >= count) break;
    }
  }
  return results;
}

// Step 3 "Recommended for your group": up to 2 rooms made for exactly this
// many guests, then 1 room with a little more space. `entries` are rooms that
// fit, each { room, price, spare } where spare = room capacity − guests.
// If there aren't enough exact fits, the cheapest other rooms fill in.
export function pickRecommendedRooms(entries = []) {
  const byPrice = (a, b) => a.price - b.price || String(a.room?.title || '').localeCompare(String(b.room?.title || ''));
  const exact = entries.filter(entry => entry.spare === 0).sort(byPrice).slice(0, 2)
    .map((entry, index) => ({ ...entry, badge: index === 0 ? 'Best fit' : 'Also fits' }));
  const roomier = entries.filter(entry => entry.spare > 0)
    .sort((a, b) => a.spare - b.spare || byPrice(a, b)).slice(0, 1)
    .map(entry => ({ ...entry, badge: `Room for +${entry.spare}` }));
  const picks = [...exact, ...roomier];
  const keyOf = entry => entry.room?.id || entry.room?.roomNumber;
  const chosen = new Set(picks.map(keyOf));
  entries.filter(entry => !chosen.has(keyOf(entry))).sort(byPrice)
    .slice(0, Math.max(0, 3 - picks.length))
    .forEach(entry => { picks.push({ ...entry, badge: 'Recommended' }); chosen.add(keyOf(entry)); });
  return {
    recommended: picks,
    others: entries.filter(entry => !chosen.has(keyOf(entry))).sort(byPrice),
  };
}

// Up to three available room combinations with enough beds for a large group.
export function suggestRoomCombinations(rooms = [], totalGuests, limit = 3) {
  const guests = Math.floor(Number(totalGuests) || 0);
  const maxSuggestions = Math.max(0, Math.floor(Number(limit) || 0));
  if (!Array.isArray(rooms) || guests < 1 || maxSuggestions === 0) return [];

  const candidates = rooms
    .map(room => ({ room, capacity: getRoomMaximumGuests(room) || 0 }))
    .filter(item => item.room?.id && item.capacity > 0)
    .sort((a, b) => b.capacity - a.capacity
      || String(a.room.title || a.room.roomNumber || a.room.id).localeCompare(String(b.room.title || b.room.roomNumber || b.room.id)));

  const unique = new Map();
  candidates.forEach((first, start) => {
    const selection = [first];
    let capacity = first.capacity;
    for (let index = start + 1; index < candidates.length && capacity < guests; index += 1) {
      selection.push(candidates[index]);
      capacity += candidates[index].capacity;
    }
    if (capacity < guests) return;
    const selectedRooms = selection.map(item => item.room);
    const key = selectedRooms.map(room => room.id).sort().join('|');
    if (!unique.has(key)) unique.set(key, { rooms: selectedRooms, capacity });
  });

  return [...unique.values()]
    .sort((a, b) => a.rooms.length - b.rooms.length
      || (a.capacity - guests) - (b.capacity - guests)
      || a.rooms.map(room => room.id).join('|').localeCompare(b.rooms.map(room => room.id).join('|')))
    .slice(0, maxSuggestions);
}

// Venues a group can rent with its booking, with the resort's rates.
//
// - KTV Room: ₱1,000 per booking (the whole day).
// - Pavilion: ₱3,000 per booking (the same Pavilion guests rent as a cottage).
// - Air-conditioned Function Hall: ₱12,000 for up to 50 guests or ₱20,000
//   for up to 100 guests, for 4 hours with all basic equipment. Each extra
//   hour is ₱1,000 (up to 50 guests) or ₱1,500 (up to 100 guests).
// - The group package gives a discount on venues: Bamboo Core 5%,
//   Bamboo Grand 10%, Bamboo Flex 15%.
// - Whole-property rental (Bamboo Flex only): ₱79,000, every venue and
//   amenity included, rooms not included.
// - One group per venue per day.

export const FUNCTION_HALL_ID = 'function-hall';
export const FUNCTION_HALL_CAPACITY = 100;
export const FUNCTION_HALL_BASE_HOURS = 4;
export const FUNCTION_HALL_MAX_HOURS = 12;
export const FUNCTION_HALL_RATES = [
  { maxGuests: 50, price: 12000, extraHour: 1000 },
  { maxGuests: FUNCTION_HALL_CAPACITY, price: 20000, extraHour: 1500 },
];

export const VENUES = [
  { id: FUNCTION_HALL_ID, name: 'Air-conditioned Function Hall', summary: `Up to ${FUNCTION_HALL_CAPACITY} guests · ${FUNCTION_HALL_BASE_HOURS} hours with all basic equipment` },
  { id: 'pavilion', name: 'Pavilion', price: 3000, summary: 'Per booking, whole day' },
  { id: 'ktv', name: 'KTV Room', price: 1000, summary: 'Per booking, whole day' },
];
export const VENUE_IDS = VENUES.map(venue => venue.id);

export const VENUE_DISCOUNT_PERCENT = { core: 5, grand: 10, flex: 15 };
export const WHOLE_PROPERTY_PRICE = 79000;

const round2 = value => Math.round(value * 100) / 100;

export function getFunctionHallRate(totalGuests) {
  const guests = Math.max(1, Math.floor(Number(totalGuests) || 0));
  return FUNCTION_HALL_RATES.find(rate => guests <= rate.maxGuests) || FUNCTION_HALL_RATES[FUNCTION_HALL_RATES.length - 1];
}

export function cleanHallHours(hours) {
  const value = Math.floor(Number(hours));
  if (!Number.isFinite(value)) return FUNCTION_HALL_BASE_HOURS;
  return Math.min(FUNCTION_HALL_MAX_HOURS, Math.max(FUNCTION_HALL_BASE_HOURS, value));
}

// The price of the venues a group picked.
// `venueIds`: picked venues; `hallHours`: function hall hours (4–12).
// Returns { items, total, discountPercent, wholeProperty } where each item is
// { venueId, label, price, discount, amount }.
export function getVenueQuote({ venueIds = [], hallHours, totalGuests, packageId, wholeProperty = false }) {
  if (wholeProperty) {
    return {
      wholeProperty: true,
      discountPercent: 0,
      items: [{
        venueId: 'whole-property',
        label: 'Whole-property rental · every venue and amenity (rooms not included)',
        price: WHOLE_PROPERTY_PRICE,
        discount: 0,
        amount: WHOLE_PROPERTY_PRICE,
      }],
      total: WHOLE_PROPERTY_PRICE,
    };
  }
  const discountPercent = VENUE_DISCOUNT_PERCENT[packageId] || 0;
  const picked = VENUES.filter(venue => venueIds.includes(venue.id));
  const items = picked.map(venue => {
    let price = venue.price;
    let label = venue.name;
    if (venue.id === FUNCTION_HALL_ID) {
      const rate = getFunctionHallRate(totalGuests);
      const hours = cleanHallHours(hallHours);
      const extra = hours - FUNCTION_HALL_BASE_HOURS;
      price = rate.price + extra * rate.extraHour;
      label = `${venue.name} · up to ${rate.maxGuests} guests · ${hours} hours`
        + (extra > 0 ? ` (${extra} extra × ₱${rate.extraHour.toLocaleString()})` : '');
    }
    const discount = round2(price * discountPercent / 100);
    return {
      venueId: venue.id,
      label: discountPercent ? `${label} · ${discountPercent}% group discount` : label,
      price,
      discount,
      amount: round2(price - discount),
    };
  });
  return {
    wholeProperty: false,
    discountPercent,
    items,
    total: round2(items.reduce((sum, item) => sum + item.amount, 0)),
  };
}

// The dates (YYYY-MM-DD) a booking uses its venues: the event date for a
// tour, or each night of an overnight stay.
export function venueDates(checkIn, checkOut, bookingType) {
  const start = String(checkIn || '').slice(0, 10);
  const end = String(checkOut || '').slice(0, 10) || start;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return [];
  if (bookingType === 'daytour' || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end <= start) return [start];
  const dates = [];
  for (let day = new Date(`${start}T00:00:00Z`); day.toISOString().slice(0, 10) < end; day.setUTCDate(day.getUTCDate() + 1)) {
    dates.push(day.toISOString().slice(0, 10));
    if (dates.length > 60) break;
  }
  return dates;
}

// Keys like "ktv:2026-12-20", stored on the booking so a clash can be found.
export function venueKeys(venueIds, dates) {
  return venueIds.flatMap(id => dates.map(date => `${id}:${date}`));
}

export function venueName(id) {
  return VENUES.find(venue => venue.id === id)?.name || 'That venue';
}

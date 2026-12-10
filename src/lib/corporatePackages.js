import { calculateBookingPrice, getResortNow, getSwimmingRate } from './bookingPricing';

// Group / corporate booking limits.
export const MIN_GROUP_GUESTS = 15;
export const MAX_GROUP_GUESTS = 250;
export const MAX_CORPORATE_STAY_NIGHTS = 24;
// Big groups must book at least a week ahead so the resort can inspect and
// prepare the areas.
export const GROUP_ADVANCE_DAYS = 7;

export const CORPORATE_PACKAGES = [
  { id: 'core', name: 'Bamboo Core', minGuests: 15, maxGuests: 29, bundleFee: 2000 },
  { id: 'grand', name: 'Bamboo Grand', minGuests: 30, maxGuests: 49, bundleFee: 2500 },
  { id: 'flex', name: 'Bamboo Flex', minGuests: 50, maxGuests: MAX_GROUP_GUESTS, bundleFee: 3000 },
];

export function formatCorporateGuestRange(tier) {
  return tier.maxGuests === MAX_GROUP_GUESTS
    ? `${tier.minGuests}+`
    : `${tier.minGuests}–${tier.maxGuests}`;
}

export const CORPORATE_MEAL_PLANS = [
  { id: 'none', label: 'No meals' },
  { id: 'plated', label: 'Plated meals' },
  { id: 'managed-buffet', label: 'Managed buffet' },
];

// Meal prices per guest. Meals are ordered at the resort for the guests who
// want them and added in Billing (see services.js).
export const GROUP_MEALS = { plated: 350, buffet: 1092 };

export const CORPORATE_TOUR_TIME_SLOTS = {
  day: { id: 'daytour', label: 'Day Tour · 8:00 AM – 5:00 PM', checkIn: '08:00', checkOut: '17:00' },
  night: { id: 'nighttour', label: 'Night Tour · 5:00 PM – 10:00 PM', checkIn: '17:00', checkOut: '22:00' },
};

export const CORPORATE_OVERNIGHT_TIME_SLOTS = [
  { id: 'morning', label: '11:00 AM – 8:00 AM', checkIn: '11:00', checkOut: '08:00' },
  { id: 'afternoon', label: '3:00 PM – 12:00 NN', checkIn: '15:00', checkOut: '12:00' },
  { id: 'evening', label: '7:00 PM – 4:00 PM', checkIn: '19:00', checkOut: '16:00' },
];

export const CORPORATE_FEATURE_ROWS = [
  {
    id: 'bundle-1',
    label: 'Free gifts: Bamboo Kits and Seeds (with rooms, day tour or 1 night)',
    tableTitle: 'Bundle 1 · Free gifts when you book rooms for a day tour or 1 night',
    details: ['Free Bamboo Kits', 'Free Bamboo Seeds', 'Rooms are paid separately'],
    eligiblePackages: ['grand', 'flex'],
    group: 'Stay bundle',
  },
  {
    id: 'bundle-2',
    label: 'Free gifts: Bamboo Kits, Seeds and Corner (with rooms, 2–3 nights)',
    tableTitle: 'Bundle 2 · Free gifts when you book rooms for 2 to 3 nights',
    details: ['Free Bamboo Kits', 'Free Bamboo Seeds', 'Free Bamboo Corner', 'Rooms are paid separately'],
    eligiblePackages: ['grand', 'flex'],
    group: 'Stay bundle',
  },
  {
    id: 'bundle-3',
    label: 'Free gifts and services: Kits, Seeds, Corner, Bamboo Care, a Wellness Representative and the newsletter (with rooms, 4+ nights)',
    tableTitle: 'Bundle 3 · Free gifts and services when you book rooms for 4 nights or more',
    details: [
      'Free Bamboo Kits',
      'Free Bamboo Seeds',
      'Free Bamboo Corner',
      'Bamboo Care, only for your group',
      'Your own Bamboo Wellness Representative',
      'One year of the resort’s newsletters and programs',
      'Rooms are paid separately',
    ],
    eligiblePackages: ['flex'],
    group: 'Stay bundle',
  },
  { id: 'whole-property', label: 'Whole property rental option', tableTitle: 'Whole property can be rented', details: ['₱79,000 · every venue and amenity included', 'Rooms are paid separately'], eligiblePackages: ['flex'], group: 'Resort access' },
  {
    id: 'function-hall',
    label: 'Function hall and other amenity discounts',
    tableTitle: 'Discounts on the use of function halls and other amenities',
    // Venue rates and discounts: see venueRentals.js.
    details: [
      'Air-conditioned Function Hall: ₱12,000 for up to 50 guests or ₱20,000 for up to 100 guests, 4 hours with all basic equipment (extra hours ₱1,000 or ₱1,500)',
      'Pavilion: ₱3,000 per booking',
      'KTV Room: ₱1,000 per booking',
      'Venue discount: Bamboo Core 5%, Bamboo Grand 10%, Bamboo Flex 15%',
      'Free to use: Dining Hall, gardens, barbecue areas, billiards / mini gym, playground and al fresco movies',
    ],
    eligiblePackages: CORPORATE_PACKAGES.map(({ id }) => id),
    group: 'Resort access',
  },
  // Earlier arrival or later departure is arranged with the resort when a
  // group asks; it is not listed as a package perk.
  { id: 'accommodation', label: 'Optional accommodation and meal packages', tableTitle: 'Optional accommodation package', details: ['Without meals', 'With plated meals', 'With managed buffet meals'], eligiblePackages: CORPORATE_PACKAGES.map(({ id }) => id), group: 'Resort access' },
];

// Nights in a group stay: check-out minus check-in. A day tour counts as 1.
// Returns 0 when the dates aren't valid yet.
export function getCorporateNights(bookingType, checkIn, checkOut) {
  if (bookingType === 'daytour') return 1;
  const pattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!pattern.test(String(checkIn)) || !pattern.test(String(checkOut))) return 0;
  const nights = Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86400000);
  return nights > 0 ? nights : 0;
}

export function getCorporateStayDurationError(checkIn, checkOut) {
  const nights = getCorporateNights('overnight', checkIn, checkOut);
  return nights > MAX_CORPORATE_STAY_NIGHTS
    ? `Big group overnight stays cannot exceed ${MAX_CORPORATE_STAY_NIGHTS} nights.`
    : '';
}

export function getCorporateScheduleHours({ checkIn, checkInTime, checkOut, checkOutTime }) {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!datePattern.test(String(checkIn)) || !datePattern.test(String(checkOut))
    || !timePattern.test(String(checkInTime)) || !timePattern.test(String(checkOutTime))) return null;
  const toTimestamp = (date, time) => {
    const [year, month, day] = date.split('-').map(Number);
    const [hours, minutes] = time.split(':').map(Number);
    const timestamp = Date.UTC(year, month - 1, day, hours, minutes);
    return new Date(timestamp).toISOString().slice(0, 10) === date ? timestamp : NaN;
  };
  const start = toTimestamp(checkIn, checkInTime);
  const end = toTimestamp(checkOut, checkOutTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return (end - start) / 3600000;
}

export function getCorporateExtraHours({ bookingType, checkIn, checkOut, checkInTime, checkOutTime }) {
  if (bookingType !== 'overnight') return 0;
  const nights = getCorporateNights(bookingType, checkIn, checkOut);
  const totalHours = getCorporateScheduleHours({ checkIn, checkOut, checkInTime, checkOutTime });
  if (nights < 1 || totalHours === null) return 0;
  const standardHours = 21 + (nights - 1) * 24;
  return Math.max(0, totalHours - standardHours);
}

export function getCorporateRoomExtensionFee(baseRoomTotal, extraHours) {
  const base = Number(baseRoomTotal);
  const hours = Number(extraHours);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(hours) || hours <= 0) return 0;
  return Math.round(base * 0.1 * hours * 100) / 100;
}

// The tier price is a one-time fee for the whole group, regardless of guests
// or nights. The per-guest average is used only to compare with agency per diem.
// The package a group of this size fits, plus every bigger one: a group may
// pick a bigger package (paying its fee for its bundles and perks), never a
// smaller one.
export function getAllowedCorporatePackages(totalGuests) {
  if (!Number.isSafeInteger(totalGuests) || totalGuests < MIN_GROUP_GUESTS || totalGuests > MAX_GROUP_GUESTS) return [];
  const fitIndex = CORPORATE_PACKAGES.findIndex(({ minGuests, maxGuests }) =>
    totalGuests >= minGuests && (maxGuests === null || totalGuests <= maxGuests));
  return fitIndex < 0 ? [] : CORPORATE_PACKAGES.slice(fitIndex);
}

// `packageId`: the package the group picked (optional). Ignored when it is
// smaller than the group's size allows; then the fitting package is used.
export function getCorporatePackage(totalGuests, nights = 1, packageId = '') {
  const allowed = getAllowedCorporatePackages(totalGuests);
  if (!allowed.length) return null;
  const tier = allowed.find(item => item.id === packageId) || allowed[0];
  const stayNights = Number.isInteger(nights) && nights > 0 ? nights : 1;
  return {
    ...tier,
    upgraded: tier.id !== allowed[0].id,
    fittingPackageId: allowed[0].id,
    nights: stayNights,
    averagePerGuestPerNight: tier.bundleFee / (totalGuests * stayNights),
    totalAmount: tier.bundleFee,
  };
}

// Charge a selected corporate room at its own room rate, not as part of the
// flat group package. One guest is enough to apply the room's base rate.
export function getCorporateRoomCharge(room, { bookingType, nights, season, tourPeriod = 'day' }) {
  return calculateBookingPrice({
    room,
    bookingType: bookingType === 'daytour' ? 'daytour' : 'overnight',
    nights,
    adults: 1,
    children: 0,
    tourPeriod: tourPeriod === 'night' ? 'night' : 'day',
    season,
  }).subtotalAmount;
}

// Stay bundles (1–3) are for groups that book rooms; the bundle depends on
// how long they stay (a day tour counts as one), not on how many rooms.
export const STAY_BUNDLE_IDS = ['bundle-1', 'bundle-2', 'bundle-3'];

export function isCorporateFeatureIncluded(packageId, nights, featureId, { hasRooms = false } = {}) {
  if (!CORPORATE_PACKAGES.some(tier => tier.id === packageId)) return false;
  const duration = Number.isInteger(nights) && nights > 0 ? nights : 1;
  if (STAY_BUNDLE_IDS.includes(featureId) && !hasRooms) return false;

  // One night uses Bundle 1; Bundle 2 starts at two nights to avoid overlapping
  // the one-night/day-tour perk, while the comparison table lists both options.
  if (featureId === 'bundle-1') return duration === 1 && isCorporateFeatureOffered(packageId, featureId);
  if (featureId === 'bundle-2') return duration >= 2 && duration <= 3 && isCorporateFeatureOffered(packageId, featureId);
  if (featureId === 'bundle-3') return duration >= 4 && isCorporateFeatureOffered(packageId, featureId);
  if (featureId === 'whole-property') return isCorporateFeatureOffered(packageId, featureId);
  if (['function-hall', 'accommodation'].includes(featureId)) return true;
  return false;
}

export function isCorporateFeatureOffered(packageId, featureId) {
  const feature = CORPORATE_FEATURE_ROWS.find(row => row.id === featureId);
  return Boolean(feature && feature.eligiblePackages.includes(packageId));
}

// Error message for a group size outside 15–250 guests, or ''.
export function getGroupGuestError(totalGuests) {
  if (!Number.isSafeInteger(totalGuests) || totalGuests < MIN_GROUP_GUESTS) {
    return `Group bookings start at ${MIN_GROUP_GUESTS} guests. For smaller groups, book rooms individually.`;
  }
  if (totalGuests > MAX_GROUP_GUESTS) {
    return `Group bookings can have up to ${MAX_GROUP_GUESTS} guests. For larger events, please contact the resort.`;
  }
  return '';
}

// The earliest check-in date (YYYY-MM-DD) a group can book today, in
// Philippine time.
export function getEarliestGroupDate(now = new Date()) {
  const date = new Date(`${getResortNow(now).dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + GROUP_ADVANCE_DAYS);
  return date.toISOString().slice(0, 10);
}

// "November 3, 2026" for a YYYY-MM-DD date.
export function formatLongDate(dateKey) {
  return new Date(`${dateKey}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// Error message when a group check-in is less than a week away, or ''.
export function getGroupAdvanceNoticeError(checkIn, now = new Date()) {
  const earliest = getEarliestGroupDate(now);
  if (typeof checkIn === 'string' && checkIn >= earliest) return '';
  return `Group and corporate bookings must be made at least ${GROUP_ADVANCE_DAYS} days before check-in, so the resort can inspect and prepare the areas. The earliest date you can book is ${formatLongDate(earliest)}.`;
}

// ── Entrance for group guests without a room ──
// The package fee is a flat group fee. Rooms include the entrance for the
// guests they sleep; every other guest pays the swimming entrance once
// (day tour rate, or the night rate for a night tour). It is a charge line
// on the booking, like room charges, recalculated when rooms change.
export const GROUP_ENTRANCE_KIND = 'group-entrance';

export function getGroupEntrance({ totalGuests, roomCapacity = 0, bookingType = 'overnight', tourPeriod = 'day' }) {
  const guests = Math.max(0, Math.floor(Number(totalGuests) || 0) - Math.max(0, Math.floor(Number(roomCapacity) || 0)));
  const rate = getSwimmingRate(bookingType === 'daytour' && tourPeriod === 'night' ? 'night' : 'day').adult;
  return { guests, rate, amount: guests * rate };
}

// The charge line for it, or null when every guest has a room.
export function groupEntranceItem(entrance, addedAt = new Date().toISOString()) {
  if (!entrance || entrance.amount <= 0) return null;
  return {
    id: GROUP_ENTRANCE_KIND,
    kind: GROUP_ENTRANCE_KIND,
    description: `Entrance · ${entrance.guests} guest${entrance.guests === 1 ? '' : 's'} without a room × ₱${entrance.rate.toLocaleString()}`,
    amount: entrance.amount,
    addedAt,
  };
}

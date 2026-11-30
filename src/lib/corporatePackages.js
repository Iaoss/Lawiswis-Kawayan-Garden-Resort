import { calculateBookingPrice, getResortNow } from './bookingPricing';

// Group / corporate booking limits.
export const MIN_GROUP_GUESTS = 15;
export const MAX_GROUP_GUESTS = 250;
export const MAX_CORPORATE_STAY_NIGHTS = 24;
// Big groups must book at least a week ahead so the resort can inspect and
// prepare the areas.
export const GROUP_ADVANCE_DAYS = 7;

export const CORPORATE_PACKAGES = [
  { id: 'core', name: 'Bamboo Core', minGuests: 15, maxGuests: 29, ratePerGuest: 2000 },
  { id: 'grand', name: 'Bamboo Grand', minGuests: 30, maxGuests: 49, ratePerGuest: 2500 },
  { id: 'flex', name: 'Bamboo Flex', minGuests: 50, maxGuests: MAX_GROUP_GUESTS, ratePerGuest: 3000 },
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

export const CORPORATE_FEATURE_ROWS = [
  {
    id: 'bundle-1',
    label: 'One room night or day tour: Bamboo Kits',
    tableTitle: 'Bundle 1: One (1) Room Night or Day Tour',
    details: ['With FREE Bamboo Kits', 'With FREE Bamboo Seeds'],
    eligiblePackages: ['grand', 'flex'],
    group: 'Stay bundle',
  },
  {
    id: 'bundle-2',
    label: '2–3 room nights: Bamboo Kits, Seeds, and Corner',
    tableTitle: 'Bundle 2: Two (2) to Three (3) Room Nights',
    details: ['With FREE Bamboo Kits', 'With FREE Bamboo Seeds', 'With FREE Bamboo Corner'],
    eligiblePackages: ['grand', 'flex'],
    group: 'Stay bundle',
  },
  {
    id: 'bundle-3',
    label: '4+ room nights: Kits, Seeds, Corner, Bamboo Care, Wellness Representative, and newsletter subscription',
    tableTitle: 'Bundle 3: Four (4) and above Room Nights',
    details: [
      'With FREE Bamboo Kits',
      'With FREE Bamboo Seeds',
      'With FREE Bamboo Corner',
      'Exclusive Bamboo Care',
      'Exclusive Bamboo Wellness Representative',
      'Annual subscription to Lawiswis Kawayan Garden Resort and Spa newsletters and programs',
    ],
    eligiblePackages: ['flex'],
    group: 'Stay bundle',
  },
  { id: 'whole-property', label: 'Whole property rental option', tableTitle: 'Whole property can be rented', eligiblePackages: ['flex'], group: 'Resort access' },
  { id: 'function-hall', label: 'Function hall and other amenity discounts', tableTitle: 'Discounts on the use of function halls and other amenities', eligiblePackages: CORPORATE_PACKAGES.map(({ id }) => id), group: 'Resort access' },
  { id: 'flexible-times', label: 'Flexible check-in / check-out', tableTitle: 'Flexible check-in/check-out time', eligiblePackages: CORPORATE_PACKAGES.map(({ id }) => id), group: 'Resort access' },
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

// Group price: guests × rate per guest × nights (a day tour is 1).
export function getCorporatePackage(totalGuests, nights = 1) {
  if (!Number.isSafeInteger(totalGuests) || totalGuests < MIN_GROUP_GUESTS || totalGuests > MAX_GROUP_GUESTS) return null;
  const tier = CORPORATE_PACKAGES.find(({ minGuests, maxGuests }) =>
    totalGuests >= minGuests && (maxGuests === null || totalGuests <= maxGuests));
  if (!tier) return null;
  const stayNights = Number.isInteger(nights) && nights > 0 ? nights : 1;
  return {
    ...tier,
    nights: stayNights,
    perNightAmount: totalGuests * tier.ratePerGuest,
    totalAmount: totalGuests * tier.ratePerGuest * stayNights,
  };
}

// Charge a selected corporate room at its own room rate, not as part of the
// per-guest group package. One guest is enough to apply the room's base rate.
export function getCorporateRoomCharge(room, { bookingType, nights, season }) {
  return calculateBookingPrice({
    room,
    bookingType: bookingType === 'daytour' ? 'daytour' : 'overnight',
    nights,
    adults: 1,
    children: 0,
    tourPeriod: 'day',
    season,
  }).subtotalAmount;
}

export function isCorporateFeatureIncluded(packageId, nights, featureId) {
  if (!CORPORATE_PACKAGES.some(tier => tier.id === packageId)) return false;
  const duration = Number.isInteger(nights) && nights > 0 ? nights : 1;

  // One night uses Bundle 1; Bundle 2 starts at two nights to avoid overlapping
  // the one-night/day-tour perk, while the comparison table lists both options.
  if (featureId === 'bundle-1') return duration === 1 && isCorporateFeatureOffered(packageId, featureId);
  if (featureId === 'bundle-2') return duration >= 2 && duration <= 3 && isCorporateFeatureOffered(packageId, featureId);
  if (featureId === 'bundle-3') return duration >= 4 && isCorporateFeatureOffered(packageId, featureId);
  if (featureId === 'whole-property') return isCorporateFeatureOffered(packageId, featureId);
  if (['function-hall', 'flexible-times', 'accommodation'].includes(featureId)) return true;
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

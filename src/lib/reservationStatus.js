import { serverNow } from './serverClock';
import { bookedCheckInTime, bookedCheckOutTime } from './bookedTimes';
import { canStayOnAgencyCredit, isAgencyBilled } from './agencyBilling';

// Shared reservation status, overstay and analytics helpers.
// Used by the staff pages and by the server (apiHandlers/reservation-status.js),
// so both sides agree on what counts as an overstay.
//
// All times are Philippine time (UTC+8, no daylight saving), because the
// server runs in UTC and staff browsers may not.

export const RESERVATION_STATUSES = ['pending', 'confirmed', 'checked-in', 'checked-out', 'cancelled'];

// A booking moves through these in order, one step at a time.
export const STATUS_FLOW = ['pending', 'confirmed', 'checked-in', 'checked-out'];
const STATUS_LABELS = { pending: 'Pending', confirmed: 'Confirmed', 'checked-in': 'Checked in', 'checked-out': 'Checked out', cancelled: 'Cancelled' };

// Returns why a status change isn't allowed, or '' when it is.
// Rules (enforced on the server and shown in the stepper):
//   - forward only, one step at a time, no skipping
//     (Pending → Confirmed → Checked in → Checked out);
//   - statuses never go backwards (no undo);
//   - any booking can be cancelled except a finished (checked-out) stay,
//     and a cancelled booking stays cancelled.
// Unrecognised old statuses can move anywhere, so they can be fixed.
// A guest can only be checked in from their check-in date (Philippine
// time). Early arrivals on the day itself are fine.
export function getEarlyCheckInError(reservation, now = new Date()) {
  const checkIn = typeof reservation?.checkIn === 'string' ? reservation.checkIn.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) return '';
  if (checkIn <= manilaDateKey(now)) return '';
  const [y, m, d] = checkIn.split('-').map(Number);
  const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `This booking starts on ${label}. The guest can only be checked in from that day.`;
}

// Guests pay in full before they enter the resort, so check-in needs a zero
// balance. Returns the reason check-in is blocked, or ''.
export function getCheckInPaymentError(reservation) {
  // Government groups billed to their agency pay after the event, once the
  // Purchase Order is on file.
  if (canStayOnAgencyCredit(reservation)) return '';
  if (isAgencyBilled(reservation)) return 'This group is billed to its agency. Save the agency’s Purchase Order (PO) number in Billing first.';
  const owed = Math.round(getOutstandingBalance(reservation) * 100) / 100;
  if (owed <= 0) return '';
  return `The guest still owes ₱${owed.toLocaleString()}. Record the full payment in Billing first; the booking is checked in automatically once the balance is ₱0.`;
}

// True when a fully paid booking can be checked in today: it's pending or
// confirmed and today (Philippine time) falls within its stay.
// How long before the booked check-in time a fully paid guest is checked in
// automatically. Earlier than that (e.g. paying at midnight for an 8 AM day
// tour) the booking is only confirmed, and staff check the guest in on arrival.
export const AUTO_CHECK_IN_EARLY_MINUTES = 120;

// "8:00 AM" → 480. Returns null when there is no clock time.
export function clockMinutes(label) {
  const match = /(\d{1,2}):(\d{2})\s*([AP])\.?\s*M/i.exec(String(label || ''));
  if (!match) return null;
  const hours = Number(match[1]) % 12 + (match[3].toUpperCase() === 'P' ? 12 : 0);
  return hours * 60 + Number(match[2]);
}

function manilaMinutes(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(part => [part.type, part.value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
}

export function canAutoCheckIn(reservation, now = new Date()) {
  if (!['pending', 'confirmed'].includes(String(reservation?.status || '').toLowerCase())) return false;
  if (hasOutstandingBalance(reservation)) return false;
  const today = manilaDateKey(now);
  const checkIn = String(reservation?.checkIn || '').slice(0, 10);
  const checkOut = String(reservation?.checkOut || checkIn).slice(0, 10);
  if (!(Boolean(checkIn) && checkIn <= today && (checkOut >= today || checkOut === checkIn))) return false;
  // On the arrival day, not before the booked check-in time (less a little).
  if (checkIn === today) {
    const start = clockMinutes(bookedCheckInTime(reservation));
    if (start !== null && manilaMinutes(now) < start - AUTO_CHECK_IN_EARLY_MINUTES) return false;
  }
  return true;
}

// A confirmed booking that's fully paid (e.g. paid online) and arrives
// today: staff only need to check the guest in when they come.
export function isReadyToCheckIn(reservation, now = new Date()) {
  if (String(reservation?.status || '').toLowerCase() !== 'confirmed') return false;
  if (hasOutstandingBalance(reservation) || !(Number(reservation?.totalAmount) > 0)) return false;
  const today = manilaDateKey(now);
  const checkIn = String(reservation?.checkIn || '').slice(0, 10);
  const checkOut = String(reservation?.checkOut || checkIn).slice(0, 10);
  return Boolean(checkIn) && checkIn <= today && (checkOut > today || checkOut === checkIn);
}

export function getStatusTransitionError(from, to) {
  if (from === to) return '';
  if (!RESERVATION_STATUSES.includes(to)) return 'Choose a valid reservation status.';
  if (from === 'cancelled') return 'Cancelled bookings can’t be reopened. Make a new booking instead.';
  if (to === 'cancelled') return from === 'checked-out' ? 'A finished stay can’t be cancelled.' : '';
  const fromIndex = STATUS_FLOW.indexOf(from);
  const toIndex = STATUS_FLOW.indexOf(to);
  if (fromIndex === -1) return '';
  if (toIndex < fromIndex) return 'Statuses can’t go backwards.';
  if (toIndex === fromIndex + 1) return '';
  return `Steps can't be skipped. Move this booking to ${STATUS_LABELS[STATUS_FLOW[fromIndex + 1]]} first.`;
}

// Minutes after the scheduled check-out before a guest counts as overstaying.
export const OVERSTAY_GRACE_MINUTES = 0;
// Used when a reservation has no check-out time saved.
export const DEFAULT_CHECKOUT_TIME = '12:00 PM';
// Largest single late check-out charge staff can add, as a typo guard.
export const MAX_LATE_FEE = 100000;

const MANILA_OFFSET_HOURS = 8;
const DAY_MS = 86400000;

// Reads the first "h:mm AM/PM" in a saved time such as "10:00 PM / 12:00 MN".
function parseClock(value, fallback = DEFAULT_CHECKOUT_TIME) {
  const pattern = /(\d{1,2}):(\d{2})\s*(AM|PM)/i;
  const match = pattern.exec(value || '') || pattern.exec(fallback);
  let hours = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hours += 12;
  return { hours, minutes: Number(match[2]) };
}

// Scheduled check-out moment (ms since epoch), or null if the date is missing.
// A late check-out staff agreed to (lateCheckoutUntil) moves it later.
export function getScheduledCheckOutMs(reservation) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(reservation?.checkOut || '');
  if (!match) return null;
  const { hours, minutes } = parseClock(bookedCheckOutTime(reservation));
  const booked = Date.UTC(+match[1], +match[2] - 1, +match[3], hours - MANILA_OFFSET_HOURS, minutes);
  const extended = Number(reservation.lateCheckoutUntil);
  return Number.isFinite(extended) && extended > booked ? extended : booked;
}

// Longest late check-out staff can give in one go. The resort sets no limit
// as long as nobody has the room booked next (checked when extending); this
// only keeps a typo from adding days.
export const MAX_LATE_CHECKOUT_HOURS = 24;
// How early a checked-in guest shows as "due to check out".
export const CHECKOUT_DUE_WINDOW_MINUTES = 120;

// A checked-in guest whose check-out time is coming up within the window
// (not yet past it; past it is an overstay). Returns { dueMs, minutesLeft } or null.
export function getCheckoutDue(reservation, now = new Date(), windowMinutes = CHECKOUT_DUE_WINDOW_MINUTES) {
  if (reservation?.status !== 'checked-in') return null;
  const dueMs = getScheduledCheckOutMs(reservation);
  if (dueMs === null) return null;
  const minutesLeft = Math.ceil((dueMs - now.getTime()) / 60000);
  if (minutesLeft <= 0 || minutesLeft > windowMinutes) return null;
  return { dueMs, minutesLeft };
}

// "12:30 PM" in Philippine time.
export function formatManilaTime(ms) {
  return new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });
}

export function formatDuration(ms) {
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${totalMinutes % 60}m`;
  return `${totalMinutes}m`;
}

// A checked-in guest past their scheduled check-out. Returns null otherwise.
export function getOverstay(reservation, now = new Date()) {
  if (reservation?.status !== 'checked-in') return null;
  const end = getScheduledCheckOutMs(reservation);
  if (end === null) return null;
  const ms = now.getTime() - end - OVERSTAY_GRACE_MINUTES * 60000;
  return ms > 0 ? { ms, minutes: Math.floor(ms / 60000), label: formatDuration(ms) } : null;
}

// Overstay without notice: a checked-in guest still at the resort after
// check-out (and after any late check-out staff agreed to) without telling
// the front desk pays 10% of the room rate, once per stay. A short grace
// period covers the time it takes to process the check-out.
export const UNANNOUNCED_OVERSTAY_RATE = 0.1;
export const UNANNOUNCED_OVERSTAY_GRACE_MINUTES = 30;

const stayUnitsOf = reservation => {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(reservation?.checkIn || ''));
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(reservation?.checkOut || ''));
  if (!a || !b) return 1;
  const days = Math.round((Date.UTC(+b[1], +b[2] - 1, +b[3]) - Date.UTC(+a[1], +a[2] - 1, +a[3])) / DAY_MS);
  return Math.max(1, days);
};

// The room rate the 10% is taken from: the booked nightly / tour rate, or
// for bookings without one (group packages) the total per night.
export function overstayBaseRate(reservation) {
  const base = Number(reservation?.baseRate);
  if (Number.isFinite(base) && base > 0) return base;
  return Math.round((Number(reservation?.totalAmount || 0) / stayUnitsOf(reservation)) * 100) / 100;
}

export const HOURLY_EXTENSION_RATE = 0.1;

// Null means the recorded rate or hours cannot be used to calculate a charge.
// The rate is the booked room rate, or for a group package (which has no
// room rate) the package price per night. A room booking without its rate
// gets no fee, so staff check the booking first.
export function getHourlyExtensionFee(reservation, hours) {
  const rate = reservation?.type === 'corporate' ? overstayBaseRate(reservation) : Number(reservation?.baseRate);
  const count = Number(hours);
  if (!Number.isFinite(rate) || rate <= 0 || !Number.isInteger(count) || count < 1 || count > MAX_LATE_CHECKOUT_HOURS) return null;
  const fee = Math.round(rate * HOURLY_EXTENSION_RATE * count * 100) / 100;
  return fee > 0 && fee <= MAX_LATE_FEE ? fee : null;
}

// Returns { amount, roomRate, overstay } when the charge is due, else null.
export function getUnannouncedOverstayCharge(reservation, now = new Date()) {
  if (reservation?.overstayPenalty) return null; // already charged
  const overstay = getOverstay(reservation, now);
  if (!overstay || overstay.minutes < UNANNOUNCED_OVERSTAY_GRACE_MINUTES) return null;
  const roomRate = overstayBaseRate(reservation);
  const amount = Math.round(roomRate * UNANNOUNCED_OVERSTAY_RATE * 100) / 100;
  return amount > 0 ? { amount, roomRate, overstay } : null;
}

export function getLateFeeTotal(reservation) {
  return Number(reservation?.lateCheckoutChargeTotal || 0);
}

// True for stays that ran past check-out: flagged by staff, checked out late,
// or charged a late check-out fee. Older bookings have none of these fields.
export function hadOverstay(reservation) {
  return Boolean(reservation?.overstay?.flaggedAt)
    || Number(reservation?.overstayMinutes || 0) > 0
    || getLateFeeTotal(reservation) > 0;
}

export function getOutstandingBalance(reservation) {
  return Number(reservation?.totalAmount || 0)
    + Number(reservation?.extraCharges || 0)
    - Number(reservation?.amountPaid || 0);
}

export function hasOutstandingBalance(reservation) {
  return Math.round(getOutstandingBalance(reservation) * 100) > 0;
}

// Money the guest must settle before checking out. An agency group with a
// PO leaves with the bill open ("Due from agency").
export function mustPayBeforeCheckout(reservation) {
  return hasOutstandingBalance(reservation) && !canStayOnAgencyCredit(reservation);
}

// ── Analytics ──────────────────────────────────────────────────────────────

// Today's date in Philippine time, as YYYY-MM-DD.
export function manilaDateKey(now = new Date(serverNow())) {
  return new Date(now.getTime() + MANILA_OFFSET_HOURS * 3600000).toISOString().slice(0, 10);
}

function shiftDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const daysBetween = (fromKey, toKey) =>
  Math.round((new Date(`${toKey}T00:00:00Z`) - new Date(`${fromKey}T00:00:00Z`)) / DAY_MS) + 1;

export const ANALYTICS_PERIODS = [
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: '365', label: 'Last 12 months', days: 365 },
  { id: 'all', label: 'All time', days: null },
];

const checkInKey = reservation => (typeof reservation?.checkIn === 'string' ? reservation.checkIn.slice(0, 10) : '');
const checkOutKey = reservation => (typeof reservation?.checkOut === 'string' ? reservation.checkOut.slice(0, 10) : '');
const isCounted = reservation => reservation?.status !== 'cancelled' && /^\d{4}-\d{2}-\d{2}$/.test(checkInKey(reservation));

// Date range (inclusive) for a period, ending today. "All time" starts at the
// earliest check-in on record.
export function getPeriodRange(reservations, periodId, now = new Date()) {
  const to = manilaDateKey(now);
  const period = ANALYTICS_PERIODS.find(item => item.id === periodId) || ANALYTICS_PERIODS[0];
  if (period.days) return { from: shiftDateKey(to, -(period.days - 1)), to };
  const earliest = reservations.filter(isCounted).map(checkInKey).filter(key => key <= to).sort()[0];
  return { from: earliest || to, to };
}

// Average reservations per day / week / month, by check-in date, within the
// period. Cancelled bookings are not counted.
export function getReservationAverages(reservations, range) {
  const count = reservations.filter(r => isCounted(r) && checkInKey(r) >= range.from && checkInKey(r) <= range.to).length;
  const days = Math.max(1, daysBetween(range.from, range.to));
  return {
    count,
    days,
    perDay: count / days,
    perWeek: count / (days / 7),
    perMonth: count / (days / (365.25 / 12)),
  };
}

// Average reservations per month in each quarter, across every year on record.
export function getQuarterlyBreakdown(reservations, now = new Date()) {
  const today = manilaDateKey(now);
  const counted = reservations.filter(r => isCounted(r) && checkInKey(r) <= today);
  const quarters = [
    { id: 'Q1', label: 'Jan–Mar', months: [1, 2, 3] },
    { id: 'Q2', label: 'Apr–Jun', months: [4, 5, 6] },
    { id: 'Q3', label: 'Jul–Sep', months: [7, 8, 9] },
    { id: 'Q4', label: 'Oct–Dec', months: [10, 11, 12] },
  ];
  // Months of history each quarter covers, so a quarter seen once isn't
  // compared against one seen three times.
  const monthsSeen = new Set();
  if (counted.length) {
    const first = counted.map(checkInKey).sort()[0];
    let year = Number(first.slice(0, 4));
    let month = Number(first.slice(5, 7));
    const endYear = Number(today.slice(0, 4));
    const endMonth = Number(today.slice(5, 7));
    while (year < endYear || (year === endYear && month <= endMonth)) {
      monthsSeen.add(`${year}-${month}`);
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
  }
  const rows = quarters.map(quarter => {
    const count = counted.filter(r => quarter.months.includes(Number(checkInKey(r).slice(5, 7)))).length;
    const months = [...monthsSeen].filter(key => quarter.months.includes(Number(key.split('-')[1]))).length;
    return { ...quarter, count, months, perMonth: months ? count / months : 0 };
  });
  const busiest = Math.max(...rows.map(row => row.perMonth));
  return rows.map(row => ({ ...row, peak: busiest > 0 && row.perMonth === busiest }));
}

// Overstay figures: guests overstaying right now, plus stays in the period
// (by check-out date) that overstayed, and late check-out charges added.
export function getOverstayStats(reservations, range, now = new Date()) {
  const active = reservations.filter(r => getOverstay(r, now));
  const inPeriod = reservations.filter(r => {
    const key = checkOutKey(r);
    return r.status !== 'cancelled' && key >= range.from && key <= range.to;
  });
  const completed = inPeriod.filter(r => r.status === 'checked-out' || hadOverstay(r));
  const overstayed = inPeriod.filter(hadOverstay);
  return {
    activeCount: active.length,
    historicalCount: overstayed.length,
    rate: completed.length ? overstayed.length / completed.length : 0,
    lateFeeTotal: inPeriod.reduce((total, r) => total + getLateFeeTotal(r), 0),
  };
}

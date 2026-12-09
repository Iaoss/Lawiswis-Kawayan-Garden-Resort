// The crowd level shown on the guest website (/api/occupancy).
//
// Without dates it is the live count: people at the resort today (Manila
// date). With the guest's dates it is the busiest date of that stay.
import { peopleOnDate, RESORT_MAX_GUESTS } from './resortCapacity';

const MANILA_OFFSET_MS = 8 * 3600000;

// Today's date in the Philippines (YYYY-MM-DD), whatever the server's zone.
export const manilaToday = (now = Date.now()) => new Date(now + MANILA_OFFSET_MS).toISOString().slice(0, 10);

const shortDate = key => new Date(`${key}T00:00:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
const guestsWord = n => `${n} guest${n === 1 ? '' : 's'}`;

export function crowdFromGuestCount(guestCount, { busiestDate = '', max = RESORT_MAX_GUESTS, today = false } = {}) {
  const base = { guestCount, max, remaining: Math.max(0, max - guestCount), busiestDate, today };
  const when = today ? ' today' : '';
  const on = today ? ' today' : (busiestDate ? ` on ${shortDate(busiestDate)}` : '');
  if (guestCount >= max) {
    return { ...base, level: 'full', full: true, message: `⛔ Fully booked${on}: the resort has reached its ${max}-guest limit. Please choose another date.` };
  }
  if (guestCount <= Math.round(max * 0.4)) {
    return { ...base, level: 'low', message: `🟢 Low Crowd — ${guestCount ? `~${guestsWord(guestCount)}` : 'No guests'} booked${when}. Ideal for a quiet stay.` };
  }
  if (guestCount <= Math.round(max * 0.8)) {
    return { ...base, level: 'moderate', message: `🟡 Moderate Activity — ~${guestsWord(guestCount)} booked${when}.` };
  }
  return { ...base, level: 'busy', message: `🔴 High Occupancy — ~${guestCount} of ${max} guests booked${on}. Only ${max - guestCount} places left.` };
}

// Live crowd (no dates) or the busiest date of startDate..endDate.
export function getCrowd(reservations, { startDate, endDate, now = Date.now(), max = RESORT_MAX_GUESTS } = {}) {
  if (!startDate || !endDate) {
    const date = manilaToday(now);
    const { peak } = peopleOnDate(reservations, date, { max, now });
    return crowdFromGuestCount(peak, { busiestDate: date, max, today: true });
  }
  let guestCount = 0;
  let busiestDate = '';
  for (let day = new Date(`${startDate}T00:00:00Z`), n = 0; day.toISOString().slice(0, 10) <= endDate && n < 62; day.setUTCDate(day.getUTCDate() + 1), n += 1) {
    const key = day.toISOString().slice(0, 10);
    const { peak } = peopleOnDate(reservations, key, { max, now });
    if (peak > guestCount) { guestCount = peak; busiestDate = key; }
  }
  return crowdFromGuestCount(guestCount, { busiestDate, max });
}

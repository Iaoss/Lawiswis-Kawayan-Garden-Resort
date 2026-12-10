// Server check that a group's venues are free (one group per venue per day).
import { adminDb } from './firebaseAdmin';
import { holdsRoom } from '../src/lib/unpaidBookings';
import { venueDates, venueKeys, venueName } from '../src/lib/venueRentals';
import { getCottageAvailabilityFor } from './cottageStock';

const longDay = date => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

// Returns '' when every venue is free on those dates, else a message.
export async function findVenueClash({ venueIds, checkIn, checkOut, bookingType, ignoreId = '' }) {
  if (!venueIds.length) return '';
  const dates = venueDates(checkIn, checkOut, bookingType);
  const keys = venueKeys(venueIds, dates);
  for (let start = 0; start < keys.length; start += 30) {
    const chunk = keys.slice(start, start + 30);
    const snap = await adminDb.collection('reservations').where('venueKeys', 'array-contains-any', chunk).get();
    for (const doc of snap.docs) {
      if (doc.id === ignoreId || !holdsRoom(doc.data())) continue;
      const clash = (doc.data().venueKeys || []).find(key => chunk.includes(key));
      if (clash) {
        const [id, date] = clash.split(':');
        return `The ${venueName(id)} is already booked by another group on ${longDay(date)}. Choose another date or venue.`;
      }
    }
  }
  // The Pavilion is also rented to guests as a cottage.
  if (venueIds.includes('pavilion')) {
    for (const date of dates) {
      const availability = await getCottageAvailabilityFor(date, 'both', { ignoreId });
      if (availability.pavilion && availability.pavilion.left === 0) {
        return `The Pavilion is already booked on ${longDay(date)}. Choose another date or venue.`;
      }
    }
  }
  return '';
}

import { adminDb } from '../lib/firebaseAdmin';
import { getDateOccupancy } from '../src/lib/dateOccupancy';
import { loadActiveReservations } from '../lib/activeReservations';
import { getCrowdedDates, peopleOnDate, RESORT_MAX_GUESTS } from '../src/lib/resortCapacity';
import { getCrowd, manilaToday } from '../src/lib/crowdLevel';

const asDateKey = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? '' : value;
};

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!adminDb) return res.status(503).json({ error: 'Occupancy information is unavailable.' });

  try {
    // ?date=YYYY-MM-DD → bookings and guests already on that date, per slot.
    // Only counts are returned, never guest details.
    const queryDate = Array.isArray(req.query.date) ? req.query.date[0] : req.query.date;
    if (queryDate !== undefined) {
      const date = asDateKey(queryDate);
      if (!date) return res.status(400).json({ error: 'Provide a valid date.' });
      // Bookings that can still be at the resort (not cancelled or checked out).
      const active = await loadActiveReservations();
      res.setHeader('Cache-Control', 'no-store');
      // capacity: people at the busiest moment of the day, out of 250.
      return res.status(200).json({ ...getDateOccupancy(active, date), capacity: peopleOnDate(active, date) });
    }

    // ?alerts=1 → upcoming dates (next 60 days) that are full or nearly full,
    // for staff alerts. Counts only.
    if (req.query.alerts !== undefined) {
      const active = await loadActiveReservations();
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
      return res.status(200).json({ max: RESORT_MAX_GUESTS, dates: getCrowdedDates(active, { from: manilaToday() }) });
    }
 
    // No dates → the live count: people at the resort today (Manila date).
    // With the guest's dates → the busiest date of that stay.
    const queryStart = Array.isArray(req.query.startDate) ? req.query.startDate[0] : req.query.startDate;
    const queryEnd = Array.isArray(req.query.endDate) ? req.query.endDate[0] : req.query.endDate;
    const ranged = Boolean(queryStart && queryEnd);
    const startDate = ranged ? asDateKey(queryStart) : '';
    const endDate = ranged ? asDateKey(queryEnd) : '';
    if (ranged && (!startDate || !endDate || endDate < startDate)) {
      return res.status(400).json({ error: 'Provide a valid date range.' });
    }

    const reservations = await loadActiveReservations();
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    return res.status(200).json(getCrowd(reservations, { startDate, endDate }));
  } catch (error) {
    console.error('occupancy error:', error);
    return res.status(500).json({ error: 'Could not compute occupancy.' });
  }
}

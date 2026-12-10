import { findVenueClash } from '../../lib/venueStock';

const docs = [];
jest.mock('../../lib/firebaseAdmin', () => ({
  adminDb: {
    collection: () => ({
      where: (field, op, value) => ({
        get: async () => ({
          docs: docs.filter(doc => (op === 'array-contains-any'
            ? (doc.data[field] || []).some(key => value.includes(key))
            : false)).map(doc => ({ id: doc.id, data: () => doc.data })),
        }),
      }),
    }),
    doc: () => ({ get: async () => ({ exists: false }) }),
  },
}));

beforeEach(() => { docs.length = 0; });

test('a venue booked by another group on that day is refused', async () => {
  docs.push({ id: 'g1', data: { status: 'confirmed', venueKeys: ['ktv:2026-12-20'] } });
  await expect(findVenueClash({ venueIds: ['ktv'], checkIn: '2026-12-20', checkOut: '2026-12-20', bookingType: 'daytour' }))
    .resolves.toContain('KTV Room is already booked');
  await expect(findVenueClash({ venueIds: ['ktv'], checkIn: '2026-12-21', checkOut: '2026-12-21', bookingType: 'daytour' }))
    .resolves.toBe('');
  await expect(findVenueClash({ venueIds: ['function-hall'], checkIn: '2026-12-20', checkOut: '2026-12-20', bookingType: 'daytour' }))
    .resolves.toBe('');
});

test('cancelled group bookings do not hold their venues', async () => {
  docs.push({ id: 'g1', data: { status: 'cancelled', venueKeys: ['ktv:2026-12-20'] } });
  await expect(findVenueClash({ venueIds: ['ktv'], checkIn: '2026-12-20', checkOut: '2026-12-21', bookingType: 'overnight' }))
    .resolves.toBe('');
});

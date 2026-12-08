import handler from '../../apiHandlers/room-availability';

const futureKey = days => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const IN = futureKey(5);
const OUT = futureKey(6);

const mockBookings = [];
const mockRooms = { r1: { roomNumber: 'Aliwalas', status: 'available' }, r2: { roomNumber: 'Hapag', status: 'out-of-order' } };

jest.mock('../../lib/firebaseAdmin', () => ({
  adminDb: {
    collection: name => ({
      doc: id => ({ get: async () => ({ exists: Boolean(mockRooms[id]), data: () => mockRooms[id] }) }),
      where: (field, op, value) => ({
        get: async () => ({ docs: (name === 'reservations' ? mockBookings : []).filter(b => b[field] === value).map(b => ({ data: () => b })) }),
      }),
    }),
  },
}));
jest.mock('../../lib/activeReservations', () => ({
  loadActiveReservations: async () => mockBookings,
  loadRoomsCached: async () => Object.entries(mockRooms).map(([id, room]) => ({ id, ...room })),
}));

function call(query) {
  return new Promise(resolve => {
    const res = { setHeader() {}, status(code) { return { json: body => resolve({ code, body }) }; } };
    handler({ method: 'GET', query }, res);
  });
}

beforeEach(() => { mockBookings.length = 0; });

test('one room: free, then booked for those dates', async () => {
  expect((await call({ startDate: IN, endDate: OUT, roomId: 'r1' })).body).toMatchObject({ available: true });
  mockBookings.push({ roomId: 'r1', checkIn: IN, checkOut: OUT, status: 'confirmed', paymentStatus: 'paid', adults: 2 });
  expect((await call({ startDate: IN, endDate: OUT, roomId: 'r1' })).body).toMatchObject({ available: false, reason: 'booked' });
});

test('one room: out-of-order rooms are not free, and not listed', async () => {
  expect((await call({ startDate: IN, endDate: OUT, roomId: 'r2' })).body).toMatchObject({ available: false, reason: 'closed' });
  expect((await call({ startDate: IN, endDate: OUT })).body.availableRoomIds).toEqual(['r1']);
});

test('guest limit: same answer as the booking check', async () => {
  mockBookings.push({ roomId: 'x', type: 'corporate', checkIn: IN, checkOut: IN, bookingType: 'daytour', tourPeriod: 'day', totalGuests: 240, status: 'confirmed', paymentStatus: 'paid' });
  const day = (await call({ startDate: IN, endDate: IN, guests: '20', stay: 'day' })).body;
  expect(day.capacityProblem).toMatchObject({ remaining: 10 });
  // The night tour has its own space beside the day tour.
  const night = (await call({ startDate: IN, endDate: IN, guests: '20', stay: 'night' })).body;
  expect(night.capacityProblem).toBeNull();
});

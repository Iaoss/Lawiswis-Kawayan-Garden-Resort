import { assignCorporateRooms } from '../../apiHandlers/staff-billing';

jest.mock('../../lib/firebaseAdmin', () => {
  const store = new Map();
  let next = 0;
  const docRef = (name, id) => ({ path: `${name}/${id}`, id });
  const query = (name, field, value) => ({ query: true, name, field, value });
  return {
    __store: store,
    FieldValue: { serverTimestamp: () => 'now', delete: () => null, arrayUnion: v => v, increment: v => v },
    adminDb: {
      collection: name => ({
        doc: id => docRef(name, id || `auto${++next}`),
        where: (field, op, value) => query(name, field, value),
      }),
      runTransaction: async fn => fn({
        get: async target => {
          if (target.query) {
            const docs = [...store.entries()]
              .filter(([path, data]) => path.startsWith(`${target.name}/`) && data[target.field] === target.value)
              .map(([path, data]) => ({ id: path.split('/')[1], data: () => data }));
            return { docs };
          }
          return { exists: store.has(target.path), id: target.id, data: () => store.get(target.path) };
        },
        update: (ref, patch) => store.set(ref.path, { ...store.get(ref.path), ...patch }),
        set: (ref, data) => store.set(ref.path, data),
        delete: ref => store.delete(ref.path),
      }),
    },
  };
});
jest.mock('../../lib/verifyStaff', () => ({ verifyStaff: jest.fn(), staffCan: () => true }));
jest.mock('../../lib/activityLog', () => ({ logActivity: jest.fn(), describeBillingAction: () => null }));
jest.mock('../../lib/email', () => ({}));
jest.mock('../../lib/staffPush', () => ({ sendStaffPush: jest.fn() }));
jest.mock('../../lib/seasonStore', () => ({ readSeasonPeriods: async () => [] }));

const { __store: store } = jest.requireMock('../../lib/firebaseAdmin');
const staff = { uid: 'u1', name: 'Front Desk', role: 'receptionist' };
const room = number => ({ roomNumber: number, type: 'Family Room', price: 3500, dayTourPrice: 2500, baseCapacity: 4, maxCapacity: 4, status: 'available' });

beforeEach(() => {
  store.clear();
  store.set('rooms/r1', room('101'));
  store.set('rooms/r2', room('102'));
  // A 30-guest family day tour on Dec 10 with no rooms, package ₱50,000.
  store.set('reservations/g1', {
    type: 'corporate', status: 'checked-in', companyName: 'Ticar family', totalGuests: 30,
    roomBookingType: 'daytour', tourPeriod: 'day', checkIn: '2026-12-10', checkOut: '2026-12-10',
    checkInTime: '8:00 AM', checkOutTime: '5:00 PM', nights: 1,
    totalAmount: 50000, packageBundleFee: 50000, extraCharges: 0, amountPaid: 50000, assignedRooms: [],
  });
});

test('a group day tour stays overnight in rooms for part of the group; only the rooms are added', async () => {
  const preview = await assignCorporateRooms({ staff, reservationId: 'g1', roomIds: ['r1'], stayChange: { checkOut: '2026-12-11', scheduleOption: 'morning', overnightGuests: 4 }, preview: true });
  expect(preview).toMatchObject({ preview: true, roomsTotal: 3500, difference: 3500, checkOut: '2026-12-11', checkOutTime: '8:00 AM' });
  expect(store.get('reservations/g1').roomBookingType).toBe('daytour'); // preview saves nothing

  const result = await assignCorporateRooms({ staff, reservationId: 'g1', roomIds: ['r1'], stayChange: { checkOut: '2026-12-11', scheduleOption: 'morning', overnightGuests: 4 } });
  expect(result).toMatchObject({ stayChanged: true, checkOut: '2026-12-11' });
  const group = store.get('reservations/g1');
  expect(group).toMatchObject({ roomBookingType: 'overnight', checkOut: '2026-12-11', checkOutTime: '8:00 AM', nights: 1, totalAmount: 50000, extraCharges: 3500, paymentStatus: 'partial' });
  // The room is held for the group on the new dates.
  const block = [...store.values()].find(r => r.type === 'corporate-room');
  expect(block).toMatchObject({ roomId: 'r1', checkIn: '2026-12-10', checkOut: '2026-12-11', roomBookingType: 'overnight' });
});

test('refuses a room someone else has booked tonight', async () => {
  store.set('reservations/other', { roomId: 'r2', roomNumber: '102', status: 'confirmed', checkIn: '2026-12-10', checkOut: '2026-12-11', guestName: 'Ana' });
  await expect(assignCorporateRooms({ staff, reservationId: 'g1', roomIds: ['r2'], stayChange: { checkOut: '2026-12-11', scheduleOption: 'morning', overnightGuests: 4 } }))
    .rejects.toThrow(/Room 102/);
  expect(store.get('reservations/g1').roomBookingType).toBe('daytour');
});

test('needs a check-out time and at least one room', async () => {
  await expect(assignCorporateRooms({ staff, reservationId: 'g1', roomIds: ['r1'], stayChange: { checkOut: '2026-12-11', overnightGuests: 4 } })).rejects.toThrow(/check-out time/);
  await expect(assignCorporateRooms({ staff, reservationId: 'g1', roomIds: [], stayChange: { checkOut: '2026-12-11', scheduleOption: 'morning', overnightGuests: 4 } })).rejects.toThrow(/at least one room/);
});

test('saves how many guests stay overnight and refuses a bad number', async () => {
  await expect(assignCorporateRooms({ staff, reservationId: 'g1', roomIds: ['r1'], stayChange: { checkOut: '2026-12-11', scheduleOption: 'morning', overnightGuests: 31 } }))
    .rejects.toThrow(/staying overnight/);
  await assignCorporateRooms({ staff, reservationId: 'g1', roomIds: ['r1'], stayChange: { checkOut: '2026-12-11', scheduleOption: 'morning', overnightGuests: 4 } });
  expect(store.get('reservations/g1')).toMatchObject({ overnightGuests: 4, overnightGuestsFrom: '2026-12-10', stayedOverFromTour: true });
});

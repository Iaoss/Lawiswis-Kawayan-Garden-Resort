import { getHourlyExtensionFee, getScheduledCheckOutMs } from './reservationStatus';
import handler from '../../apiHandlers/reservation-status';
import { adminDb } from '../../lib/firebaseAdmin';
import { verifyStaff } from '../../lib/verifyStaff';

jest.mock('../../lib/firebaseAdmin', () => ({
  adminDb: { collection: jest.fn(), runTransaction: jest.fn() },
  FieldValue: { arrayUnion: value => value, increment: value => value, serverTimestamp: () => 'timestamp' },
}));
jest.mock('../../lib/verifyStaff', () => ({ verifyStaff: jest.fn(), staffCan: jest.fn() }));
jest.mock('../../lib/activityLog', () => ({ logActivity: jest.fn() }));
jest.mock('../../lib/corporateRooms', () => ({ syncCorporateRoomBlocks: jest.fn() }));

const stay = { status: 'checked-in', checkIn: '2026-11-11', checkOut: '2026-11-12', checkOutTime: '12:00 PM', baseRate: 3000, totalAmount: 3000, amountPaid: 3000 };
const res = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn() });

beforeEach(() => {
  jest.clearAllMocks();
  verifyStaff.mockResolvedValue({ uid: 'staff', role: 'admin' });
});

test('calculates 10% of the booked room rate for each hour', () => {
  expect(getHourlyExtensionFee(stay, 1)).toBe(300);
  expect(getHourlyExtensionFee(stay, 3)).toBe(900);
  expect(getHourlyExtensionFee({ ...stay, baseRate: 0, totalAmount: 6000 }, 2)).toBeNull();
  expect(getHourlyExtensionFee({ ...stay, baseRate: 0, totalAmount: 0 }, 1)).toBeNull();
  // Up to 24 hours (no limit when the room is free; this only stops typos).
  expect(getHourlyExtensionFee(stay, 10)).toBe(3000);
  expect(getHourlyExtensionFee(stay, 25)).toBeNull();
});

test('server charges the required fee and extends from the scheduled time even if it is in the past', async () => {
  const ref = { id: 'one' };
  const update = jest.fn();
  adminDb.collection.mockReturnValue({ doc: () => ref });
  adminDb.runTransaction.mockImplementation(fn => fn({ get: async () => ({ exists: true, data: () => stay }), update }));
  const response = res();
  await handler({ method: 'POST', body: { action: 'extend-checkout', reservationId: 'one', hours: 2, amount: 0 } }, response);
  expect(response.status).toHaveBeenCalledWith(200);
  expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ fee: 600, until: getScheduledCheckOutMs(stay) + 2 * 3600000 }));
  expect(update).toHaveBeenCalledWith(ref, expect.objectContaining({ extraCharges: 600, paymentStatus: 'partial', lateCheckoutCharges: expect.objectContaining({ kind: 'hourly-extension', hours: 2, amount: 600 }) }));
});

test('extends and charges all checked-in group rooms in a single transaction', async () => {
  const first = { id: 'one' };
  const second = { id: 'two' };
  const groupStay = { ...stay, groupId: 'group' };
  const secondStay = { ...groupStay, baseRate: 4000 };
  const query = {};
  const update = jest.fn();
  adminDb.collection.mockReturnValue({ doc: () => first, where: () => query });
  adminDb.runTransaction.mockImplementation(fn => fn({
    get: async target => target === first
      ? { exists: true, data: () => groupStay }
      : { docs: [{ ref: first, data: () => groupStay }, { ref: second, data: () => secondStay }] },
    update,
  }));
  const response = res();
  await handler({ method: 'PATCH', body: { action: 'extend-checkout', reservationId: 'one', extendGroup: true, hours: 2 } }, response);
  expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ fee: 1400, roomCount: 2 }));
  expect(update).toHaveBeenCalledWith(first, expect.objectContaining({ extraCharges: 600 }));
  expect(update).toHaveBeenCalledWith(second, expect.objectContaining({ extraCharges: 800 }));
  expect(adminDb.runTransaction).toHaveBeenCalledTimes(1);
});

test('rejects extension when a rate cannot be calculated', async () => {
  const ref = { id: 'one' };
  const update = jest.fn();
  adminDb.collection.mockReturnValue({ doc: () => ref });
  adminDb.runTransaction.mockImplementation(fn => fn({ get: async () => ({ exists: true, data: () => ({ ...stay, baseRate: 0, totalAmount: 0 }) }), update }));
  const response = res();
  await handler({ method: 'POST', body: { action: 'extend-checkout', reservationId: 'one', hours: 1 } }, response);
  expect(response.status).toHaveBeenCalledWith(409);
  expect(update).not.toHaveBeenCalled();
});

test('extends only while nobody else has the room booked next', async () => {
  const ref = { id: 'one' };
  const roomStay = { ...stay, roomId: 'r101', roomNumber: '101' };
  const next = { status: 'confirmed', roomId: 'r101', roomNumber: '101', guestName: 'Next Guest', checkIn: '2026-11-12', checkOut: '2026-11-13', checkInTime: '3:00 PM', expiresAt: null };
  const query = {};
  adminDb.collection.mockReturnValue({ doc: () => ref, where: () => query });
  const run = hours => {
    const update = jest.fn();
    adminDb.runTransaction.mockImplementation(fn => fn({
      get: async target => (target === ref ? { exists: true, data: () => roomStay } : { docs: [{ id: 'two', data: () => next }] }),
      update,
    }));
    const response = res();
    return handler({ method: 'POST', body: { action: 'extend-checkout', reservationId: 'one', hours } }, response).then(() => ({ response, update }));
  };
  // 12:00 noon + 2 h = 2:00 PM, before the next guest at 3:00 PM.
  const ok = await run(2);
  expect(ok.response.status).toHaveBeenCalledWith(200);
  // 12:00 noon + 4 h = 4:00 PM: the room is booked from 3:00 PM.
  const blocked = await run(4);
  expect(blocked.response.status).toHaveBeenCalledWith(409);
  expect(blocked.response.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining('Room 101 is booked from') }));
  expect(blocked.update).not.toHaveBeenCalled();
});

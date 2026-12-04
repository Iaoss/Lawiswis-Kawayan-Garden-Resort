import { getRoomsNotReadyForArrivals, roomCleaningNotifications, roomNotReadyNotifications } from './roomReadiness';

const rooms = [
  { id: 'a', roomNumber: '1', status: 'cleaning' },
  { id: 'b', roomNumber: '2', status: 'available' },
  { id: 'c', roomNumber: '3', status: 'cleaning' },
];
const reservations = [
  { id: 'r1', roomId: 'a', status: 'confirmed', checkIn: '2026-11-06', checkInTime: '15:00', guestName: 'Ana' },
  { id: 'r2', roomId: 'b', status: 'confirmed', checkIn: '2026-11-06' },
  { id: 'r3', roomId: 'c', status: 'confirmed', checkIn: '2026-11-07' },
  { id: 'r4', roomId: 'c', status: 'cancelled', checkIn: '2026-11-06' },
];

test('only rooms still being cleaned with a guest arriving today', () => {
  const list = getRoomsNotReadyForArrivals(rooms, reservations, '2026-11-06');
  expect(list.map(item => item.room.id)).toEqual(['a']);
  const [note] = roomNotReadyNotifications(rooms, reservations, { todayKey: '2026-11-06' });
  expect(note.message).toMatch(/Room 1 is still cleaning/);
  expect(note.details).toMatch(/Ana checks in at 3:00 PM/);
});

test('a same-day room alert is new when its status changes', () => {
  const [first] = roomNotReadyNotifications([
    { ...rooms[0], statusUpdatedAt: { seconds: 100 } },
  ], reservations, { todayKey: '2026-11-06' });
  const [updated] = roomNotReadyNotifications([
    { ...rooms[0], statusUpdatedAt: { seconds: 200 } },
  ], reservations, { todayKey: '2026-11-06' });

  expect(first.id).not.toBe(updated.id);
});

test('creates a new notification when a room is assigned for cleaning', () => {
  const [notification] = roomCleaningNotifications([
    { id: 'a', roomNumber: '1', status: 'cleaning', statusUpdatedAt: { seconds: 100 }, assignedHousekeeperName: 'Alex' },
    { id: 'b', roomNumber: '2', status: 'available' },
  ], { prefix: '/receptionist', now: 50000 });

  expect(notification).toMatchObject({
    id: 'room-needs-cleaning_a_100000',
    badge: 'Needs Cleaning',
    message: 'Room 1 needs cleaning',
    details: 'Assigned to Alex.',
    path: '/receptionist/housekeeping',
    timeMs: 100000,
  });
});

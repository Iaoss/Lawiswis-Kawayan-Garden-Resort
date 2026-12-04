jest.mock('../../../lib/firebaseAdmin', () => {
  const state = { rooms: {}, reports: {}, users: {}, staffPushTokens: {} };
  const fieldValue = {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
    arrayUnion: (...values) => ({ transform: 'arrayUnion', values }),
    arrayRemove: (...values) => ({ transform: 'arrayRemove', values }),
  };
  const storeName = name => (name === 'maintenanceReports' ? 'reports' : name);
  const apply = (collectionName, id, updates) => {
    const records = state[storeName(collectionName)];
    const current = records[id] || {};
    Object.entries(updates).forEach(([key, value]) => {
      if (value?.transform === 'arrayUnion') {
        current[key] = [...new Set([...(current[key] || []), ...value.values])];
      } else if (value?.transform === 'arrayRemove') {
        current[key] = (current[key] || []).filter(item => !value.values.includes(item));
      } else {
        current[key] = value;
      }
    });
    records[id] = current;
  };
  const snapshot = (collectionName, id) => {
    const data = state[storeName(collectionName)][id];
    return { exists: Boolean(data), data: () => data };
  };
  const ref = (collectionName, id) => ({
    collectionName,
    id,
    get: async () => snapshot(collectionName, id),
    update: async updates => apply(collectionName, id, updates),
  });
  const adminDb = {
    collection: collectionName => {
      const reports = () => Object.entries(state[storeName(collectionName)])
        .map(([id, data]) => ({ id, data: () => data }));
      const query = predicate => ({
        get: async () => ({ docs: reports().filter(report => predicate(report.data())) }),
      });
      return {
        doc: id => ref(collectionName, id || 'generated-report'),
        get: async () => ({ docs: reports() }),
        where: (field, operator, value) => query(data => operator === '==' && data[field] === value),
      };
    },
    runTransaction: callback => callback({
      get: documentRef => snapshot(documentRef.collectionName, documentRef.id),
      create: (documentRef, data) => { state[storeName(documentRef.collectionName)][documentRef.id] = data; },
      update: (documentRef, updates) => apply(documentRef.collectionName, documentRef.id, updates),
    }),
  };
  return { adminDb, FieldValue: fieldValue, __state: state };
});

jest.mock('../../../lib/verifyStaff', () => ({ verifyStaff: jest.fn() }));
jest.mock('../../../lib/offlineRequests', () => ({ runOnce: (_staff, _id, run) => run() }));
jest.mock('../../../lib/activityLog', () => ({ logActivity: jest.fn() }));
jest.mock('../../../lib/staffPush', () => ({ sendStaffPush: jest.fn() }));

import housekeepingHandler from '../../../apiHandlers/housekeeping';
import reportsHandler from '../../../apiHandlers/housekeeping-reports';

const state = jest.requireMock('../../../lib/firebaseAdmin').__state;
const verifyStaff = jest.requireMock('../../../lib/verifyStaff').verifyStaff;
const sendStaffPush = jest.requireMock('../../../lib/staffPush').sendStaffPush;

const makeResponse = () => {
  const response = {
    statusCode: 0,
    body: null,
    setHeader: jest.fn(),
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return response;
};

const makeRequest = (body, method = 'POST') => ({
  method,
  headers: { authorization: 'Bearer test-token' },
  body,
});

beforeEach(() => {
  state.rooms = { 'room-1': { roomNumber: 'Ground 1', status: 'available' } };
  state.reports = {};
  state.users = {};
  state.staffPushTokens = {};
  verifyStaff.mockReset();
  verifyStaff.mockResolvedValue({ uid: 'staff-1', name: 'Housekeeper One', email: 'staff@test.invalid', role: 'housekeeper' });
  sendStaffPush.mockReset();
});

test('a maintenance report is attributed and blocks the room in one transaction', async () => {
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'report-issue',
    roomId: 'room-1',
    issueType: 'air-conditioning',
    note: 'AC is leaking',
    offlineRequestId: 'offline-1',
  }), response);

  expect(response.statusCode).toBe(200);
  expect(state.rooms['room-1']).toMatchObject({
    status: 'maintenance',
    maintenanceNote: 'AC is leaking',
    openMaintenanceReportIds: ['staff-1_offline-1'],
  });
  expect(state.reports['staff-1_offline-1']).toMatchObject({
    roomId: 'room-1',
    issueType: 'air-conditioning',
    note: 'AC is leaking',
    reportedByUid: 'staff-1',
    reportedByName: 'Housekeeper One',
    status: 'open',
  });
});

test('a report on an occupied room notifies staff without changing Occupied status', async () => {
  state.rooms['room-1'] = { roomNumber: 'Ground 1', status: 'occupied' };
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'report-issue',
    roomId: 'room-1',
    issueType: 'plumbing',
    note: 'Sink is leaking',
    offlineRequestId: 'occupied-issue',
  }), response);

  expect(response.statusCode).toBe(200);
  expect(state.rooms['room-1']).toMatchObject({
    status: 'occupied',
    maintenanceNote: 'Sink is leaking',
    maintenanceReportId: 'staff-1_occupied-issue',
    openMaintenanceReportIds: ['staff-1_occupied-issue'],
  });
  expect(state.reports['staff-1_occupied-issue']).toMatchObject({
    roomId: 'room-1',
    reportedByRole: 'housekeeper',
    status: 'open',
  });
});

test('housekeepers cannot directly clear maintenance or change other room statuses', async () => {
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'maintenance',
    maintenanceNote: 'AC is leaking',
  }), response);

  expect(response.statusCode).toBe(403);
  expect(state.rooms['room-1'].status).toBe('available');
});

test('only the assigned housekeeper can mark a cleaning room available', async () => {
  state.rooms['room-1'] = {
    roomNumber: 'Ground 1',
    status: 'cleaning',
    assignedHousekeeperUid: 'housekeeper-2',
  };
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'available',
  }), response);

  expect(response.statusCode).toBe(403);
  expect(state.rooms['room-1'].status).toBe('cleaning');
});

test('a room with open reports cannot be released by a direct status update', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.rooms['room-1'] = { status: 'maintenance', openMaintenanceReportIds: ['report-1'] };
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'available',
  }), response);

  expect(response.statusCode).toBe(409);
  expect(state.rooms['room-1'].status).toBe('maintenance');
});

test('a legacy vacant room can be sent for cleaning', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.users['housekeeper-1'] = { name: 'Housekeeper One', role: 'housekeeper', status: 'active' };
  state.staffPushTokens['token-1'] = {
    uid: 'housekeeper-1',
    role: 'housekeeper',
    expiresAt: Date.now() + 60000,
  };
  state.rooms['room-1'] = { roomNumber: 'Ground 1', status: 'vacant' };
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'cleaning',
    housekeeperUid: 'housekeeper-1',
  }), response);

  expect(response.statusCode).toBe(200);
  expect(state.rooms['room-1']).toMatchObject({
    status: 'cleaning',
    assignedHousekeeperUid: 'housekeeper-1',
    assignedHousekeeperName: 'Housekeeper One',
  });
  expect(sendStaffPush).toHaveBeenCalledWith(expect.objectContaining({
    roles: ['housekeeper'],
    userIds: ['housekeeper-1'],
  }));
});

test('requires a selected housekeeper before notifying anyone', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'cleaning',
  }), response);

  expect(response.statusCode).toBe(400);
  expect(state.rooms['room-1'].status).toBe('available');
  expect(sendStaffPush).not.toHaveBeenCalled();
});

test('a broadcast cleaning request notifies every housekeeper with an active device', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.users = {
    'housekeeper-1': { name: 'Housekeeper One', role: 'housekeeper', status: 'active' },
    'housekeeper-2': { name: 'Housekeeper Two', role: 'housekeeper', status: 'active' },
  };
  state.staffPushTokens = {
    'token-1': { uid: 'housekeeper-1', role: 'housekeeper', expiresAt: Date.now() + 60000 },
    'token-2': { uid: 'housekeeper-2', role: 'housekeeper', expiresAt: Date.now() + 60000 },
  };
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'cleaning',
    notifyAllHousekeepers: true,
  }), response);

  expect(response.statusCode).toBe(200);
  expect(state.rooms['room-1']).toMatchObject({
    status: 'cleaning',
    assignedHousekeeperUid: '',
    assignedHousekeeperName: '',
  });
  expect(sendStaffPush).toHaveBeenCalledWith(expect.objectContaining({
    roles: ['housekeeper'],
    title: 'Room Ground 1 needs cleaning',
  }));
  expect(sendStaffPush).toHaveBeenCalledWith(expect.objectContaining({
    roles: ['admin', 'receptionist'],
    title: 'Room Ground 1 needs cleaning',
    url: '/admin/housekeeping',
  }));
  expect(sendStaffPush.mock.calls[0][0]).not.toHaveProperty('userIds');
});

test('a broadcast cleaning request is rejected when no housekeepers can receive alerts', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'cleaning',
    notifyAllHousekeepers: true,
  }), response);

  expect(response.statusCode).toBe(409);
  expect(response.body.error).toMatch(/no active housekeepers/i);
  expect(state.rooms['room-1'].status).toBe('available');
  expect(sendStaffPush).not.toHaveBeenCalled();
});

test('housekeepers cannot broadcast cleaning alerts to their peers', async () => {
  const response = makeResponse();
  await housekeepingHandler(makeRequest({
    action: 'set-room-status',
    roomId: 'room-1',
    status: 'cleaning',
    notifyAllHousekeepers: true,
  }), response);

  expect(response.statusCode).toBe(403);
  expect(state.rooms['room-1'].status).toBe('available');
  expect(sendStaffPush).not.toHaveBeenCalled();
});

test('lists active housekeepers and indicates which can receive notifications', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.users = {
    'housekeeper-1': { name: 'Housekeeper One', email: 'one@test.invalid', role: 'housekeeper', status: 'active' },
    'housekeeper-2': { name: 'Housekeeper Two', role: 'housekeeper', status: 'active' },
    'housekeeper-inactive': { name: 'Inactive', role: 'housekeeper', status: 'inactive' },
  };
  state.staffPushTokens['token-1'] = {
    uid: 'housekeeper-1',
    role: 'housekeeper',
    expiresAt: Date.now() + 60000,
  };
  const response = makeResponse();
  await housekeepingHandler(makeRequest({ action: 'list-housekeepers-get' }), response);

  expect(response.statusCode).toBe(200);
  expect(response.body.housekeepers).toEqual([
    { uid: 'housekeeper-1', name: 'Housekeeper One', email: 'one@test.invalid', notificationsEnabled: true },
    { uid: 'housekeeper-2', name: 'Housekeeper Two', email: '', notificationsEnabled: false },
  ]);
});

test('the maintenance report fallback is restricted to the signed-in staff role', async () => {
  state.reports = {
    open: { roomId: 'room-1', note: 'Open issue', status: 'open' },
    resolved: { roomId: 'room-2', note: 'Resolved issue', status: 'resolved' },
  };
  verifyStaff.mockResolvedValue({ uid: 'housekeeper-1', name: 'Housekeeper', role: 'housekeeper' });
  const response = makeResponse();
  await reportsHandler(makeRequest({ action: 'list-reports-get' }), response);

  expect(response.statusCode).toBe(200);
  expect(response.body.reports).toEqual([
    { id: 'open', roomId: 'room-1', note: 'Open issue', status: 'open' },
  ]);
});

test('resolving one report keeps a room blocked while another report remains open', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.rooms['room-1'] = {
    roomNumber: 'Ground 1',
    status: 'maintenance',
    maintenanceNote: 'AC is leaking',
    openMaintenanceReportIds: ['report-1', 'report-2'],
  };
  state.reports['report-1'] = { roomId: 'room-1', note: 'AC is leaking', status: 'open' };
  state.reports['report-2'] = { roomId: 'room-1', note: 'Tap is broken', status: 'open' };
  const response = makeResponse();
  await reportsHandler(makeRequest({ action: 'resolve-report', reportId: 'report-1' }), response);

  expect(response.statusCode).toBe(200);
  expect(state.reports['report-1'].status).toBe('resolved');
  expect(state.rooms['room-1']).toMatchObject({
    status: 'maintenance',
    maintenanceNote: 'Tap is broken',
    openMaintenanceReportIds: ['report-2'],
  });
});

test('resolving the last open report releases the room', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.rooms['room-1'] = { status: 'maintenance', openMaintenanceReportIds: ['report-1'] };
  state.reports['report-1'] = { roomId: 'room-1', note: 'AC is leaking', status: 'open' };
  const response = makeResponse();
  await reportsHandler(makeRequest({ action: 'resolve-report', reportId: 'report-1' }), response);

  expect(response.statusCode).toBe(200);
  expect(state.reports['report-1'].status).toBe('resolved');
  expect(state.rooms['room-1']).toMatchObject({ status: 'available', openMaintenanceReportIds: [] });
});

test('resolving a report on an occupied room keeps it occupied and clears the issue note', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.rooms['room-1'] = {
    roomNumber: 'Ground 1',
    status: 'occupied',
    maintenanceNote: 'Sink is leaking',
    maintenanceReportId: 'report-1',
    openMaintenanceReportIds: ['report-1'],
  };
  state.reports['report-1'] = { roomId: 'room-1', note: 'Sink is leaking', status: 'open' };
  const response = makeResponse();
  await reportsHandler(makeRequest({ action: 'resolve-report', reportId: 'report-1' }), response);

  expect(response.statusCode).toBe(200);
  expect(state.rooms['room-1']).toMatchObject({
    status: 'occupied',
    maintenanceNote: '',
    maintenanceReportId: '',
    openMaintenanceReportIds: [],
  });
});

test('resolving one occupied-room report preserves occupancy and the remaining issue', async () => {
  verifyStaff.mockResolvedValue({ uid: 'admin-1', name: 'Manager', role: 'admin' });
  state.rooms['room-1'] = {
    roomNumber: 'Ground 1',
    status: 'occupied',
    maintenanceNote: 'Sink is leaking',
    maintenanceReportId: 'report-1',
    openMaintenanceReportIds: ['report-1', 'report-2'],
  };
  state.reports['report-1'] = { roomId: 'room-1', note: 'Sink is leaking', status: 'open' };
  state.reports['report-2'] = { roomId: 'room-1', note: 'Light is flickering', status: 'open' };
  const response = makeResponse();
  await reportsHandler(makeRequest({ action: 'resolve-report', reportId: 'report-1' }), response);

  expect(response.statusCode).toBe(200);
  expect(state.rooms['room-1']).toMatchObject({
    status: 'occupied',
    maintenanceNote: 'Light is flickering',
    maintenanceReportId: 'report-2',
    openMaintenanceReportIds: ['report-2'],
  });
});

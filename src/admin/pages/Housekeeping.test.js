import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Housekeeping from './Housekeeping';

const mockSendStaffRequest = jest.fn();
const mockFlushOutbox = jest.fn();
const mockRetryItem = jest.fn();
const mockRoom = {
  id: 'ground-1',
  roomNumber: 'Ground 1',
  type: 'Standard',
  floor: 'ground',
  amenities: 'Wheelchair accessible',
  status: 'cleaning',
};
let mockQueue = [];
let mockEnqueued = [];
let mockOutboxListener;
let mockRooms = [mockRoom];
let mockReportError = null;
const openRoomMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More room actions for Room Ground 1' }));

jest.mock('../../firebase/firebase', () => ({ auth: { currentUser: { uid: 'staff-1' } }, db: {} }));
jest.mock('../components/PageLayout', () => ({ children }) => <div>{children}</div>);
jest.mock('../components/SettingsContext', () => ({ useSettings: () => ({ settings: {} }) }));
jest.mock('../lib/liveCollection', () => ({
  subscribeCollection: (_name, onNext) => {
    onNext({ docs: mockRooms.map(room => ({ id: room.id, data: () => room })) });
    return () => {};
  },
  subscribeLive: (_key, _makeQuery, onNext, onError) => {
    if (mockReportError) onError(mockReportError);
    else onNext({ docs: [] });
    return () => {};
  },
}));
jest.mock('../lib/offlineOutbox', () => ({
  getOutbox: () => mockQueue,
  retryItem: id => {
    mockRetryItem(id);
    mockQueue = mockQueue.map(item => item.id === id ? { ...item, status: 'pending', error: '' } : item);
    mockOutboxListener?.(mockQueue);
  },
  subscribeOutbox: listener => {
    mockOutboxListener = listener;
    listener(mockQueue);
    return () => {};
  },
  enqueue: (path, body, method, uid) => {
    const item = { id: 'queued-1', path, body: { ...body, offlineRequestId: 'queued-1' }, method, uid, status: 'pending', createdAt: new Date().toISOString() };
    mockEnqueued.push(item);
    mockQueue = [...mockQueue, item];
    mockOutboxListener?.(mockQueue);
    return item;
  },
  flushOutbox: (...args) => mockFlushOutbox(...args),
}));
jest.mock('../lib/staffApi', () => ({ sendStaffRequest: (...args) => mockSendStaffRequest(...args) }));

beforeEach(() => {
  mockQueue = [];
  mockEnqueued = [];
  mockRooms = [mockRoom];
  mockReportError = null;
  mockRoom.status = 'cleaning';
  delete mockRoom.imageUrl;
  mockOutboxListener = null;
  mockSendStaffRequest.mockReset().mockResolvedValue({ housekeepers: [] });
  mockFlushOutbox.mockReset().mockImplementation(async () => {
    mockQueue = [];
    mockOutboxListener?.(mockQueue);
    return { sent: 1, failed: 0, pending: 0 };
  });
  mockRetryItem.mockReset();
});

test('confirms the cleaning-to-available update', async () => {
  render(<Housekeeping />);
  expect(screen.getByText('Room Ground 1')).toBeInTheDocument();
  openRoomMenu();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Mark Room Ground 1 available' }));
  });
  expect(mockFlushOutbox).toHaveBeenCalled();
  expect(mockQueue).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /All rooms/ }));
  await act(async () => {
    openRoomMenu();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(screen.getByText(/Synced/)).toBeInTheDocument();
  expect(mockEnqueued[0]).toMatchObject({
    path: 'housekeeping',
    uid: 'staff-1',
    body: { action: 'set-room-status', roomId: 'ground-1', status: 'available' },
  });
});

test('housekeepers can browse every room and report an issue outside their assignment', async () => {
  mockRooms = [
    { ...mockRoom, status: 'cleaning', assignedHousekeeperUid: 'another-housekeeper', assignedHousekeeperName: 'Another Housekeeper' },
    { ...mockRoom, id: 'room-2', roomNumber: 'Room 2', type: 'Deluxe', status: 'available' },
    { ...mockRoom, id: 'room-3', roomNumber: 'Room 3', status: 'maintenance', maintenanceNote: 'Leaking pipe' },
    { ...mockRoom, id: 'room-4', roomNumber: 'Room 4', type: 'Suite', status: 'occupied' },
  ];
  window.history.pushState({}, '', '/housekeeper/housekeeping');
  render(<Housekeeping />);
  expect(screen.getByRole('heading', { name: 'All rooms' })).toBeInTheDocument();
  expect(screen.getByText('Room Ground 1')).toBeInTheDocument();
  expect(screen.getByText('Room Room 2')).toBeInTheDocument();
  expect(screen.getByText('Room Room 3')).toBeInTheDocument();
  expect(screen.getByText('Room Room 4')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /All rooms/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: 'Mark Room Ground 1 available' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'More room actions for Room Room 2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
  fireEvent.change(screen.getByLabelText('Maintenance issue type for Room Room 2'), { target: { value: 'plumbing' } });
  fireEvent.change(screen.getByLabelText('Maintenance note for Room Room 2'), { target: { value: 'Leaking tap' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Report & Block Room' }));
  });
  expect(mockEnqueued[0]).toMatchObject({
    path: 'housekeeping',
    body: { action: 'report-issue', roomId: 'room-2', issueType: 'plumbing', note: 'Leaking tap' },
  });

  fireEvent.click(screen.getByRole('button', { name: 'More room actions for Room Room 3' }));
  expect(screen.getByText('Leaking pipe')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Report issue' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'More room actions for Room Room 4' }));
  expect(screen.getByText(/stay marked Occupied/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
  fireEvent.change(screen.getByLabelText('Maintenance issue type for Room Room 4'), { target: { value: 'electrical' } });
  fireEvent.change(screen.getByLabelText('Maintenance note for Room Room 4'), { target: { value: 'Light is flickering' } });
  expect(screen.getByRole('button', { name: 'Report issue to staff' })).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Report issue to staff' }));
  });
  expect(mockEnqueued[1]).toMatchObject({
    path: 'housekeeping',
    body: { action: 'report-issue', roomId: 'room-4', issueType: 'electrical', note: 'Light is flickering' },
  });
  expect(screen.queryByLabelText('Filter by room type')).not.toBeInTheDocument();
  window.history.pushState({}, '', '/');
});

test('the bell notifies all housekeepers that an available room needs cleaning', async () => {
  mockRoom.status = 'available';
  render(<Housekeeping />);
  fireEvent.click(screen.getByRole('button', { name: /All rooms/ }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Notify all housekeepers to clean Room Ground 1' }));
  });
  expect(mockSendStaffRequest).toHaveBeenCalledWith('housekeeping', {
    action: 'set-room-status',
    roomId: 'ground-1',
    status: 'cleaning',
    notifyAllHousekeepers: true,
  });
  expect(mockEnqueued).toHaveLength(0);
});

test('the three-dot menu can notify only a selected housekeeper', async () => {
  mockRoom.status = 'available';
  mockSendStaffRequest.mockImplementation((_path, body) => (
    body.action === 'list-housekeepers-get'
      ? Promise.resolve({ housekeepers: [{
        uid: 'housekeeper-1',
        name: 'Housekeeper One',
        email: 'one@test.invalid',
        notificationsEnabled: true,
      }] })
      : Promise.resolve({})
  ));
  render(<Housekeeping />);
  fireEvent.click(screen.getByRole('button', { name: /All rooms/ }));
  await act(async () => {
    openRoomMenu();
    await Promise.resolve();
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Notify Housekeeper One to clean Room Ground 1' }));
  });

  expect(mockSendStaffRequest).toHaveBeenCalledWith('housekeeping', {
    action: 'set-room-status',
    roomId: 'ground-1',
    status: 'cleaning',
    housekeeperUid: 'housekeeper-1',
    housekeeperName: 'Housekeeper One',
  });
});

test('loads maintenance reports through the staff service when Firestore denies the live feed', async () => {
  mockReportError = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
  mockSendStaffRequest.mockResolvedValue({
    reports: [{ id: 'report-1', roomId: 'ground-1', roomNumber: 'Ground 1', issueType: 'plumbing', note: 'Leaking tap', status: 'open' }],
  });
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<Housekeeping />);
    expect(await screen.findByText('Leaking tap')).toBeInTheDocument();
    expect(mockSendStaffRequest).toHaveBeenCalledWith('housekeeping-reports', { action: 'list-reports-get' });
  } finally {
    consoleError.mockRestore();
  }
});

test('does not queue a cleaning notification when offline', async () => {
  mockRoom.status = 'available';
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  render(<Housekeeping />);
  fireEvent.click(screen.getByRole('button', { name: /All rooms/ }));
  expect(screen.getByRole('button', { name: 'Notify all housekeepers to clean Room Ground 1' })).toBeDisabled();
  expect(mockEnqueued).toHaveLength(0);
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

test('opens on rooms needing attention and keeps maintenance forms collapsed until requested', () => {
  mockRooms = [
    { ...mockRoom, status: 'cleaning' },
    { ...mockRoom, id: 'room-2', roomNumber: 'Room 2', status: 'available' },
  ];
  render(<Housekeeping />);
  expect(screen.getByText('Room Ground 1')).toBeInTheDocument();
  expect(screen.queryByText('Room Room 2')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Maintenance issue type for Room Ground 1')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /All rooms/ }));
  expect(screen.getByText('Room Room 2')).toBeInTheDocument();
});

test('renders a photo-overlay room card with status, bell, and overflow controls', () => {
  mockRoom.status = 'available';
  mockRoom.imageUrl = 'https://images.test/room.jpg';
  render(<Housekeeping />);
  fireEvent.click(screen.getByRole('button', { name: /All rooms/ }));

  const roomCard = screen.getByRole('heading', { name: 'Room Ground 1' }).closest('.housekeeping-card');
  expect(roomCard.querySelector('.housekeeping-room-copy')).toBeInTheDocument();
  expect(roomCard.querySelector('.housekeeping-room-photo')).toBeInTheDocument();
  expect(roomCard.querySelector('.housekeeping-room-status-dot')).toHaveAttribute('aria-label', 'Available');
  expect(roomCard.querySelectorAll('.housekeeping-icon-button')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Open Room Ground 1' })).not.toBeInTheDocument();
});

test('shows the failed sync reason and lets staff retry the queued room update', async () => {
  mockQueue = [{
    id: 'failed-update',
    path: 'housekeeping',
    uid: 'staff-1',
    body: { action: 'set-room-status', roomId: 'ground-1', status: 'available' },
    status: 'failed',
    error: 'Please sign in again.',
  }];
  mockFlushOutbox.mockImplementation(async () => ({ sent: 0, failed: 0, pending: 1 }));
  render(<Housekeeping />);
  openRoomMenu();
  expect(document.querySelector('.housekeeping-sync')).toHaveTextContent(/Sync failed: Please sign in again\./);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry sync' }));
  });
  expect(mockRetryItem).toHaveBeenCalledWith('failed-update');
  expect(mockFlushOutbox).toHaveBeenCalled();
});

test('saves an offline maintenance report and immediately marks the room out of order', async () => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  render(<Housekeeping />);
  openRoomMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
  fireEvent.change(screen.getByLabelText('Maintenance issue type for Room Ground 1'), { target: { value: 'air-conditioning' } });
  fireEvent.change(screen.getByLabelText('Maintenance note for Room Ground 1'), { target: { value: 'AC is leaking' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Report & Block Room' }));
  });
  expect(mockEnqueued[0]).toMatchObject({
    path: 'housekeeping',
    uid: 'staff-1',
    body: {
      action: 'report-issue',
      roomId: 'ground-1',
      issueType: 'air-conditioning',
      note: 'AC is leaking',
    },
  });
  expect(screen.getByLabelText('Out of Order')).toBeInTheDocument();
  expect(screen.getByText('Saved Offline (Pending Sync)')).toBeInTheDocument();
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

test('automatically syncs a queued maintenance report when the device reconnects', async () => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  render(<Housekeeping />);
  openRoomMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
  fireEvent.change(screen.getByLabelText('Maintenance issue type for Room Ground 1'), { target: { value: 'air-conditioning' } });
  fireEvent.change(screen.getByLabelText('Maintenance note for Room Ground 1'), { target: { value: 'AC is leaking' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Report & Block Room' }));
  });
  expect(screen.getByText('Saved Offline (Pending Sync)')).toBeInTheDocument();

  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  await act(async () => {
    fireEvent(window, new Event('online'));
  });
  expect(mockFlushOutbox).toHaveBeenCalled();
  expect(screen.getByText(/Synced/)).toBeInTheDocument();
});

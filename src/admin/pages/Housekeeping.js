import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Bell, Check, MoreHorizontal, Wrench } from 'lucide-react';
import { auth, db } from '../../firebase/firebase';
import { collection, query, where } from 'firebase/firestore';
import { resolveRoomImage } from '../../client/components/clientTheme';
import PageLayout from '../components/PageLayout';
import { useSettings } from '../components/SettingsContext';
import { enqueue, flushOutbox, getOutbox, retryItem, subscribeOutbox } from '../lib/offlineOutbox';
import { subscribeCollection, subscribeLive } from '../lib/liveCollection';
import { sendStaffRequest } from '../lib/staffApi';
import './housekeeping.css';

const FILTERS = [
  { id: 'all', label: 'All rooms' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'cleaning', label: 'Cleaning' },
  { id: 'maintenance', label: 'Out of Order' },
];

const normalizeStatus = status => {
  const value = String(status || '').toLowerCase();
  if (['vacant', 'available'].includes(value)) return 'available';
  if (['maintenance', 'out-of-order', 'out-of-service', 'unavailable'].includes(value)) return 'maintenance';
  return value;
};

const statusLabel = status => ({
  available: 'Available',
  cleaning: 'Cleaning',
  maintenance: 'Out of Order',
  occupied: 'Occupied',
}[status] || status || 'Unknown');
const canRetryQueuedRoom = item => item
  && !(item.status === 'failed' && (item.errorStatus === 409
    || /only an available room can be sent for cleaning/i.test(item.error || '')));

const ISSUE_TYPES = [
  { id: 'air-conditioning', label: 'Air conditioning / AC' },
  { id: 'plumbing', label: 'Plumbing' },
  { id: 'electrical', label: 'Electrical' },
  { id: 'other', label: 'Other' },
];
const reportDate = value => {
  if (typeof value?.toDate === 'function') return value.toDate();
  if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000);
  if (typeof value?._seconds === 'number') return new Date(value._seconds * 1000);
  const date = new Date(value || 0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
};

export default function Housekeeping({ embedded = false }) {
  const { settings } = useSettings();
  const shouldAnimate = useReducedMotion() !== true;
  const dark = settings?.darkMode;
  const isHousekeeper = window.location.pathname.startsWith('/housekeeper');
  const [filter, setFilter] = useState(() => window.location.pathname.startsWith('/housekeeper') ? 'all' : 'attention');
  const [rooms, setRooms] = useState([]);
  const [reports, setReports] = useState([]);
  const [roomType, setRoomType] = useState('all');
  const [reportFilter, setReportFilter] = useState('all');
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const [outbox, setOutbox] = useState(getOutbox);
  const [overrides, setOverrides] = useState({});
  const [syncedRooms, setSyncedRooms] = useState({});
  const [syncingRooms, setSyncingRooms] = useState({});
  const [issueTypes, setIssueTypes] = useState({});
  const [notes, setNotes] = useState({});
  const [reportRoomId, setReportRoomId] = useState('');
  const [housekeepers, setHousekeepers] = useState(null);
  const [housekeepersLoading, setHousekeepersLoading] = useState(false);
  const [housekeepersError, setHousekeepersError] = useState('');
  const [housekeeperMenuRoomId, setHousekeeperMenuRoomId] = useState('');
  const [busyRoom, setBusyRoom] = useState('');
  const [error, setError] = useState('');
  const [reportError, setReportError] = useState('');
  const previousOutbox = useRef(getOutbox());

  const flushRoomChanges = useCallback(async roomIds => {
    const ids = [...new Set(roomIds.filter(Boolean))];
    setSyncingRooms(current => ids.reduce((next, id) => ({ ...next, [id]: true }), { ...current }));
    try {
      return await flushOutbox(sendStaffRequest, { uid: auth.currentUser?.uid || '' });
    } finally {
      setSyncingRooms(current => {
        const next = { ...current };
        ids.forEach(id => delete next[id]);
        return next;
      });
    }
  }, []);

  useEffect(() => subscribeCollection('rooms',
    snapshot => setRooms(snapshot.docs.map(item => ({ id: item.id, ...item.data() }))),
    loadError => {
      console.error('Housekeeping rooms could not be loaded:', loadError);
      setError('Rooms could not be loaded. Please reconnect and try again.');
    }), []);

  useEffect(() => {
    let active = true;
    let fallbackTimer;
    const loadReportsFromServer = async () => {
      try {
        const result = await sendStaffRequest('housekeeping-reports', { action: 'list-reports-get' });
        if (!active) return;
        setReports(Array.isArray(result.reports) ? result.reports : []);
        setReportError('');
      } catch (loadError) {
        if (!active) return;
        console.error('Maintenance reports could not be loaded from the staff API:', loadError);
        setReportError(loadError.message || 'Maintenance reports could not be loaded. Check your connection or permissions.');
      }
    };
    const uid = auth.currentUser?.uid;
    if (!uid) return () => { active = false; };
    const key = isHousekeeper ? `maintenanceReports:housekeeper:${uid}` : 'maintenanceReports:staff';
    const makeQuery = () => isHousekeeper
      ? query(collection(db, 'maintenanceReports'), where('status', '==', 'open'))
      : collection(db, 'maintenanceReports');
    const unsubscribe = subscribeLive(key, makeQuery, snapshot => {
      setReports(snapshot.docs.map(item => ({ id: item.id, ...item.data() })));
      setReportError('');
    }, loadError => {
      console.error('Maintenance reports could not be loaded:', loadError);
      setReportError('Loading maintenance reports through the staff service…');
      loadReportsFromServer();
      fallbackTimer = setInterval(loadReportsFromServer, 30000);
    });
    return () => {
      active = false;
      clearInterval(fallbackTimer);
      unsubscribe();
    };
  }, [isHousekeeper]);

  useEffect(() => subscribeOutbox(items => {
    const previous = previousOutbox.current;
    const currentIds = new Set(items.map(item => item.id));
    previous.filter(item => item.path === 'housekeeping'
      && item.body?.roomId
      && item.status === 'pending'
      && !currentIds.has(item.id))
      .forEach(item => setSyncedRooms(current => ({ ...current, [item.body.roomId]: Date.now() })));
    previousOutbox.current = items;
    setOutbox(items);
  }), []);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      const uid = auth.currentUser?.uid || '';
      const pendingRoomIds = getOutbox().filter(item => item.path === 'housekeeping'
        && item.status === 'pending'
        && (!item.uid || !uid || item.uid === uid))
        .map(item => item.body?.roomId);
      if (navigator.onLine === false || !pendingRoomIds.length) return;
      try {
        await flushRoomChanges(pendingRoomIds);
      } catch (syncError) {
        console.error('Housekeeping changes could not sync:', syncError);
        if (active) setError('Saved room changes could not sync right now. They remain queued and will retry automatically.');
      }
    };
    const setConnection = () => {
      const isOnline = navigator.onLine !== false;
      setOnline(isOnline);
      if (isOnline) sync();
    };
    window.addEventListener('online', setConnection);
    window.addEventListener('offline', setConnection);
    const timer = setInterval(sync, 30000);
    if (navigator.onLine !== false) sync();
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', setConnection);
      window.removeEventListener('offline', setConnection);
    };
  }, [flushRoomChanges]);

  useEffect(() => {
    setOverrides(current => {
      const next = { ...current };
      rooms.forEach(room => {
        const override = next[room.id];
        if (override && normalizeStatus(room.status) === override.status
          && (override.status !== 'maintenance' || (room.maintenanceNote || '') === override.maintenanceNote)) {
          delete next[room.id];
        }
      });
      outbox.filter(item => item.path === 'housekeeping' && item.status === 'failed' && item.body?.roomId)
        .forEach(item => { delete next[item.body.roomId]; });
      return next;
    });
  }, [rooms, outbox]);

  // Another tab (filter): close any open room menu or report form.
  useEffect(() => {
    setHousekeeperMenuRoomId('');
    setReportRoomId('');
  }, [filter]);

  useEffect(() => {
    if (!housekeeperMenuRoomId) return undefined;
    const closeOnEscape = event => {
      if (event.key === 'Escape') {
        setHousekeeperMenuRoomId('');
        setReportRoomId('');
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [housekeeperMenuRoomId]);

  const queuedByRoom = useMemo(() => {
    const pending = new Map();
    outbox.filter(item => item.path === 'housekeeping' && item.body?.roomId)
      .forEach(item => {
        const reportedRoom = item.body.action === 'report-issue'
          ? rooms.find(room => room.id === item.body.roomId)
          : null;
        const status = item.body.action === 'report-issue'
          ? (normalizeStatus(reportedRoom?.status) === 'occupied' ? 'occupied' : 'maintenance')
          : normalizeStatus(item.body.status);
        const maintenanceNote = item.body.action === 'report-issue' ? item.body.note : item.body.maintenanceNote;
        pending.set(item.body.roomId, { ...item, displayStatus: status, displayMaintenanceNote: maintenanceNote || '' });
      });
    return pending;
  }, [outbox, rooms]);

  const counts = useMemo(() => rooms.reduce((total, room) => {
    const queued = queuedByRoom.get(room.id);
    const status = queued?.status !== 'failed' && overrides[room.id]?.status
      ? overrides[room.id].status
      : queued?.status !== 'failed' && queued
        ? queued.displayStatus
        : normalizeStatus(room.status);
    total[status] = (total[status] || 0) + 1;
    return total;
  }, {}), [rooms, queuedByRoom, overrides]);

  const roomViews = useMemo(() => rooms
    .map(room => {
      const queued = queuedByRoom.get(room.id);
      const override = overrides[room.id];
      const failedQueue = queued?.status === 'failed';
      const status = failedQueue
        ? normalizeStatus(room.status)
        : override?.status || (queued ? queued.displayStatus : normalizeStatus(room.status));
      const maintenanceNote = failedQueue
        ? room.maintenanceNote || ''
        : override?.maintenanceNote ?? (queued?.displayMaintenanceNote ?? room.maintenanceNote ?? '');
      const assignedHousekeeperUid = failedQueue
        ? room.assignedHousekeeperUid || ''
        : override?.assignedHousekeeperUid ?? queued?.body?.housekeeperUid ?? room.assignedHousekeeperUid ?? '';
      const assignedHousekeeperName = failedQueue
        ? room.assignedHousekeeperName || ''
        : override?.assignedHousekeeperName ?? queued?.body?.housekeeperName ?? room.assignedHousekeeperName ?? '';
      return {
        ...room,
        displayStatus: status,
        displayMaintenanceNote: maintenanceNote,
        assignedHousekeeperUid,
        assignedHousekeeperName,
        queued,
      };
    }), [rooms, queuedByRoom, overrides]);

  const visibleRooms = useMemo(() => roomViews
    .filter(room => filter === 'all'
      || (filter === 'attention' && ['cleaning', 'maintenance'].includes(room.displayStatus))
      || room.displayStatus === filter)
    .filter(room => roomType === 'all' || room.type === roomType)
    .sort((a, b) => String(a.roomNumber || '').localeCompare(String(b.roomNumber || ''), undefined, { numeric: true })), [roomViews, filter, roomType]);
  const roomTypes = useMemo(() => [...new Set(rooms.map(room => String(room.type || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)), [rooms]);

  const setRoomStatus = async (room, status, housekeeperUid = '', notifyAllHousekeepers = false) => {
    if (busyRoom || room.displayStatus === 'occupied') return;
    if (status === 'cleaning' && navigator.onLine === false) {
      setError('Connect to the internet to notify housekeepers. Cleaning requests are not queued while offline.');
      return;
    }
    if (status === 'cleaning' && !housekeeperUid && !notifyAllHousekeepers) {
      setError('Choose an active housekeeper with notifications enabled before sending a cleaning request.');
      return;
    }

    setError('');
    setBusyRoom(room.id);
    setSyncedRooms(current => {
      const next = { ...current };
      delete next[room.id];
      return next;
    });
    const assignedHousekeeper = housekeepers?.find(person => person.uid === housekeeperUid);
    const override = {
      status,
      maintenanceNote: '',
      assignedHousekeeperUid: status === 'cleaning' ? housekeeperUid : '',
      assignedHousekeeperName: status === 'cleaning' ? assignedHousekeeper?.name || '' : '',
    };
    setOverrides(current => ({ ...current, [room.id]: override }));
    try {
      const body = {
        action: 'set-room-status',
        roomId: room.id,
        status,
        ...(status === 'cleaning' ? {
          ...(notifyAllHousekeepers
            ? { notifyAllHousekeepers: true }
            : { housekeeperUid, housekeeperName: assignedHousekeeper?.name || '' }),
        } : {}),
      };
      if (status === 'cleaning') {
        await sendStaffRequest('housekeeping', body);
      } else {
        const queued = enqueue('housekeeping', body, 'POST', auth.currentUser?.uid || '');
        if (!getOutbox().some(item => item.id === queued.id)) {
          throw new Error('This device could not save the update for offline sync. Check available storage and try again.');
        }
        if (navigator.onLine !== false) {
          await flushRoomChanges([room.id]);
        }
      }
      setHousekeeperMenuRoomId('');
      setReportRoomId('');
    } catch (requestError) {
      console.error('Housekeeping room update failed:', requestError);
      setOverrides(current => {
        const next = { ...current };
        delete next[room.id];
        return next;
      });
      setError(requestError.message || `Room ${room.roomNumber} could not be updated.`);
    } finally {
      setBusyRoom('');
    }
  };

  const loadHousekeepers = async () => {
    if (housekeepers !== null || housekeepersLoading) return;
    setHousekeepersLoading(true);
    setHousekeepersError('');
    try {
      const result = await sendStaffRequest('housekeeping', { action: 'list-housekeepers-get' });
      if (!Array.isArray(result.housekeepers)) throw new Error('The active housekeeper list could not be read.');
      setHousekeepers(result.housekeepers);
    } catch (loadError) {
      console.error('Housekeeper list could not be loaded:', loadError);
      setHousekeepersError(loadError.message || 'Housekeeper accounts could not be loaded. Please try again.');
    } finally {
      setHousekeepersLoading(false);
    }
  };

  const openHousekeeperMenu = roomId => {
    setReportRoomId('');
    setHousekeeperMenuRoomId(roomId);
    const room = roomViews.find(item => item.id === roomId);
    if (room?.displayStatus === 'available' && !isHousekeeper) loadHousekeepers();
  };

  const toggleHousekeeperMenu = roomId => {
    if (housekeeperMenuRoomId === roomId) {
      setHousekeeperMenuRoomId('');
      setReportRoomId('');
    } else {
      openHousekeeperMenu(roomId);
    }
  };

  const primaryRoomAction = room => {
    if (room.displayStatus === 'available' && !isHousekeeper) {
      setRoomStatus(room, 'cleaning', '', true);
    } else if (room.displayStatus === 'cleaning'
      && (!isHousekeeper || !room.assignedHousekeeperUid || room.assignedHousekeeperUid === auth.currentUser?.uid)) {
      setRoomStatus(room, 'available');
    } else if (room.displayStatus === 'maintenance' && !isHousekeeper) {
      const report = reports.find(item => item.id === room.maintenanceReportId)
        || reports.find(item => (room.openMaintenanceReportIds || []).includes(item.id));
      if (report) resolveReport(report.id, room.id);
      else setRoomStatus(room, 'available');
    }
  };

  const submitReport = async room => {
    if (busyRoom) return;
    const issueType = issueTypes[room.id] || '';
    const note = String(notes[room.id] || '').trim();
    if (!issueType || note.length < 3) {
      setError(`Choose an issue type and describe the problem for Room ${room.roomNumber}.`);
      return;
    }

    setError('');
    setBusyRoom(room.id);
    setSyncedRooms(current => {
      const next = { ...current };
      delete next[room.id];
      return next;
    });
    setOverrides(current => ({
      ...current,
      [room.id]: {
        status: room.displayStatus === 'occupied' ? 'occupied' : 'maintenance',
        maintenanceNote: note,
      },
    }));
    try {
      const body = {
        action: 'report-issue',
        roomId: room.id,
        roomNumber: room.roomNumber,
        issueType,
        note,
      };
      const queued = enqueue('housekeeping', body, 'POST', auth.currentUser?.uid || '');
      if (!getOutbox().some(item => item.id === queued.id)) {
        throw new Error('This device could not save the report for offline sync. Check available storage and try again.');
      }
      if (navigator.onLine !== false) {
        await flushRoomChanges([room.id]);
      }
      // Sent (or saved to send): close the menu and clear the form.
      setHousekeeperMenuRoomId('');
      setReportRoomId('');
      setIssueTypes(current => { const next = { ...current }; delete next[room.id]; return next; });
      setNotes(current => { const next = { ...current }; delete next[room.id]; return next; });
    } catch (requestError) {
      console.error('Housekeeping maintenance report failed:', requestError);
      setOverrides(current => {
        const next = { ...current };
        delete next[room.id];
        return next;
      });
      setError(requestError.message || `A report for Room ${room.roomNumber} could not be saved.`);
    } finally {
      setBusyRoom('');
    }
  };

  const retryRoomSync = async room => {
    if (!room.queued || navigator.onLine === false) return;
    retryItem(room.queued.id);
    setError('');
    try {
      await flushRoomChanges([room.id]);
    } catch (syncError) {
      console.error('Housekeeping retry failed:', syncError);
      setError(syncError.message || `Room ${room.roomNumber} could not sync.`);
    }
  };

  const resolveReport = async (reportId, roomId) => {
    if (busyRoom) return;
    setError('');
    setBusyRoom(roomId || reportId);
    try {
      await sendStaffRequest('housekeeping-reports', { action: 'resolve-report', reportId });
    } catch (requestError) {
      console.error('Maintenance report resolution failed:', requestError);
      setError(requestError.message || 'The maintenance report could not be resolved.');
    } finally {
      setBusyRoom('');
    }
  };

  const localReports = useMemo(() => outbox
    .filter(item => item.path === 'housekeeping'
      && item.body?.action === 'report-issue'
      && (!auth.currentUser?.uid || !item.uid || item.uid === auth.currentUser.uid))
    .map(item => ({
      id: item.id,
      roomId: item.body.roomId,
      roomNumber: item.body.roomNumber || rooms.find(room => room.id === item.body.roomId)?.roomNumber || item.body.roomId,
      issueType: item.body.issueType,
      note: item.body.note,
      reportedByName: 'You',
      reportedByRole: isHousekeeper ? 'Housekeeper' : window.location.pathname.startsWith('/receptionist') ? 'Receptionist' : 'Admin',
      reportedAt: item.createdAt,
      status: 'pending',
      syncError: item.error,
    })), [outbox, rooms, isHousekeeper]);

  const visibleReports = useMemo(() => {
    const serverIds = new Set(reports.map(report => report.id));
    return [...reports, ...localReports.filter(report => !serverIds.has(report.id))]
      .filter(report => reportFilter === 'all'
        || (reportFilter === 'open' && ['open', 'pending'].includes(report.status))
        || (reportFilter === 'resolved' && report.status === 'resolved'))
      .sort((a, b) => reportDate(b.reportedAt) - reportDate(a.reportedAt));
  }, [reports, localReports, reportFilter]);

  const palette = dark
    ? { bg: '#020b09', card: '#1c1c1c', border: '#282827', text: '#e8e8d8', muted: '#a3a393' }
    : { bg: '#f4f6f4', card: '#ffffff', border: '#e5e7eb', text: '#1f2937', muted: '#6b7280' };

  const roomCardVariants = {
    rest: { scale: 1, y: 0 },
    hover: shouldAnimate
      ? { scale: 1.02, y: -4, transition: { type: 'spring', stiffness: 400, damping: 28, mass: 0.6 } }
      : { scale: 1, y: 0 },
  };
  const roomImageVariants = {
    rest: { scale: 1 },
    hover: { scale: shouldAnimate ? 1.05 : 1 },
  };

  const content = (
      <main className={`housekeeping-page${embedded ? ' housekeeping-embedded' : ''}`} data-dark={dark ? 'true' : 'false'} style={{ background: palette.bg, color: palette.text, fontFamily: "'Poppins', sans-serif" }}>
        <header className="housekeeping-header">
          <div>
            <div className="housekeeping-eyebrow">STAFF · ROOMS</div>
            <h1>{isHousekeeper ? 'All rooms' : 'Housekeeping & Maintenance'}</h1>
            <p>{isHousekeeper ? 'Browse every room, finish your assigned cleaning, and report any issue.' : 'Review room readiness and the latest maintenance reports.'}</p>
          </div>
          {!isHousekeeper && <div className={`housekeeping-connection ${online ? 'is-online' : 'is-offline'}`} role="status">
            <span aria-hidden="true" className="housekeeping-connection-dot" />
            {online ? 'Online · Sync enabled' : 'Offline · Changes saved on this device'}
          </div>}
        </header>

        <section className="housekeeping-filters" aria-label="Filter rooms">
          {FILTERS.map(item => (
            <button key={item.id} type="button" aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={`housekeeping-filter ${filter === item.id ? 'is-active' : ''}`}>
              {item.label}
              <span>{item.id === 'all' ? rooms.length : item.id === 'attention'
                ? (counts.cleaning || 0) + (counts.maintenance || 0)
                : counts[item.id] || 0}</span>
            </button>
          ))}
          {!isHousekeeper && <label className="housekeeping-type-filter">
            Room type
            <select aria-label="Filter by room type" value={roomType} onChange={event => setRoomType(event.target.value)}>
              <option value="all">All types</option>
              {roomTypes.map(type => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>}
        </section>

        {error && <div className="housekeeping-error" role="alert">{error}</div>}
        {!online && (
          <div className="housekeeping-offline-note">
            Updates and reports appear immediately on this phone. Pending changes are sent automatically when the connection returns.
          </div>
        )}

        <section className="housekeeping-grid" aria-label="Room list">
          {visibleRooms.map(room => {
            const isOccupied = room.displayStatus === 'occupied';
            const failed = room.queued?.status === 'failed';
            const syncLabel = room.queued
              ? syncingRooms[room.id]
                ? 'Syncing…'
                : room.queued.error
                  ? `Sync failed: ${room.queued.error}`
                  : failed
                    ? 'Sync failed. Retry required.'
                    : online
                      ? 'Waiting to sync'
                      : 'Saved on this device · Waiting for internet'
              : (syncedRooms[room.id] ? 'Synced' : '');
            const maintenanceReport = reports.find(report => report.id === room.maintenanceReportId)
              || reports.find(report => (room.openMaintenanceReportIds || []).includes(report.id));
            const photoUrl = resolveRoomImage(room);
            const roomNumber = room.roomNumber || room.id;
            const primaryAction = room.displayStatus === 'available' && !isHousekeeper
              ? { label: `Notify all housekeepers to clean Room ${roomNumber}`, Icon: Bell }
              : room.displayStatus === 'cleaning'
                && (!isHousekeeper || !room.assignedHousekeeperUid || room.assignedHousekeeperUid === auth.currentUser?.uid)
                ? { label: `Mark Room ${roomNumber} available`, Icon: Check }
                : room.displayStatus === 'maintenance' && !isHousekeeper
                  ? { label: `Resolve maintenance for Room ${roomNumber}`, Icon: Wrench }
                  : null;
            return (
              <motion.article key={room.id} className="housekeeping-card"
                initial="rest" whileHover="hover" variants={roomCardVariants}
                style={{ background: palette.card, borderColor: palette.border }}>
                {photoUrl
                  ? <motion.img className="housekeeping-room-photo" src={photoUrl} alt={`Room ${roomNumber}`}
                    loading="lazy" variants={roomImageVariants}
                    transition={{ type: 'spring', stiffness: 300, damping: 30 }} />
                  : <div className="housekeeping-room-photo-fallback" aria-hidden="true">
                    <i className="ti ti-bed" />
                  </div>}
                <div className="housekeeping-room-image-overlay" aria-hidden="true" />
                <div className="housekeeping-room-bottom-glow" aria-hidden="true" />
                <div className="housekeeping-room-copy">
                  <div className="housekeeping-room-heading">
                    <div className={`housekeeping-room-status-chip status-${room.displayStatus}`}>
                      <span className={`housekeeping-room-status-dot status-${room.displayStatus}`}
                        title={statusLabel(room.displayStatus)} aria-label={statusLabel(room.displayStatus)} />
                      <span>{statusLabel(room.displayStatus)}</span>
                    </div>
                    <h2>Room {room.roomNumber || room.id}</h2>
                    <p>{room.type || 'Room'}{room.floor ? ` · ${room.floor === 'ground' ? 'Ground floor' : room.floor === 'upper' ? 'Upper floor' : room.floor}` : ''}</p>
                    {/* Sync state stays visible on the card once the menu is closed. */}
                    {syncLabel && housekeeperMenuRoomId !== room.id && (
                      <span className={`housekeeping-card-sync ${failed || room.queued?.error ? 'sync-failed' : syncedRooms[room.id] && !room.queued ? 'sync-done' : ''}`} role="status">{syncLabel}</span>
                    )}
                  </div>
                  <div className="housekeeping-room-icons">
                    {primaryAction && (
                      <button type="button" className="housekeeping-icon-button" aria-label={primaryAction.label}
                        title={primaryAction.label}
                        disabled={Boolean(busyRoom) || (!online && room.displayStatus === 'available')}
                        onClick={() => primaryRoomAction(room)}>
                        <primaryAction.Icon size={18} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                    )}
                    <div className="housekeeping-housekeeper-picker">
                      <button type="button" className="housekeeping-icon-button" aria-label={`More room actions for Room ${room.roomNumber || room.id}`}
                        aria-expanded={housekeeperMenuRoomId === room.id}
                        onClick={() => toggleHousekeeperMenu(room.id)}>
                        <MoreHorizontal size={20} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                      {housekeeperMenuRoomId === room.id && (
                        <div className="housekeeping-housekeeper-menu" aria-label={`Actions for Room ${roomNumber}`}>
                          {room.displayStatus === 'available' && !isHousekeeper && (
                            <>
                              <strong>Notify one housekeeper</strong>
                              <p>The bell alerts everyone. Choose one person here to assign only them.</p>
                              {housekeepersLoading && <div role="status">Loading accounts…</div>}
                              {housekeepersError && <div className="housekeeping-menu-error" role="alert">{housekeepersError}</div>}
                              {!housekeepersLoading && !housekeepersError && housekeepers?.length === 0 && (
                                <div className="housekeeping-menu-empty">No active housekeeper accounts found.</div>
                              )}
                              {housekeepers?.length > 0 && <div className="housekeeping-housekeeper-list" role="group" aria-label="Active housekeepers">
                                {housekeepers.map(person => (
                                  <button key={person.uid} type="button"
                                    aria-label={`Notify ${person.name} to clean Room ${roomNumber}`}
                                    disabled={!person.notificationsEnabled || Boolean(busyRoom)}
                                    onClick={() => setRoomStatus(room, 'cleaning', person.uid)}>
                                    <span>{person.name}{person.email ? <small>{person.email}</small> : null}</span>
                                    <small>{person.notificationsEnabled ? 'Send cleaning request' : 'Notifications off'}</small>
                                  </button>
                                ))}
                              </div>}
                            </>
                          )}
                          {room.displayStatus === 'maintenance' && room.displayMaintenanceNote && (
                            <p className="housekeeping-menu-note">
                              {maintenanceReport && <strong>{ISSUE_TYPES.find(item => item.id === maintenanceReport.issueType)?.label || 'Issue'}: </strong>}
                              {maintenanceReport?.note || room.displayMaintenanceNote}
                            </p>
                          )}
                          {room.displayStatus === 'maintenance' && !isHousekeeper && (
                            <>
                              {room.queued?.body.action === 'report-issue'
                                ? <div className="housekeeping-menu-empty">Waiting for the report to sync.</div>
                                : null}
                            </>
                          )}
                          {room.displayStatus === 'maintenance' && isHousekeeper && (
                            <p className="housekeeping-menu-note">This room is out of order. Staff must resolve its open reports.</p>
                          )}
                          {isOccupied && <p className="housekeeping-menu-note">This room will stay marked Occupied while staff review the issue.</p>}
                          <>
                            <button type="button" className="housekeeping-menu-action housekeeping-report-toggle"
                              aria-expanded={reportRoomId === room.id}
                              onClick={() => setReportRoomId(current => current === room.id ? '' : room.id)}>
                              {reportRoomId === room.id ? 'Cancel issue report' : 'Report issue'}
                            </button>
                            {reportRoomId === room.id && <div className="housekeeping-report">
                              <label htmlFor={`issue-${room.id}`}>Issue type</label>
                              <select id={`issue-${room.id}`} aria-label={`Maintenance issue type for Room ${roomNumber}`}
                                value={issueTypes[room.id] || ''}
                                onChange={event => setIssueTypes(current => ({ ...current, [room.id]: event.target.value }))}>
                                <option value="">Select issue type</option>
                                {ISSUE_TYPES.map(issue => <option key={issue.id} value={issue.id}>{issue.label}</option>)}
                              </select>
                              <textarea aria-label={`Maintenance note for Room ${roomNumber}`}
                                value={notes[room.id] || ''}
                                onChange={event => setNotes(current => ({ ...current, [room.id]: event.target.value }))}
                                placeholder="Describe the problem" maxLength={500} rows={2} />
                              <button type="button" className="housekeeping-danger" disabled={Boolean(busyRoom)}
                                onClick={() => submitReport(room)}>
                                {busyRoom === room.id ? 'Saving…' : isOccupied ? 'Report issue to staff' : 'Report & Block Room'}
                              </button>
                            </div>}
                          </>
                          {room.assignedHousekeeperName && room.displayStatus === 'cleaning' && (
                            <p className="housekeeping-menu-note">Assigned to {room.assignedHousekeeperName}</p>
                          )}
                          {syncLabel && <div className={`housekeeping-sync ${failed || room.queued?.error ? 'sync-failed' : syncedRooms[room.id] && !room.queued ? 'sync-done' : ''}`} role="status">{syncLabel}</div>}
                          {(room.queued?.error || failed) && canRetryQueuedRoom(room.queued) && !syncingRooms[room.id] && (
                            <button type="button" className="housekeeping-menu-action housekeeping-retry" disabled={!online}
                              onClick={() => retryRoomSync(room)}>
                              {online ? 'Retry sync' : 'Reconnect to retry'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </motion.article>
            );
          })}
          {!visibleRooms.length && (
            <div className="housekeeping-empty" style={{ borderColor: palette.border, color: palette.muted }}>
              No rooms match this filter.
            </div>
          )}
        </section>

        {!isHousekeeper && <section className="housekeeping-reports" aria-labelledby="maintenance-reports-heading">
          <div className="housekeeping-reports-heading">
            <div>
              <div className="housekeeping-eyebrow">SHARED STAFF INBOX</div>
              <h2 id="maintenance-reports-heading">{isHousekeeper ? 'My maintenance reports' : 'Maintenance reports'}</h2>
              <p>{isHousekeeper ? 'Track reports you submitted.' : 'Reports from housekeepers are shared here in real time.'}</p>
            </div>
            <div className="housekeeping-report-filters" aria-label="Filter maintenance reports">
              {[
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Open' },
                { id: 'resolved', label: 'Resolved' },
              ].map(item => (
                <button key={item.id} type="button" aria-pressed={reportFilter === item.id}
                  className={`housekeeping-filter ${reportFilter === item.id ? 'is-active' : ''}`}
                  onClick={() => setReportFilter(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {reportError && <div className="housekeeping-error" role="alert">{reportError}</div>}
          {visibleReports.length ? (
            <div className="housekeeping-report-list">
              {visibleReports.map(report => {
                const issue = ISSUE_TYPES.find(item => item.id === report.issueType)?.label || report.issueType || 'Maintenance';
                const pending = report.status === 'pending';
                return (
                  <article key={report.id} className="housekeeping-report-card" style={{ background: palette.card, borderColor: palette.border }}>
                    <div className="housekeeping-report-card-top">
                      <div>
                        <h3>Room {report.roomNumber || report.roomId}</h3>
                        <p>{issue} · {reportDate(report.reportedAt).toLocaleString()}</p>
                      </div>
                      <span className={`housekeeping-status ${report.status === 'resolved' ? 'status-available' : pending ? 'status-cleaning' : 'status-maintenance'}`}>
                        {pending ? 'Saved Offline (Pending Sync)' : report.status === 'resolved' ? 'Resolved' : 'Open'}
                      </span>
                    </div>
                    <p className="housekeeping-report-note">{report.note}</p>
                    <div className="housekeeping-report-meta">
                      Reported by {report.reportedByName || 'Staff member'}{report.reportedByRole ? ` · ${report.reportedByRole}` : ''}
                    </div>
                    {report.syncError && <div className="housekeeping-report-meta">Retrying: {report.syncError}</div>}
                    {!isHousekeeper && report.status === 'open' && (
                      <button type="button" className="housekeeping-primary housekeeping-resolve-button" disabled={Boolean(busyRoom)}
                        onClick={() => resolveReport(report.id, report.roomId)}>
                        {busyRoom === report.roomId ? 'Saving…' : 'Mark Resolved & Release Room'}
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="housekeeping-empty" style={{ borderColor: palette.border, color: palette.muted }}>
              No {reportFilter === 'all' ? '' : `${reportFilter} `}maintenance reports.
            </div>
          )}
        </section>}
      </main>
  );
  return embedded ? content : <PageLayout>{content}</PageLayout>;
}

import { adminDb, FieldValue } from '../lib/firebaseAdmin';
import { logActivity } from '../lib/activityLog';
import { runOnce } from '../lib/offlineRequests';
import { verifyStaff } from '../lib/verifyStaff';
import { sendStaffPush } from '../lib/staffPush';

const MAX_NOTE_LENGTH = 500;
const HOUSEKEEPING_ROLES = ['admin', 'receptionist', 'housekeeper'];
const ISSUE_TYPES = ['air-conditioning', 'plumbing', 'electrical', 'other'];
const cleanRequestId = value => String(value || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
const HOUSEKEEPER_UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function requestError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function reportIssue(staff, body) {
  const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
  const issueType = typeof body.issueType === 'string' ? body.issueType.trim() : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!roomId || roomId.length > 128 || !ISSUE_TYPES.includes(issueType) || note.length < 3 || note.length > MAX_NOTE_LENGTH) {
    throw requestError('Provide a room, issue type, and a note between 3 and 500 characters.', 400);
  }

  const requestId = cleanRequestId(body.offlineRequestId);
  const reportId = requestId
    ? `${staff.uid}_${requestId}`
    : adminDb.collection('maintenanceReports').doc().id;
  const reportRef = adminDb.collection('maintenanceReports').doc(reportId);
  const roomRef = adminDb.collection('rooms').doc(roomId);
  const result = await adminDb.runTransaction(async transaction => {
    const reportSnapshot = await transaction.get(reportRef);
    if (reportSnapshot.exists) return { roomId, reportId, status: 'open', alreadySaved: true };

    const roomSnapshot = await transaction.get(roomRef);
    if (!roomSnapshot.exists) throw requestError('This room no longer exists.', 404);
    const room = roomSnapshot.data() || {};
    const occupied = String(room.status || '').trim().toLowerCase() === 'occupied';

    transaction.create(reportRef, {
      roomId,
      roomNumber: String(room.roomNumber || roomId).slice(0, 80),
      issueType,
      note,
      reportedByUid: staff.uid,
      reportedByName: staff.name || staff.email || 'Staff member',
      reportedByRole: staff.role,
      reportedAt: FieldValue.serverTimestamp(),
      status: 'open',
    });
    transaction.update(roomRef, {
      ...(!occupied ? { status: 'maintenance' } : {}),
      maintenanceNote: note,
      maintenanceReportId: reportId,
      openMaintenanceReportIds: FieldValue.arrayUnion(reportId),
      ...(!occupied ? { assignedHousekeeperUid: '', assignedHousekeeperName: '' } : {}),
      statusUpdatedAt: FieldValue.serverTimestamp(),
      statusUpdatedBy: staff.uid,
    });
    return { roomId, roomNumber: String(room.roomNumber || roomId).slice(0, 80), reportId, status: 'open' };
  });
  if (!result.alreadySaved) {
    await sendStaffPush({
      roles: ['admin', 'receptionist'],
      title: `Maintenance · Room ${result.roomNumber || roomId}`,
      body: `${issueType.replace('-', ' ')}: ${note}`,
      url: '/admin/housekeeping',
    });
    await logActivity(staff, {
      action: 'maintenance_report_created',
      summary: `Reported a ${issueType.replace('-', ' ')} issue in Room ${roomId.slice(0, 40)}`,
      details: { roomId, reportId, issueType, note },
    });
  }
  return result;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!adminDb) return res.status(503).json({ error: 'Room status service is unavailable.' });

  const staff = await verifyStaff(req, { allowedRoles: HOUSEKEEPING_ROLES });
  if (!staff) return res.status(401).json({ error: 'Please sign in with an active staff account.' });

  const body = req.body || {};
  if (body.action === 'list-housekeepers-get') {
    if (staff.role === 'housekeeper') return res.status(403).json({ error: 'Only receptionists and administrators can select a housekeeper.' });
    try {
      const now = Date.now();
      const [usersSnapshot, tokensSnapshot] = await Promise.all([
        adminDb.collection('users').where('role', '==', 'housekeeper').get(),
        adminDb.collection('staffPushTokens').where('role', '==', 'housekeeper').get(),
      ]);
      const notificationUids = new Set(tokensSnapshot.docs
        .filter(doc => Number(doc.data().expiresAt || 0) > now)
        .map(doc => doc.data().uid));
      const housekeepers = usersSnapshot.docs
        .filter(doc => {
          const user = doc.data() || {};
          return String(user.status || 'active').trim().toLowerCase() === 'active'
            && Number(user.loginLockedUntil || 0) <= now;
        })
        .map(doc => {
          const user = doc.data() || {};
          return {
            uid: doc.id,
            name: String(user.name || user.displayName || user.email || 'Housekeeper').slice(0, 120),
            email: String(user.email || '').slice(0, 254),
            notificationsEnabled: notificationUids.has(doc.id),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ housekeepers });
    } catch (error) {
      console.error('Active housekeepers could not be loaded:', error);
      return res.status(500).json({ error: 'Housekeeper accounts could not be loaded. Please try again.' });
    }
  }

  if (body.action === 'report-issue') {
    try {
      const result = await reportIssue(staff, body);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(result);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      console.error('Could not save a maintenance report:', error);
      return res.status(500).json({ error: 'Could not save this maintenance report. Please try again.' });
    }
  }

  const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
  const status = body.status === 'out-of-order' ? 'maintenance' : body.status;
  const notifyAllHousekeepers = body.notifyAllHousekeepers === true;
  if (notifyAllHousekeepers && (status !== 'cleaning' || staff.role === 'housekeeper')) {
    return res.status(staff.role === 'housekeeper' ? 403 : 400).json({
      error: staff.role === 'housekeeper'
        ? 'Only administrators and receptionists can notify all housekeepers.'
        : 'A broadcast notification is only valid for a cleaning request.',
    });
  }
  const maintenanceNote = typeof body.maintenanceNote === 'string' ? body.maintenanceNote.trim() : '';
  if (body.action !== 'set-room-status'
    || !roomId || roomId.length > 128
    || !['available', 'cleaning', 'maintenance'].includes(status)
    || maintenanceNote.length > MAX_NOTE_LENGTH
    || (status === 'maintenance' && !maintenanceNote)) {
    return res.status(400).json({ error: 'Provide a room, a valid status, and a maintenance note when reporting an issue.' });
  }

  let selectedHousekeeper = null;
  if (status === 'cleaning' && staff.role !== 'housekeeper') {
    try {
      if (notifyAllHousekeepers) {
        const [usersSnapshot, tokensSnapshot] = await Promise.all([
          adminDb.collection('users').where('role', '==', 'housekeeper').get(),
          adminDb.collection('staffPushTokens').where('role', '==', 'housekeeper').get(),
        ]);
        const now = Date.now();
        const activeUids = new Set(usersSnapshot.docs
          .filter(doc => {
            const user = doc.data() || {};
            return String(user.status || 'active').trim().toLowerCase() === 'active'
              && Number(user.loginLockedUntil || 0) <= now;
          })
          .map(doc => doc.id));
        const hasRecipient = tokensSnapshot.docs.some(doc => {
          const token = doc.data() || {};
          return activeUids.has(token.uid)
            && token.role === 'housekeeper'
            && Number(token.expiresAt || 0) > now;
        });
        if (!hasRecipient) {
          return res.status(409).json({ error: 'No active housekeepers are set up to receive notifications.' });
        }
      } else {
        const housekeeperUid = typeof body.housekeeperUid === 'string' ? body.housekeeperUid.trim() : '';
        if (!HOUSEKEEPER_UID_PATTERN.test(housekeeperUid)) {
          return res.status(400).json({ error: 'Choose an active housekeeper to notify.' });
        }
        const housekeeperRef = adminDb.collection('users').doc(housekeeperUid);
        const [userSnapshot, registrationsSnapshot] = await Promise.all([
          housekeeperRef.get(),
          adminDb.collection('staffPushTokens').where('uid', '==', housekeeperUid).get(),
        ]);
        const user = userSnapshot.data() || {};
        const canReceiveNotification = registrationsSnapshot.docs.some(doc => {
          const registration = doc.data() || {};
          return registration.role === 'housekeeper' && Number(registration.expiresAt || 0) > Date.now();
        });
        if (!userSnapshot.exists || String(user.role || '').trim().toLowerCase() !== 'housekeeper'
          || String(user.status || 'active').trim().toLowerCase() !== 'active'
          || Number(user.loginLockedUntil || 0) > Date.now()) {
          return res.status(409).json({ error: 'That housekeeper account is no longer active. Choose another account.' });
        }
        if (!canReceiveNotification) {
          return res.status(409).json({ error: 'That housekeeper has no active notification setup. Choose another account.' });
        }
        selectedHousekeeper = {
          uid: housekeeperUid,
          name: String(user.name || user.displayName || user.email || 'Housekeeper').slice(0, 120),
        };
      }
    } catch (error) {
      console.error('Housekeeper notification recipients could not be verified:', error);
      return res.status(500).json({ error: 'Housekeeper notification recipients could not be verified. Please try again.' });
    }
  }

  try {
    const roomRef = adminDb.collection('rooms').doc(roomId);
    const result = await runOnce(staff, body.offlineRequestId, async () => {
      return adminDb.runTransaction(async transaction => {
        const roomSnapshot = await transaction.get(roomRef);
        if (!roomSnapshot.exists) throw requestError('This room no longer exists.', 404);
        const room = roomSnapshot.data() || {};
        const storedStatus = String(room.status || '').trim().toLowerCase();
        const currentStatus = storedStatus === 'vacant' ? 'available' : storedStatus;
        if (currentStatus === 'occupied') {
          throw requestError('An occupied room cannot be updated from housekeeping.', 409);
        }
        const openReportIds = Array.isArray(room.openMaintenanceReportIds) ? room.openMaintenanceReportIds : [];
        if (openReportIds.length && status !== 'maintenance') {
          throw requestError('Resolve the open maintenance reports before changing this room status.', 409);
        }
        if (staff.role !== 'housekeeper' && status === 'cleaning' && currentStatus === 'cleaning') {
          if ((notifyAllHousekeepers && !room.assignedHousekeeperUid)
            || (selectedHousekeeper && room.assignedHousekeeperUid === selectedHousekeeper.uid)) {
            return {
              roomId,
              roomNumber: room.roomNumber || roomId,
              status,
              maintenanceNote: '',
              assignedHousekeeperUid: room.assignedHousekeeperUid || '',
              assignedHousekeeperName: room.assignedHousekeeperName || '',
              alreadySaved: true,
            };
          }
          throw requestError('This room is already assigned for cleaning. Refresh the room list before notifying someone else.', 409);
        }
        if (staff.role === 'housekeeper') {
          if (status === 'available' && currentStatus === 'available') {
            return { roomId, roomNumber: room.roomNumber || roomId, status, maintenanceNote: '', alreadySaved: true };
          }
          if (status !== 'available' || currentStatus !== 'cleaning') {
            throw requestError('Housekeepers can only mark a cleaning room as available. Report maintenance issues instead.', 403);
          }
          if (room.assignedHousekeeperUid && room.assignedHousekeeperUid !== staff.uid) {
            throw requestError('Only the assigned housekeeper can mark this room available.', 403);
          }
        } else if (status === 'cleaning' && !['available', 'cleaning'].includes(currentStatus)) {
          throw requestError('Only an available room can be sent for cleaning.', 409);
        }

        transaction.update(roomRef, {
          status,
          maintenanceNote: status === 'maintenance' ? maintenanceNote : '',
          assignedHousekeeperUid: status === 'cleaning' ? selectedHousekeeper?.uid || '' : '',
          assignedHousekeeperName: status === 'cleaning' ? selectedHousekeeper?.name || '' : '',
          statusUpdatedAt: FieldValue.serverTimestamp(),
          statusUpdatedBy: staff.uid,
        });
        return {
          roomId,
          roomNumber: room.roomNumber || roomId,
          status,
          maintenanceNote: status === 'maintenance' ? maintenanceNote : '',
          assignedHousekeeperUid: status === 'cleaning' ? selectedHousekeeper?.uid || '' : '',
          assignedHousekeeperName: status === 'cleaning' ? selectedHousekeeper?.name || '' : '',
        };
      });
    });
    if (!result.alreadySaved) {
      if (staff.role !== 'housekeeper' && status === 'cleaning') {
        const title = `Room ${result.roomNumber} needs cleaning`;
        const bodyText = 'Please clean and inspect this room, then mark it Available.';
        await Promise.all([
          sendStaffPush({
            roles: ['housekeeper'],
            ...(!notifyAllHousekeepers ? { userIds: [selectedHousekeeper.uid] } : {}),
            title,
            body: bodyText,
            url: '/housekeeper/housekeeping',
          }),
          sendStaffPush({
            roles: ['admin', 'receptionist'],
            title,
            body: bodyText,
            url: '/admin/housekeeping',
          }),
        ]);
      }
      await logActivity(staff, {
        action: 'room_status_changed',
        summary: `Changed Room ${String(result.roomNumber || roomId).slice(0, 40)} to ${status === 'maintenance' ? 'Out of Order' : status}`,
        details: { roomId, status, maintenanceNote: status === 'maintenance' ? maintenanceNote : '' },
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Could not update housekeeping room status:', error);
    return res.status(500).json({ error: 'Could not update this room. Please try again.' });
  }
}

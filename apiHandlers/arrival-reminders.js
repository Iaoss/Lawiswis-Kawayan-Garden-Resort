// Daily jobs (Vercel cron, see vercel.json: 9 AM and 6 PM Philippine time).
//
// Every run: emails guests whose check-in is tomorrow (once each; the
// evening run catches bookings made after the morning run), and switches
// off promo codes whose end date has passed.
// Morning run only:
//   - no-shows: confirmed/pending bookings whose check-in date has passed
//     without a check-in are cancelled as no-shows (the policy fee applies);
//   - unpaid online bookings whose room hold ran out a day ago or more are
//     cancelled ("not paid in time");
//   - a backup of the data (restorable .json.gz file + readable PDF report)
//     is emailed to the resort's Gmail.
//
// Vercel calls this with the CRON_SECRET password (set it in the Vercel
// project's environment variables).
import zlib from 'zlib';
import crypto from 'crypto';
import { adminDb, FieldValue } from '../lib/firebaseAdmin';
import { sendArrivalReminderEmail, sendBackupEmail } from '../lib/email';
import { cancelBooking, canMarkNoShow } from '../lib/cancelBooking';
import { logActivity } from '../lib/activityLog';
import { getHoldExpiresMs } from '../src/lib/unpaidBookings';
import { isPromoExpired } from '../lib/promoPolicy';
import { ID_PHOTO_COLLECTION } from '../src/lib/discountReview';
import { BACKUP_FORMAT, readBackupData } from '../lib/backupData';
import { backupIdFor, buildBackupPdf } from '../lib/backupReport';
import { verifyStaff } from '../lib/verifyStaff';

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const SYSTEM = { uid: 'system', name: 'Automatic daily check', email: '', role: 'system' };

const manilaKey = (offsetDays = 0) => {
  const date = new Date(Date.now() + MANILA_OFFSET_MS);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
};
const ref = id => `#${String(id).slice(0, 8).toUpperCase()}`;
const peso = value => `₱${Number(value || 0).toLocaleString('en-PH')}`;

async function sendReminders() {
  const target = manilaKey(1);
  let sent = 0;
  let failed = 0;
  const snapshot = await adminDb.collection('reservations').where('checkIn', '==', target).get();
  for (const document of snapshot.docs) {
    const reservation = document.data();
    const email = reservation.email || reservation.guestEmail;
    if (!email || reservation.status !== 'confirmed' || reservation.arrivalReminderSent) continue;
    try {
      await sendArrivalReminderEmail({ id: document.id, ...reservation }, document.id.slice(0, 8).toUpperCase());
      await document.ref.update({ arrivalReminderSent: true, arrivalReminderSentAt: FieldValue.serverTimestamp() });
      sent += 1;
    } catch (error) {
      console.error('Arrival reminder failed:', document.id, error);
      failed += 1;
    }
  }
  return { date: target, sent, failed };
}

// No-shows and expired unpaid holds.
async function closeMissedBookings() {
  const snapshot = await adminDb.collection('reservations').where('status', 'in', ['pending', 'confirmed']).get();
  const dayAgo = Date.now() - 24 * 3600000;
  const result = { noShows: 0, expiredHolds: 0, failed: 0 };
  for (const document of snapshot.docs) {
    const r = document.data();
    // Rooms held for a group follow the group booking (cancelled with it).
    if (r.type === 'corporate-room') continue;
    const holdExpires = getHoldExpiresMs(r);
    const expiredHold = holdExpires !== null && holdExpires < dayAgo;
    const noShow = !expiredHold && canMarkNoShow(r);
    if (!expiredHold && !noShow) continue;
    try {
      const outcome = await cancelBooking({
        actor: SYSTEM,
        reservationId: document.id,
        noShow,
        reason: expiredHold ? 'Not paid in time: the room hold expired.' : '',
        // Unpaid holds never paid anything, so no email for those.
        sendEmail: !expiredHold,
      });
      await logActivity(SYSTEM, {
        action: noShow ? 'reservation_no_show' : 'reservation_cancelled',
        summary: noShow
          ? `Marked booking ${ref(document.id)} as a no-show (fee ${peso(outcome.fee)})`
          : `Cancelled unpaid booking ${ref(document.id)}: not paid in time`,
        reservationId: document.id,
        guestName: r.guestName || '',
      });
      if (noShow) result.noShows += 1; else result.expiredHolds += 1;
    } catch (error) {
      console.error('Closing a missed booking failed:', document.id, error);
      result.failed += 1;
    }
  }
  return result;
}

// Firestore values (Timestamps, etc.) as plain JSON.
async function emailBackup() {
  const createdAt = new Date();
  const dateLabel = manilaKey(0);
  const { data, counts, failed } = await readBackupData(adminDb);
  const projectId = process.env.FIREBASE_PROJECT_ID || '';
  const content = zlib.gzipSync(Buffer.from(JSON.stringify({
    format: BACKUP_FORMAT,
    exportedAt: createdAt.toISOString(),
    backupDate: dateLabel,
    projectId,
    counts,
    failed,
    data,
  })));
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const dataFile = { name: `lawiswis-backup-${dateLabel}.json.gz`, sizeBytes: content.length, sha256 };
  const pdf = Buffer.from(await buildBackupPdf({ data, counts, failed, createdAt, dateLabel, dataFile, projectId }));
  const backupId = backupIdFor(dateLabel, sha256);
  await sendBackupEmail({ backupId, dateLabel, createdAt, counts, failed, dataFile: { ...dataFile, content }, pdf: { name: `lawiswis-backup-${dateLabel}.pdf`, content: pdf } });
  return { backupId, sizeKb: Math.round(content.length / 1024), pdfKb: Math.round(pdf.length / 1024), counts, failed: failed.map(item => item.name) };
}

// ID photos are deleted when staff decide. Any left behind (for example the
// guest never finished, or the booking was cancelled) go after 14 days.
async function deleteOldDiscountIds() {
  const cutoff = new Date(Date.now() - 14 * 86400000);
  const snapshot = await adminDb.collection(ID_PHOTO_COLLECTION).where('createdAt', '<', cutoff).limit(200).get();
  if (snapshot.empty) return { deleted: 0 };
  const batch = adminDb.batch();
  snapshot.docs.forEach(document => batch.delete(document.ref));
  await batch.commit();
  return { deleted: snapshot.size };
}

// Promo codes past their end date are switched off (Promo Codes shows them
// as Expired). Guests already can't use them; this keeps the list accurate.
async function deactivateExpiredPromos() {
  const today = manilaKey(0);
  const snapshot = await adminDb.collection('promoCodes').where('active', '==', true).get();
  const expired = snapshot.docs.filter(document => isPromoExpired(document.data(), today));
  if (!expired.length) return { deactivated: 0 };
  const batch = adminDb.batch();
  expired.forEach(document => batch.update(document.ref, {
    active: false,
    autoDeactivatedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));
  await batch.commit();
  await logActivity(SYSTEM, {
    action: 'promo_expired',
    summary: `Switched off expired promo code${expired.length === 1 ? '' : 's'}: ${expired.map(document => document.id).join(', ').slice(0, 200)}`,
  });
  return { deactivated: expired.length };
}

// An admin can email a backup right away from Settings ("Back up now")
// instead of waiting for the 9 AM one. Each backup reads every record, so it
// is limited to once every 15 minutes.
const BACKUP_NOW_GAP_MS = 15 * 60 * 1000;
async function backupNow(req, res) {
  const staff = await verifyStaff(req, { allowedRoles: ['admin'] });
  if (!staff) return res.status(403).json({ error: 'Only an admin can make a backup.' });
  const stateRef = adminDb.collection('systemState').doc('backupNow');
  const allowed = await adminDb.runTransaction(async transaction => {
    const last = Number((await transaction.get(stateRef)).data()?.lastAtMs || 0);
    if (Date.now() - last < BACKUP_NOW_GAP_MS) return Math.ceil((BACKUP_NOW_GAP_MS - (Date.now() - last)) / 60000);
    transaction.set(stateRef, { lastAtMs: Date.now(), by: staff.name || staff.email || staff.uid });
    return 0;
  });
  if (allowed) return res.status(429).json({ error: `A backup was just made. Try again in ${allowed} minute${allowed === 1 ? '' : 's'}.` });
  try {
    const result = await emailBackup();
    await logActivity(staff, { action: 'backup_now', summary: `Emailed a backup now (${result.sizeKb} KB data file, ${result.pdfKb} KB PDF)` }).catch(() => {});
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    console.error('Backup now failed:', error);
    await stateRef.delete().catch(() => {});
    return res.status(500).json({ error: 'The backup could not be made. Please try again.' });
  }
}

export default async function handler(req, res) {
  if (req.method === 'POST' && req.body?.action === 'backup-now') {
    if (!adminDb) return res.status(500).json({ error: 'Service is not configured.' });
    return backupNow(req, res);
  }
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('daily jobs: CRON_SECRET is not set in Vercel, so nothing runs.');
    return res.status(500).json({ error: 'Daily jobs are not configured.' });
  }
  if (req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Not authorized.' });
  }
  if (!adminDb) return res.status(500).json({ error: 'Service is not configured.' });

  const manilaHour = new Date(Date.now() + MANILA_OFFSET_MS).getUTCHours();
  const morning = manilaHour < 12;
  const report = {};
  // Each job runs on its own, so one failing doesn't stop the others.
  const jobs = [['reminders', sendReminders], ['expiredPromos', deactivateExpiredPromos], ['oldDiscountIds', deleteOldDiscountIds]];
  if (morning) jobs.push(['missedBookings', closeMissedBookings], ['backup', emailBackup]);
  for (const [name, job] of jobs) {
    try {
      report[name] = await job();
    } catch (error) {
      console.error(`daily job "${name}" failed:`, error);
      report[name] = { error: 'failed' };
    }
  }
  return res.status(200).json(report);
}

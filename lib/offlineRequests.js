// Changes made offline in the staff portal are sent later with an id
// (offlineRequestId). If the connection drops while one is being sent, or two
// browser tabs send it at the same time, it must still be saved only once.
// The id is claimed in a transaction before the change runs, and its result
// is remembered, so a repeat gets the first result back (alreadySaved).
import { adminDb, FieldValue } from './firebaseAdmin';

const cleanId = value => String(value || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
// A claim older than this is treated as abandoned (the first try crashed).
const STALE_CLAIM_MS = 2 * 60 * 1000;

export class RequestInProgressError extends Error {
  constructor() {
    super('This change is already being saved. It will be checked again shortly.');
    this.status = 503;
    this.httpStatus = 503;
    this.code = 'IN_PROGRESS';
  }
}

export async function runOnce(staff, offlineRequestId, run, { now = () => Date.now() } = {}) {
  const id = cleanId(offlineRequestId);
  if (!id || !adminDb) return run();
  const ref = adminDb.collection('offlineRequests').doc(`${staff.uid}_${id}`);
  const claim = await adminDb.runTransaction(async transaction => {
    const saved = await transaction.get(ref);
    const data = saved.exists ? saved.data() || {} : null;
    if (data?.result) return { result: data.result };
    if (data && now() - Number(data.startedAtMs || 0) < STALE_CLAIM_MS) return { busy: true };
    transaction.set(ref, { uid: staff.uid, status: 'running', startedAtMs: now() });
    return { claimed: true };
  });
  if (claim.result) return { ...claim.result, alreadySaved: true };
  if (claim.busy) throw new RequestInProgressError();

  let result;
  try {
    result = await run();
  } catch (error) {
    // Not saved: free the id so the change can be sent again.
    await ref.delete().catch(() => {});
    throw error;
  }
  try {
    await ref.set({
      uid: staff.uid,
      status: 'done',
      result: JSON.parse(JSON.stringify(result ?? {})),
      savedAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    console.error('Could not remember the offline request:', error);
  }
  return result;
}

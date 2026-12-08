import { getOnlinePaymentAmount } from '../src/lib/paymentPolicy';
import { stayRangesOverlap } from '../src/lib/bookingPricing';
import { holdsRoom, isHoldExpired } from '../src/lib/unpaidBookings';
import { fillBalancesInOrder, splitGroupPayment } from '../src/lib/groupBooking';
import { isAwaitingDiscountReview } from '../src/lib/discountReview';

// A verified online booking payment confirms a pending reservation once it
// covers at least the required deposit, big group bookings included. Not for
// balance top-ups, date-change payments, agency bills (confirmed by their
// Purchase Order), bookings whose Senior / PWD IDs are still being checked, or
// bookings that are cancelled or already past Pending.
export function shouldAutoConfirm(reservation, payment, newAmountPaid) {
  if (String(reservation.status || '').toLowerCase() !== 'pending') return false;
  if (reservation.chargeToAgency === true) return false;
  if (isAwaitingDiscountReview(reservation)) return false;
  if (payment.paymentType && payment.paymentType !== 'booking') return false;
  if (payment.modificationRequestId) return false;
  // An approved Senior / PWD discount lowers what has to be paid.
  const total = Number(reservation.totalAmount || 0) + Math.min(0, Number(reservation.extraCharges || 0));
  if (!(total > 0)) return false;
  const deposit = getOnlinePaymentAmount(total, 'deposit');
  return Math.round(newAmountPaid * 100) >= Math.round(deposit * 100);
}

// Several rooms booked together are paid with one checkout on the first
// booking. The first online payment is split across the linked bookings in
// proportion to their totals, so each room gets its own payment record.
export async function recordPayMongoPayment(db, FieldValue, payment) {
  const transactionKey = payment.paymentId || payment.checkoutSessionId || payment.eventId;
  if (!transactionKey) throw new Error('PayMongo payment has no transaction identifier');

  const safeTransactionKey = String(transactionKey).replace(/[^a-zA-Z0-9_-]/g, '_');
  const reservationRef = db.collection('reservations').doc(payment.reservationId);
  const paymentRef = db.collection('payments').doc(`paymongo_${safeTransactionKey}`);
  const activityRef = db.collection('activities').doc(`paymongo_${safeTransactionKey}`);

  return db.runTransaction(async transaction => {
    const paymentSnap = await transaction.get(paymentRef);
    if (paymentSnap.exists) return { recorded: false, paymentDocumentId: paymentRef.id, group: [] };

    const reservationSnap = await transaction.get(reservationRef);
    if (!reservationSnap.exists) throw new Error('Reservation not found for PayMongo payment');
    const main = reservationSnap.data();

    // Which bookings this payment covers (one, or the linked rooms).
    const linkedGroup = Array.isArray(main.groupReservationIds) && main.groupReservationIds.length > 1;
    const isGroupBalance = payment.paymentType === 'group' && linkedGroup;
    const groupIds = isGroupBalance || ((!payment.paymentType || payment.paymentType === 'booking')
      && !payment.modificationRequestId
      && Number(main.amountPaid || 0) === 0
      && linkedGroup)
      ? main.groupReservationIds
      : [payment.reservationId];
    const targets = [];
    for (const id of groupIds) {
      const ref = id === payment.reservationId ? reservationRef : db.collection('reservations').doc(id);
      const snap = id === payment.reservationId ? reservationSnap : await transaction.get(ref);
      if (snap.exists) targets.push({ id, ref, data: snap.data() });
    }
    // First booking payment: split by each room's total (each gets its deposit).
    // Staff balance link for the group: fill each room's balance in order.
    const shares = isGroupBalance
      ? fillBalancesInOrder(Number(payment.amountPaid || 0), targets.map(t => Number(t.data.totalAmount || 0) + Number(t.data.extraCharges || 0) - Number(t.data.amountPaid || 0)))
      : splitGroupPayment(Number(payment.amountPaid || 0), targets.map(t => Number(t.data.totalAmount || 0)));

    // Reads first (Firestore transactions): hold conflicts for each room.
    for (const target of targets) {
      const r = target.data;
      target.holdConflict = false;
      if (r.roomId && isHoldExpired(r)) {
        const others = await transaction.get(db.collection('reservations').where('roomId', '==', r.roomId));
        target.holdConflict = others.docs.some(doc => {
          if (doc.id === target.id) return false;
          const other = doc.data();
          return holdsRoom(other) && typeof other.checkIn === 'string'
            && stayRangesOverlap(String(r.checkIn).slice(0, 10), String(r.checkOut || r.checkIn).slice(0, 10),
              other.checkIn.slice(0, 10), String(other.checkOut || other.checkIn).slice(0, 10));
        });
      }
      // A group whose hold ran out: any of its rooms booked by someone else since?
      if (!r.roomId && r.type === 'corporate' && Array.isArray(r.assignedRooms) && isHoldExpired(r)) {
        const day = value => String(value || '').slice(0, 10);
        for (const item of r.assignedRooms) {
          if (!item.roomId || target.holdConflict) continue;
          const others = await transaction.get(db.collection('reservations').where('roomId', '==', item.roomId));
          target.holdConflict = others.docs.some(doc => {
            if (doc.id === item.blockId) return false;
            const other = doc.data();
            return holdsRoom(other) && typeof other.checkIn === 'string'
              && stayRangesOverlap(day(r.checkIn), day(r.checkOut || r.checkIn), day(other.checkIn), day(other.checkOut || other.checkIn));
          });
        }
      }
    }

    // Rooms held for a group follow it to Confirmed.
    for (const target of targets) {
      target.blocks = [];
      if (target.data.type !== 'corporate' || !Array.isArray(target.data.assignedRooms)) continue;
      for (const item of target.data.assignedRooms) {
        if (!item.blockId) continue;
        const blockRef = db.collection('reservations').doc(item.blockId);
        const blockSnap = await transaction.get(blockRef);
        if (blockSnap.exists) target.blocks.push(blockRef);
      }
    }

    const group = targets.map((target, index) => {
      const r = target.data;
      const share = shares[index];
      const newAmountPaid = Number(r.amountPaid || 0) + share;
      const total = Number(r.totalAmount || 0) + Number(r.extraCharges || 0);
      const isFullyPaid = Math.round(newAmountPaid * 100) >= Math.round(total * 100);
      const autoConfirmed = !target.holdConflict && shouldAutoConfirm(r, payment, newAmountPaid);
      // The paying booking keeps the main record (it guards against recording twice).
      const docRef = target.id === payment.reservationId
        ? paymentRef
        : db.collection('payments').doc(`paymongo_${safeTransactionKey}_${index}`);
      transaction.update(target.ref, {
        ...(target.holdConflict ? { holdConflict: true, holdConflictAt: FieldValue.serverTimestamp() } : {}),
        paymentStatus: isFullyPaid ? 'paid' : 'partial',
        amountPaid: newAmountPaid,
        ...(autoConfirmed ? {
          status: 'confirmed',
          autoConfirmedAt: FieldValue.serverTimestamp(),
          statusUpdatedAt: FieldValue.serverTimestamp(),
          statusUpdatedBy: 'paymongo',
        } : {}),
      });
      if (autoConfirmed) {
        target.blocks.forEach(blockRef => transaction.update(blockRef, { status: 'confirmed', statusUpdatedAt: FieldValue.serverTimestamp() }));
      }
      transaction.set(docRef, {
        reservationId: target.id,
        guestName: r.guestName || '',
        roomNumber: r.roomNumber || '',
        amount: share,
        method: payment.paymentMethod || 'unknown',
        provider: 'paymongo',
        checkoutSessionId: payment.checkoutSessionId || null,
        paymentId: payment.paymentId || null,
        ...(targets.length > 1 ? {
          groupId: main.groupId || payment.reservationId,
          groupPaymentTotal: Number(payment.amountPaid || 0),
          groupPaymentKey: String(payment.checkoutSessionId || payment.paymentId || safeTransactionKey),
          groupLead: target.id === payment.reservationId,
        } : {}),
        createdAt: FieldValue.serverTimestamp(),
      });
      return {
        reservationId: target.id,
        paymentDocumentId: docRef.id,
        amountPaid: newAmountPaid,
        paymentStatus: isFullyPaid ? 'paid' : 'partial',
        autoConfirmed,
        holdConflict: target.holdConflict,
      };
    });
    transaction.set(activityRef, {
      title: 'PayMongo payment received',
      sub: `₱${Number(payment.amountPaid || 0).toLocaleString()} via ${payment.paymentMethod || 'unknown'} — reservation ${payment.reservationId}${targets.length > 1 ? ` (${targets.length} rooms)` : ''}`,
      timestamp: FieldValue.serverTimestamp(),
    });

    const first = group.find(item => item.reservationId === payment.reservationId) || group[0];
    return {
      recorded: true,
      paymentDocumentId: first.paymentDocumentId,
      amountPaid: first.amountPaid,
      paymentStatus: first.paymentStatus,
      autoConfirmed: first.autoConfirmed,
      holdConflict: first.holdConflict,
      // The other linked rooms (empty for a single booking).
      group: group.filter(item => item !== first),
    };
  });
}

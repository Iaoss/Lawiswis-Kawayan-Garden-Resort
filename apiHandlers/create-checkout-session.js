// api/create-checkout-session.js
//
// Vercel serverless function. Runs server-side only — this is the one
// place your PayMongo SECRET key is allowed to exist. Never put it in
// any file under /src, never prefix it with VITE_.

import { adminDb } from '../lib/firebaseAdmin';
import { getOnlinePaymentAmount } from '../src/lib/paymentPolicy';
import { createPayMongoCheckoutSession } from '../lib/paymongoCheckout';
import { verifyStaff } from '../lib/verifyStaff';
import { isAwaitingDiscountReview } from '../src/lib/discountReview';
import { describeBooking } from '../src/lib/stayDescription';
import { groupHoldUntil, holdsRoom, isHoldExpired, isUnpaidOnlineGroup } from '../src/lib/unpaidBookings';
import { stayRangesOverlap } from '../src/lib/bookingPricing';
import { cancelBooking } from '../lib/cancelBooking';

const SYSTEM = { uid: 'system', name: 'Automatic payment check', email: '', role: 'system' };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Only the reservation id, payment choice and (for staff billing) an amount
  // come from the browser. Names, descriptions and booking amounts are read
  // from the stored reservation so they can't be altered in the page.
  const {
    reservationId,
    amount,
    paymentType,
    paymentChoice,
    modificationRequestId,
  } = req.body || {};

  if (!reservationId) {
    return res.status(400).json({ error: 'reservationId is required' });
  }

  const checkoutType = paymentType || 'billing';
  // "group": staff link for the balance of several rooms booked together.
  if (!['booking', 'billing', 'group'].includes(checkoutType)) {
    return res.status(400).json({ error: 'Invalid payment type' });
  }

  if (!adminDb) {
    return res.status(500).json({ error: 'Firebase Admin is not configured' });
  }

  // Balance-payment links ("billing") take an amount typed by staff, so only
  // signed-in staff may create them. Guest checkouts ("booking") never take
  // an amount from the browser: it comes from the saved reservation.
  if (['billing', 'group'].includes(checkoutType) && !(await verifyStaff(req))) {
    return res.status(401).json({ error: 'Only resort staff can create balance payment links.' });
  }

  let checkoutAmount;
  // Rooms held for an unpaid online group: their hold is renewed below.
  let groupBlockIds = [];
  // A new, unpaid online booking whose payment page never opened: released
  // if PayMongo refuses, so the guest's next try isn't blocked by it.
  let releaseIds = [];
  let guestName;
  let guestEmail;
  let description;
  try {
    const reservationRef = adminDb.collection('reservations').doc(reservationId);
    const reservationSnap = await reservationRef.get();
    if (!reservationSnap.exists) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    const reservation = reservationSnap.data();
    if (['cancelled', 'checked-out'].includes(String(reservation.status || '').toLowerCase())) {
      return res.status(409).json({ error: 'This reservation can no longer be paid online.' });
    }
    guestName = reservation.guestName || 'Guest';
    guestEmail = reservation.email || '';
    // What was booked, with the number of nights and the dates, e.g.
    // "Bamboo Core · 20 guests · 15 nights (Nov 22 – Dec 7, 2026)".
    description = reservation.type === 'corporate'
      ? `${describeBooking(reservation)} · corporate group booking`
      : describeBooking(reservation);
    const balance = Number(reservation.totalAmount || 0) + Number(reservation.extraCharges || 0) - Number(reservation.amountPaid || 0);

    if (checkoutType === 'booking') {
      if (balance <= 0) {
        return res.status(400).json({ error: 'This reservation has no outstanding balance' });
      }
      if (reservation.paymentMethod !== 'online') {
        return res.status(400).json({ error: 'This reservation was not set up for online payment' });
      }
      if (isAwaitingDiscountReview(reservation)) {
        return res.status(409).json({ error: 'Your Senior / PWD ID is still being checked. You will receive a payment link once it is reviewed.' });
      }
      if (!['full', 'deposit'].includes(paymentChoice)) {
        return res.status(400).json({ error: 'Choose full payment or the required deposit' });
      }
      if (Number(reservation.amountPaid || 0) > 0) {
        return res.status(409).json({ error: 'A payment has already been recorded for this reservation' });
      }
      if (isUnpaidOnlineGroup(reservation) && Array.isArray(reservation.assignedRooms)) {
        groupBlockIds = reservation.assignedRooms.map(item => item.blockId).filter(Boolean);
        // The hold ran out: the rooms may have been booked by someone else
        // since. Only hold them again if they are all still free.
        if (groupBlockIds.length && isHoldExpired(reservation)) {
          const dayKey = value => String(value || '').slice(0, 10);
          const start = dayKey(reservation.checkIn);
          const end = dayKey(reservation.checkOut || reservation.checkIn);
          for (const item of reservation.assignedRooms) {
            if (!item.roomId) continue;
            const others = await adminDb.collection('reservations').where('roomId', '==', item.roomId).get();
            const taken = others.docs.some(doc => doc.id !== item.blockId && holdsRoom(doc.data())
              && stayRangesOverlap(start, end, dayKey(doc.data().checkIn), dayKey(doc.data().checkOut || doc.data().checkIn)));
            if (taken) {
              const room = item.roomNumber ? `Room ${item.roomNumber}` : 'one of your rooms';
              return res.status(409).json({ error: `Your group's room hold ended and ${room} has been booked since. Please make a new group booking, or contact the resort.` });
            }
          }
        }
      }
      if (reservation.type === 'online' && String(reservation.status || '').toLowerCase() === 'pending'
        && !reservation.lastCheckoutSession && !reservation.unpaidFollowUp?.paymentLinkSentAt) {
        releaseIds = [reservationId];
      }
      let bookingTotal = Number(reservation.totalAmount || 0);
      let fullBookingTotal = bookingTotal + Number(reservation.extraCharges || 0);
      const linkedIds = Array.isArray(reservation.groupReservationIds) ? reservation.groupReservationIds.filter(id => id !== reservationId) : [];
      if (linkedIds.length) {
        const linked = await Promise.all(linkedIds.map(id => adminDb.collection('reservations').doc(id).get()));
        const active = linked.filter(snap => snap.exists && !['cancelled', 'checked-out'].includes(String(snap.data().status || '').toLowerCase()));
        if (active.some(snap => Number(snap.data().amountPaid || 0) > 0)) {
          return res.status(409).json({ error: 'A payment has already been recorded for one of these rooms' });
        }
        if (releaseIds.length) releaseIds = [reservationId, ...active.map(snap => snap.id)];
        bookingTotal += active.reduce((sum, snap) => sum + Number(snap.data().totalAmount || 0), 0);
        fullBookingTotal += active.reduce((sum, snap) => (
          sum + Number(snap.data().totalAmount || 0) + Number(snap.data().extraCharges || 0)
        ), 0);
        description = describeBooking(reservation, { rooms: [reservation.roomNumber, ...active.map(snap => snap.data().roomNumber)] });
      }
      // After an ID review the price includes any discount (a negative extra
      // charge), so the deposit is worked out on the balance.
      checkoutAmount = ['approved', 'rejected'].includes(reservation.discountReview?.status)
        ? (paymentChoice === 'deposit' ? getOnlinePaymentAmount(balance, 'deposit') : balance)
        : getOnlinePaymentAmount(paymentChoice === 'full' ? fullBookingTotal : bookingTotal, paymentChoice);
    } else if (checkoutType === 'group') {
      const ids = Array.isArray(reservation.groupReservationIds) && reservation.groupReservationIds.length ? reservation.groupReservationIds : [reservationId];
      const linked = await Promise.all(ids.map(id => adminDb.collection('reservations').doc(id).get()));
      const active = linked.filter(snap => snap.exists && !['cancelled', 'checked-out'].includes(String(snap.data().status || '').toLowerCase()));
      const groupBalance = active.reduce((sum, snap) => {
        const r = snap.data();
        return sum + Math.max(0, Number(r.totalAmount || 0) + Number(r.extraCharges || 0) - Number(r.amountPaid || 0));
      }, 0);
      checkoutAmount = Number(amount);
      if (!Number.isFinite(checkoutAmount) || checkoutAmount <= 0 || checkoutAmount - groupBalance > 0.001) {
        return res.status(400).json({ error: 'Enter a positive amount no greater than what the rooms still owe' });
      }
      description = describeBooking(reservation, { rooms: active.map(snap => snap.data().roomNumber) });
    } else {
      if (modificationRequestId) {
        const modification = reservation.modificationRequest;
        if (modification?.id !== modificationRequestId
          || modification?.status !== 'awaiting_payment'
          || Number(modification.paymentDue || 0) <= 0) {
          return res.status(409).json({ error: 'This schedule-change payment is no longer valid.' });
        }
        checkoutAmount = Number(modification.paymentDue);
      } else {
        if (balance <= 0) {
          return res.status(400).json({ error: 'This reservation has no outstanding balance' });
        }
        checkoutAmount = Number(amount);
        if (!Number.isFinite(checkoutAmount) || checkoutAmount <= 0 || checkoutAmount - balance > 0.001) {
          return res.status(400).json({ error: 'Enter a positive amount no greater than the outstanding balance' });
        }
      }
    }
  } catch (err) {
    console.error('Could not validate reservation payment:', err);
    return res.status(500).json({ error: 'Could not validate reservation payment' });
  }

  // Where PayMongo sends the guest back. Only our own site: a forged Host
  // header must not turn this into a redirect to someone else's page.
  const host = String(req.headers.host || '').toLowerCase();
  const trustedHost = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/.test(host) || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const siteUrl = process.env.PUBLIC_SITE_URL || (trustedHost ? `https://${host}` : 'https://lawiswis-kawayan-garden-resort.vercel.app');

  try {
    const session = await createPayMongoCheckoutSession({
      reservationId,
      amount: checkoutAmount,
      guestName,
      guestEmail,
      description,
      paymentType: checkoutType,
      paymentChoice,
      modificationRequestId,
      siteUrl,
    });
    // Keep a record of what was asked for, so it can be matched to PayMongo later.
    try {
      await adminDb.collection('reservations').doc(reservationId).update({
        lastCheckoutSession: {
          id: session.checkoutSessionId,
          amount: checkoutAmount,
          type: checkoutType,
          createdAt: new Date().toISOString(),
          ...(session.kind ? { kind: session.kind } : {}),
        },
      });
    } catch (recordError) {
      console.warn('Could not save checkout session reference:', recordError.message);
    }
    // The group's rooms are held again from now, like the group booking.
    if (groupBlockIds.length) {
      try {
        const until = groupHoldUntil();
        const batch = adminDb.batch();
        groupBlockIds.forEach(id => batch.update(adminDb.collection('reservations').doc(id), { groupHoldUntil: until }));
        await batch.commit();
      } catch (holdError) {
        console.warn('Could not renew the group room hold:', holdError.message);
      }
    }
    return res.status(200).json({
      amount: checkoutAmount,
      checkoutUrl: session.checkoutUrl,
      checkoutSessionId: session.checkoutSessionId,
      ...(session.kind ? { kind: session.kind } : {}),
    });
  } catch (err) {
    console.error('create-checkout-session failed:', err);
    // Keep PayMongo's reason on the booking, so staff can see why.
    try {
      await adminDb.collection('reservations').doc(reservationId).update({
        lastCheckoutError: { message: String(err.message || err).slice(0, 500), at: new Date().toISOString(), type: checkoutType },
      });
    } catch { /* the booking may not exist */ }
    if (releaseIds.length) {
      for (const id of releaseIds) {
        try {
          await cancelBooking({
            actor: SYSTEM,
            reservationId: id,
            reason: 'The payment page could not open, so the booking was released.',
            sendEmail: false,
          });
        } catch (releaseError) {
          console.warn('Could not release the unpaid booking:', id, releaseError.message);
        }
      }
      return res.status(502).json({
        error: 'The payment page could not be opened, so nothing was booked and the room is free again. Please try again in a moment.',
        released: true,
      });
    }
    // Guests see a plain message; PayMongo's details stay in the server log.
    return res.status(502).json({ error: 'The payment page could not be opened. Please try again in a moment.' });
  }
}
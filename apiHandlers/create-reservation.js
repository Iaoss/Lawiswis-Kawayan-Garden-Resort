// api/create-reservation.js
//
// Creates a reservation on the server, using the Firebase Admin SDK.
//
// This replaces the old client-side `addDoc(collection(db,'reservations'),...)`
// call. Doing it server-side lets us run three protections that a bot
// submitting requests directly (skipping your page's JS) can't bypass:
//
//   1. Honeypot check      — rejects submissions that filled a field real
//                             guests never see.
//   2. Date-overlap check  — prevents two guests from booking the same
//                             room for overlapping dates (the bug that
//                             used to exist when the client blindly set
//                             room.status = 'occupied' on every booking,
//                             regardless of which dates were picked).
//
// NOTE ON ROOM STATUS: this function intentionally does NOT touch
// room.status anymore. Availability is now determined by checking actual
// reservation date ranges (see checkOverlap below), not a single blanket
// status flag on the room document. room.status should be reserved for
// staff-managed operational state (e.g. "maintenance", "cleaning") in the
// admin dashboard — not flipped automatically per booking.

import { adminDb, FieldValue } from '../lib/firebaseAdmin';
import { sendReservationPendingEmail } from '../lib/email';
import { NAME_PATTERN, joinGuestName, splitGuestName } from '../src/lib/nameValidation';
import { evaluatePromo, normalizePromoCode } from '../lib/promoPolicy';
import { extraGuestMealFields,
  getResortNow,
  getStayDurationError,
  calculateBookingPrice,
  getCottageFee,
  getTourCutoffError,
  getOvernightCutoffError,
  DAYTOUR_TIME_SLOT,
  NIGHTTOUR_TIME_SLOT,
  OVERNIGHT_TIME_SLOTS,
  getGuestCountViolation,
  getStayUnits,
  isSingleDayStay,
  normalizeDayVisitors,
  stayRangesOverlap,
} from '../src/lib/bookingPricing';
import { getContactDetailsError } from '../src/lib/preferredContactMethods';
import { getCottageAvailabilityFor } from '../lib/cottageStock';
import { cottageAvailabilityError } from '../src/lib/cottages';
import { holdsRoom } from '../src/lib/unpaidBookings';
import { readSeasonPeriods } from '../lib/seasonStore';
import { closedPeriodMessage, findClosedPeriod } from '../src/lib/closedDates';
import { getAdditionalRoomsError } from '../src/lib/groupBooking';
import { normalizeSeniorPwdDeclared } from '../src/lib/seniorPwdGuests';
import { checkResortCapacity } from '../lib/resortCapacity';
import crypto from 'crypto';
import { discountKindsFor, MAX_DISCOUNT_IDS } from '../src/lib/discountReview';
import { sendStaffPush } from '../lib/staffPush';
import { roomHasStairs } from '../src/lib/roomAccess';
import { normalizeReferralSource } from '../src/lib/referralSources';

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// Normalizes a stored reservation date (string or Firestore Timestamp) to YYYY-MM-DD.
function toDateKey(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? '' : dateKey(date);
}

function addMonthsClamped(date, months) {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1);
  result.setDate(Math.min(date.getDate(), new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()));
  return result;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const {
      roomId,
      firstName,
      lastName,
      guestName,
      email,
      phone,
      address,
      checkIn,
      checkOut,
      checkInTime,
      checkOutTime,
      adults,
      children,
      bookingType,
      tourPeriod,
      cottageId,
      notes,
      preferredContactMethod,
      paymentMethod,
      promoCode: submittedPromoCode,
      dayVisitors: submittedDayVisitors,
      contactLink,
      additionalRooms, // more rooms for the same stay: [{ roomId, adults, children }]
      stepFree,
      extraGuestMeal, // day / night tour: extra guests add a ₱350 meal each
      seniorPwd, // { senior, pwd }: how many in the group
      discountRequest, // true: the guest will upload one ID and pay after staff approve
      discountKind, // one eligible Senior or PWD ID type for this booking
      discountPaymentChoice, // 'full' or 'deposit': what the payment link asks for after the ID check
      referralSource, // how the guest heard about the resort (optional)
      website, // honeypot field — real guests never fill this in
    } = req.body || {};

    // ---- 1. Honeypot check -------------------------------------------
    // A hidden field on the form that only an automated script filling
    // every input would populate. We respond as if it worked so the bot
    // doesn't learn to detect and skip this check next time.
    if (website) {
      console.warn('Honeypot triggered — likely bot submission, silently ignored.');
      return res.status(200).json({
        reservationId: 'PENDING-REVIEW',
        totalAmount: 0,
        nights: 0,
      });
    }

    const availabilitySnap = await adminDb.doc('siteSettings/resortAvailability').get();
    if (availabilitySnap.exists && availabilitySnap.data().available === false) {
      const reason = String(availabilitySnap.data().reason || '').trim();
      return res.status(409).json({
        error: reason
          ? `Reservations are temporarily closed. ${reason}`
          : 'Reservations are temporarily closed. Please contact the resort for updates.',
      });
    }
    // Planned closed dates (maintenance): other dates can still be booked.
    const closedPeriod = availabilitySnap.exists ? findClosedPeriod(availabilitySnap.data().closedDates, checkIn, checkOut) : null;
    if (closedPeriod) return res.status(409).json({ error: closedPeriodMessage(closedPeriod) });

    // ---- 2. Basic validation -------------------------------------------
    if (typeof roomId !== 'string' || (email !== undefined && typeof email !== 'string')
      || (phone !== undefined && typeof phone !== 'string') || typeof checkIn !== 'string' || typeof checkOut !== 'string'
      || !roomId || !checkIn || !checkOut || !paymentMethod) {
      return res.status(400).json({ error: 'Please fill in all required fields.' });
    }
    if ((address !== undefined && typeof address !== 'string')
      || (notes !== undefined && typeof notes !== 'string')
      || (stepFree !== undefined && typeof stepFree !== 'boolean')) {
      return res.status(400).json({ error: 'Provide text for address and special requests, and a valid mobility preference.' });
    }
    // Email and mobile are optional, but the preferred method must be filled in.
    const contactError = getContactDetailsError({ preferredContactMethod, email, phone, contactLink });
    if (contactError) return res.status(400).json({ error: contactError });
    const cleanEmail = String(email || '').trim();
    const cleanPhone = String(phone || '').trim();
    const legacyNameParts = typeof guestName === 'string' ? splitGuestName(guestName) : {};
    const normalizedFirstName = String(firstName ?? legacyNameParts.firstName ?? '').trim();
    const normalizedLastName = String(lastName ?? legacyNameParts.lastName ?? '').trim();
    if (!NAME_PATTERN.test(normalizedFirstName) || !NAME_PATTERN.test(normalizedLastName)) {
      return res.status(400).json({ error: 'Enter a valid first and last name (2-35 letters each).' });
    }
    const normalizedGuestName = joinGuestName(normalizedFirstName, normalizedLastName);
    if (!Number.isInteger(adults) || adults < 1 || !Number.isInteger(children) || children < 0) {
      return res.status(400).json({ error: 'Guest counts must be whole numbers.' });
    }
    if (!['daytour', 'overnight'].includes(bookingType)) {
      return res.status(400).json({ error: 'Choose a valid booking type.' });
    }
    const timeSlot = bookingType === 'daytour'
      ? (tourPeriod === 'night' ? NIGHTTOUR_TIME_SLOT : DAYTOUR_TIME_SLOT)
      : OVERNIGHT_TIME_SLOTS.find(slot => slot.checkIn === checkInTime && slot.checkOut === checkOutTime);
    if (!timeSlot || (bookingType === 'daytour' && (checkInTime !== timeSlot.checkIn || checkOutTime !== timeSlot.checkOut))) {
      return res.status(400).json({ error: 'Choose a valid check-in and check-out time.' });
    }
    if (bookingType === 'daytour' && !['day', 'night'].includes(tourPeriod)) {
      return res.status(400).json({ error: 'Choose a valid swimming tour period.' });
    }
    // The guest only picks a cottage option; its price is looked up here.
    const requestedCottageFee = getCottageFee(cottageId || '');
    if (requestedCottageFee === null) {
      return res.status(400).json({ error: 'Choose a valid cottage option.' });
    }
    // A cottage is optional, including for day and night tours with a room.
    if (paymentMethod !== 'online') {
      return res.status(400).json({ error: 'Reservations must be paid online through PayMongo.' });
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const checkInDate = new Date(`${checkIn}T00:00:00`);
    const checkOutDate = new Date(`${checkOut}T00:00:00`);
    if (!datePattern.test(checkIn) || !datePattern.test(checkOut)
      || isNaN(checkInDate.getTime()) || isNaN(checkOutDate.getTime())
      || dateKey(checkInDate) !== checkIn || dateKey(checkOutDate) !== checkOut
      || checkOut < checkIn) {
      return res.status(400).json({ error: 'Please select a valid check-in and check-out date.' });
    }
    // Same-day check-in and check-out is only valid for day tours.
    const singleDay = isSingleDayStay(checkIn, checkOut);
    if (singleDay && bookingType !== 'daytour') {
      return res.status(400).json({ error: 'Single-day bookings must be day tours. Choose a check-out date after check-in for an overnight stay.' });
    }
    // A day or night tour is one date only.
    if (!singleDay && bookingType === 'daytour') {
      return res.status(400).json({ error: 'A day or night tour is for one date only. Choose the same check-in and check-out date, or book an overnight stay.' });
    }
    let dayVisitors = null;
    try {
      dayVisitors = bookingType === 'overnight' ? normalizeDayVisitors(submittedDayVisitors) : null;
    } catch (visitorError) {
      return res.status(400).json({ error: visitorError.message });
    }
    const stayError = getStayDurationError(checkIn, checkOut, { allowSingleDay: singleDay });
    if (stayError) return res.status(400).json({ error: stayError });
    // A booking for today can't start after its check-in time has passed.
    // "Late arrival after 9 PM" is booked at the front desk (walk-in) only.
    if (bookingType !== 'daytour' && timeSlot.lateArrival) {
      return res.status(400).json({ error: 'Arriving after 9:00 PM is booked at the front desk as a walk-in. Online, choose the 11:00 AM, 3:00 PM or 7:00 PM check-in.' });
    }
    const cutoffError = bookingType === 'daytour'
      ? getTourCutoffError(checkIn, tourPeriod)
      : getOvernightCutoffError(checkIn, timeSlot.id, new Date(), { online: true });
    if (cutoffError) return res.status(400).json({ error: cutoffError, code: 'CHECK_IN_CUTOFF_PASSED' });

    // "Today" is the Philippine date (the server runs in UTC, so between
    // midnight and 8 AM it would otherwise still allow yesterday).
    const today = new Date(`${getResortNow().dateKey}T00:00:00`);
    const maxBookingDate = dateKey(addMonthsClamped(today, 2));
    if (checkIn < dateKey(today) || checkOut > maxBookingDate) {
      return res.status(400).json({ error: `Choose check-in and check-out dates from today through ${maxBookingDate}.` });
    }

    const emailLower = cleanEmail.toLowerCase();
    // ---- 4. Confirm the room exists and get its price -------------------
    const roomSnap = await adminDb.collection('rooms').doc(roomId).get();
    if (!roomSnap.exists) {
      return res.status(404).json({ error: 'This room could not be found.' });
    }
    const room = roomSnap.data();
    if (['maintenance', 'cleaning', 'unavailable', 'out-of-service', 'out-of-order'].includes(String(room.status || '').toLowerCase())) {
      return res.status(409).json({ error: 'This room is unavailable while it is being cleaned or repaired. Please choose another room.' });
    }
    const guestCountViolation = getGuestCountViolation(room, adults, children);
    if (guestCountViolation) {
      return res.status(400).json({ error: guestCountViolation, code: 'ROOM_CAPACITY_LIMIT' });
    }

    // ---- 5. Date-overlap check against existing reservations ------------
    const roomResSnap = await adminDb
      .collection('reservations')
      .where('roomId', '==', roomId)
      .get();

    const hasOverlap = roomResSnap.docs.some((d) => {
      const r = d.data();
      // Cancelled bookings and expired unpaid holds free up the dates.
      if (!holdsRoom(r)) return false;
      const existingIn = toDateKey(r.checkIn);
      const existingOut = toDateKey(r.checkOut);
      if (!existingIn || !existingOut) return false;
      return stayRangesOverlap(checkIn, checkOut, existingIn, existingOut);
    });

    if (hasOverlap) {
      return res.status(409).json({
        error: 'Sorry, this room is already booked for part of your selected dates. Please choose different dates.',
      });
    }

    // ---- 5a. Extra rooms (same dates, one payment) ------------------------
    const roomsError = getAdditionalRoomsError(roomId, additionalRooms);
    if (roomsError) return res.status(400).json({ error: roomsError });
    const extraRooms = [];
    for (const item of additionalRooms || []) {
      const extraSnap = await adminDb.collection('rooms').doc(item.roomId).get();
      if (!extraSnap.exists) return res.status(404).json({ error: 'One of the extra rooms could not be found.' });
      const extraRoom = extraSnap.data();
      if (['maintenance', 'cleaning', 'unavailable', 'out-of-service', 'out-of-order'].includes(String(extraRoom.status || '').toLowerCase())) {
        return res.status(409).json({ error: `Room ${extraRoom.roomNumber || 'selected'} is unavailable while it is being cleaned or repaired. Choose another room.` });
      }
      const extraCapacity = getGuestCountViolation(extraRoom, item.adults, item.children);
      if (extraCapacity) return res.status(400).json({ error: `Room ${extraRoom.roomNumber}: ${extraCapacity}`, code: 'ROOM_CAPACITY_LIMIT' });
      const extraBookings = await adminDb.collection('reservations').where('roomId', '==', item.roomId).get();
      const taken = extraBookings.docs.some(d => {
        const r = d.data();
        if (!holdsRoom(r)) return false;
        const existingIn = toDateKey(r.checkIn);
        const existingOut = toDateKey(r.checkOut);
        return existingIn && existingOut && stayRangesOverlap(checkIn, checkOut, existingIn, existingOut);
      });
      if (taken) return res.status(409).json({ error: `Sorry, Room ${extraRoom.roomNumber} is already booked for part of your dates. Remove it or pick another room.` });
      extraRooms.push({ id: item.roomId, room: extraRoom, adults: item.adults, children: item.children });
    }

    // ---- 5b. The cottage must still be free for that date and time --------
    if (cottageId) {
      const cottageAvailability = await getCottageAvailabilityFor(checkIn, bookingType === 'daytour' ? tourPeriod : 'both');
      const cottageError = cottageAvailabilityError(cottageAvailability, cottageId);
      if (cottageError) return res.status(409).json({ error: cottageError });
    }

    // Senior citizens / PWDs the guest says are coming (whole group, all rooms).
    const groupGuests = adults + children + extraRooms.reduce((sum, extra) => sum + extra.adults + extra.children, 0);
    const seniorPwdCheck = normalizeSeniorPwdDeclared(seniorPwd || {}, groupGuests);
    if (seniorPwdCheck.error) return res.status(400).json({ error: seniorPwdCheck.error });
    const seniorPwdDeclared = seniorPwdCheck.value;
    const needsStepFree = stepFree === true || seniorPwdDeclared.senior + seniorPwdDeclared.pwd > 0;
    if (needsStepFree && [room, ...extraRooms.map(extra => extra.room)].some(roomItem => roomHasStairs(roomItem))) {
      return res.status(400).json({
        error: 'Choose rooms without stairs for guests who need step-free access.',
        code: 'STEP_FREE_ROOM_REQUIRED',
      });
    }
    // Discount requested online: the guest sends their IDs, staff check them,
    // and only then is a payment link issued. One room per request.
    const reviewKinds = discountRequest === true ? discountKindsFor(seniorPwdDeclared, discountKind) : [];
    if (discountRequest === true && !reviewKinds.length) {
      return res.status(400).json({ error: 'Choose a Senior citizen or PWD ID type that matches a guest in your group.' });
    }
    if (reviewKinds.length > MAX_DISCOUNT_IDS) {
      return res.status(400).json({ error: 'Only one ID can be submitted online per booking. Please present any additional IDs at the front desk.' });
    }
    if (reviewKinds.length && extraRooms.length) {
      return res.status(400).json({ error: 'For bookings with several rooms, the discount is applied at the front desk.' });
    }
    const discountUploadToken = reviewKinds.length ? crypto.randomBytes(24).toString('hex') : '';
    // ---- 5c. The resort's guest limit (250 at a time) ---------------------
    const capacityProblem = await checkResortCapacity({
      checkIn,
      checkOut,
      bookingType,
      tourPeriod: bookingType === 'daytour' ? tourPeriod : '',
      adults: adults + extraRooms.reduce((sum, item) => sum + Number(item.adults || 0), 0),
      children: children + extraRooms.reduce((sum, item) => sum + Number(item.children || 0), 0),
      dayVisitorAdults: dayVisitors?.adults || 0,
      dayVisitorChildren: dayVisitors?.children || 0,
      dayVisitorPeriod: dayVisitors?.tourPeriod || '',
    });
    if (capacityProblem) return res.status(409).json({ error: capacityProblem.message, code: 'RESORT_FULL', remaining: capacityProblem.remaining, date: capacityProblem.date });

    // ---- 6. Create the reservation ---------------------------------------
    const nights = getStayUnits(checkIn, checkOut);
    const seasonPeriods = await readSeasonPeriods();
    const pricing = calculateBookingPrice({
      room,
      bookingType,
      nights,
      adults,
      children,
      tourPeriod: bookingType === 'daytour' ? tourPeriod : 'day',
      cottageId: cottageId || '',
      cottageFee: requestedCottageFee,
      dayVisitors,
      lateArrival: Boolean(timeSlot.lateArrival),
      season: { periods: seasonPeriods, checkIn, checkOut },
      extraGuestMeal: extraGuestMeal === true,
    });
    const totalAmount = pricing.subtotalAmount;

    const docRef = adminDb.collection('reservations').doc();
    // Extra rooms: priced on their own (no cottage or day visitors; those
    // stay on the first room), linked to the first booking.
    const extraDocs = extraRooms.map(extra => {
      const extraPricing = calculateBookingPrice({
        room: extra.room, bookingType, nights, adults: extra.adults, children: extra.children,
        tourPeriod: bookingType === 'daytour' ? tourPeriod : 'day', cottageId: '', cottageFee: 0, dayVisitors: null,
        lateArrival: Boolean(timeSlot.lateArrival), season: { periods: seasonPeriods, checkIn, checkOut },
        extraGuestMeal: extraGuestMeal === true,
      });
      return { ref: adminDb.collection('reservations').doc(), extra, pricing: extraPricing };
    });
    const groupFields = extraDocs.length
      ? { groupId: docRef.id, groupReservationIds: [docRef.id, ...extraDocs.map(item => item.ref.id)], groupRoomCount: extraDocs.length + 1 }
      : {};
    const promoCode = normalizePromoCode(submittedPromoCode);
    const reservationData = {
      roomId,
      roomNumber: room.roomNumber,
      roomType: room.type,
      guestName: normalizedGuestName,
      firstName: normalizedFirstName,
      lastName: normalizedLastName,
      email: cleanEmail,
      emailLower,
      phone: cleanPhone,
      ...(reviewKinds.length ? {
        discountReview: {
          status: 'uploading',
          kinds: reviewKinds,
          uploaded: [],
          paymentChoice: discountPaymentChoice === 'deposit' ? 'deposit' : 'full',
          tokenHash: crypto.createHash('sha256').update(discountUploadToken).digest('hex'),
          requestedAt: new Date().toISOString(),
        },
      } : {}),
      address: address || '',
      checkIn,
      checkOut,
      checkInTime: timeSlot.checkIn,
      checkOutTime: timeSlot.checkOut,
      adults,
      children,
      bookingType,
      tourPeriod: bookingType === 'daytour' ? tourPeriod : '',
      baseCapacity: pricing.baseCapacity,
      baseRate: pricing.baseRate,
      totalGuests: pricing.totalGuests,
      extraGuests: pricing.extraGuests,
      extraGuestCharge: pricing.extraGuestCharge,
      ...extraGuestMealFields(pricing),
      ...(seniorPwdDeclared.senior + seniorPwdDeclared.pwd > 0 ? { seniorPwdDeclared } : {}),
      stepFree: needsStepFree,
      cottageId: pricing.cottageId,
      cottageFee: pricing.cottageFee,
      dayVisitorAdults: pricing.dayVisitorAdults,
      dayVisitorChildren: pricing.dayVisitorChildren,
      dayVisitorPeriod: pricing.dayVisitorPeriod,
      dayVisitorCharge: pricing.dayVisitorCharge,
      lateArrival: Boolean(timeSlot.lateArrival),
      lateArrivalSurcharge: pricing.lateArrivalSurcharge,
      seasonalSurcharge: pricing.seasonalSurcharge || 0,
      seasonalLabel: pricing.seasonalLabel || '',
      notes: notes || '',
      referralSource: normalizeReferralSource(referralSource),
      preferredContactMethod,
      contactLink: preferredContactMethod === 'Facebook Messenger' ? String(contactLink).trim() : '',
      paymentMethod,
      subtotalAmount: totalAmount,
      nights,
      type: 'online',
      status: 'pending',
      paymentStatus: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      ...groupFields,
    };
    let discountAmount = 0;
    let discountedTotal = totalAmount;

    if (promoCode) {
      if (!/^[A-Z0-9_-]{3,32}$/.test(promoCode)) {
        return res.status(422).json({ error: 'Invalid code' });
      }
      const promoRef = adminDb.collection('promoCodes').doc(promoCode);
      try {
        await adminDb.runTransaction(async transaction => {
          const promoSnapshot = await transaction.get(promoRef);
          const promo = promoSnapshot.exists ? { code: promoSnapshot.id, ...promoSnapshot.data() } : null;
          const result = evaluatePromo(promo, totalAmount);
          if (!result.valid) {
            const error = new Error(result.error);
            error.promoValidation = true;
            throw error;
          }
          discountAmount = result.discountAmount;
          discountedTotal = result.totalAmount;
          transaction.create(docRef, {
            ...reservationData,
            totalAmount: discountedTotal,
            promoCode,
            promoDiscount: discountAmount,
          });
          transaction.update(promoRef, {
            usageCount: Number(promo.usageCount || 0) + 1,
            updatedAt: FieldValue.serverTimestamp(),
          });
        });
      } catch (error) {
        if (error.promoValidation) return res.status(422).json({ error: error.message });
        throw error;
      }
    } else {
      await docRef.create({ ...reservationData, totalAmount, promoCode: '', promoDiscount: 0 });
    }

    // Linked rooms: same guest and dates, their own room, guests and price.
    if (extraDocs.length) {
      const batch = adminDb.batch();
      extraDocs.forEach(({ ref, extra, pricing: p }) => {
        batch.create(ref, {
          ...reservationData,
          roomId: extra.id,
          roomNumber: extra.room.roomNumber,
          roomType: extra.room.type,
          adults: extra.adults,
          children: extra.children,
          baseCapacity: p.baseCapacity,
          baseRate: p.baseRate,
          totalGuests: p.totalGuests,
          extraGuests: p.extraGuests,
          extraGuestCharge: p.extraGuestCharge,
          ...extraGuestMealFields(p),
          cottageId: '',
          cottageFee: 0,
          dayVisitorAdults: 0,
          dayVisitorChildren: 0,
          dayVisitorPeriod: '',
          dayVisitorCharge: 0,
          lateArrivalSurcharge: p.lateArrivalSurcharge,
          seasonalSurcharge: p.seasonalSurcharge || 0,
          seasonalLabel: p.seasonalLabel || '',
          subtotalAmount: p.subtotalAmount,
          totalAmount: p.subtotalAmount,
          promoCode: '',
          promoDiscount: 0,
          notes: `Booked together with Room ${room.roomNumber} (booking #${docRef.id.slice(0, 8).toUpperCase()}).${notes ? ` ${notes}` : ''}`.slice(0, 1000),
        });
      });
      try {
        await batch.commit();
      } catch (linkError) {
        // Keep it all-or-nothing: drop the first booking if the others failed.
        await docRef.delete().catch(() => {});
        throw linkError;
      }
    }
    const groupTotal = Math.round((discountedTotal + extraDocs.reduce((sum, item) => sum + item.pricing.subtotalAmount, 0)) * 100) / 100;

    // ---- 7. Send the "reservation received" email --------------------------
    // Wrapped separately so an email-sending failure (bad API key, Resend
    // outage, etc.) never breaks the actual booking — the guest still gets
    // their reservation even if this email doesn't go out. Errors are
    // logged so you can spot delivery problems in Vercel's function logs.
    try {
      const bookingRef = docRef.id.slice(0, 8).toUpperCase();
      await sendStaffPush({
        roles: ['admin', 'receptionist'],
        title: 'New room booking',
        body: `${normalizedGuestName} · Room ${room.roomNumber} · ${checkIn}`,
        url: '/admin/reservations',
      });
      if (cleanEmail) await sendReservationPendingEmail(
        {
          guestName: normalizedGuestName,
          email: cleanEmail,
          discountReview: reviewKinds.length > 0,
          roomNumber: extraDocs.length ? [room.roomNumber, ...extraDocs.map(item => item.extra.room.roomNumber)].join(', ') : room.roomNumber,
          roomType: extraDocs.length ? `${extraDocs.length + 1} rooms` : room.type,
          checkIn,
          checkOut,
          totalAmount: groupTotal,
          nights,
          paymentMethod,
        },
        bookingRef
      );
    } catch (emailErr) {
      console.error('Failed to send reservation-received email:', emailErr);
    }

    return res.status(200).json({
      reservationId: docRef.id,
      ...(discountUploadToken ? { discountUploadToken } : {}),
      subtotalAmount: totalAmount,
      discountAmount,
      totalAmount: discountedTotal,
      promoCode,
      nights,
      pricing,
      // Several rooms: what the guest pays for all of them.
      groupTotal,
      rooms: [
        { reservationId: docRef.id, roomNumber: room.roomNumber, totalAmount: discountedTotal },
        ...extraDocs.map(item => ({ reservationId: item.ref.id, roomNumber: item.extra.room.roomNumber, totalAmount: item.pricing.subtotalAmount })),
      ],
    });
  } catch (err) {
    console.error('create-reservation error:', err);
    return res.status(500).json({ error: 'Something went wrong on our end. Please try again.' });
  }
}
import { adminDb, FieldValue } from '../lib/firebaseAdmin';
import { sendReservationPendingEmail } from '../lib/email';
import {
  CORPORATE_MEAL_PLANS, CORPORATE_OVERNIGHT_TIME_SLOTS, CORPORATE_TOUR_TIME_SLOTS,
  getCorporateExtraHours, getCorporateNights, getCorporatePackage, getCorporateRoomCharge, getCorporateRoomExtensionFee, getCorporateScheduleHours,
  getCorporateStayDurationError, getGroupAdvanceNoticeError, getGroupGuestError,
  getAllowedCorporatePackages, getGroupEntrance, groupEntranceItem,
} from '../src/lib/corporatePackages';
import { NAME_PATTERN, joinGuestName, splitGuestName } from '../src/lib/nameValidation';
import { getResortNow, getStayDurationError } from '../src/lib/bookingPricing';
import { getContactDetailsError } from '../src/lib/preferredContactMethods';
import { closedPeriodMessage, findClosedPeriod } from '../src/lib/closedDates';
import { DEFAULT_PAYMENT_TERMS_DAYS, normalizeAgencyDetails } from '../src/lib/agencyBilling';
import { staffStamp } from '../src/lib/staffLabel';
import { formatClock24 } from '../src/lib/bookedTimes';
import { checkResortCapacity } from '../lib/resortCapacity';
import { getRoomMaximumGuests, stayRangesOverlap } from '../src/lib/bookingPricing';
import { readSeasonPeriods } from '../lib/seasonStore';
import { groupHoldUntil, holdsRoom, isUnpaidOnlineGroup } from '../src/lib/unpaidBookings';
import { ROOM_BLOCK_TYPE } from '../lib/corporateRooms';
import { roomHasStairs } from '../src/lib/roomAccess';
import { sendStaffPush } from '../lib/staffPush';
import { MAX_ROOMS_PER_BOOKING } from '../src/lib/groupBooking';
import { normalizeReferralSource } from '../src/lib/referralSources';
import { VENUE_IDS, cleanHallHours, getVenueQuote, venueDates, venueKeys } from '../src/lib/venueRentals';
import { findVenueClash } from '../lib/venueStock';

// The guest can pick the rooms the group will use (optional). Rooms under
// maintenance can't be picked.
const BLOCKED_ROOM_STATUS = ['maintenance', 'cleaning', 'unavailable', 'out-of-service', 'out-of-order'];
const dayKeyOf = value => {
  if (typeof value === 'string') return value.slice(0, 10);
  const date = typeof value?.toDate === 'function' ? value.toDate() : null;
  return date ? getResortNow(date).dateKey : '';
};
const validPreferredTime = value => value === undefined || value === ''
  || (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addMonthsClamped(date, months) {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1);
  result.setDate(Math.min(date.getDate(), new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()));
  return result;
}

const reply = (code, json) => ({ code, json });

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!adminDb) return res.status(500).json({ error: 'Firebase Admin is not configured' });
  const { code, json } = await createCorporateReservation(req.body);
  return res.status(code).json(json);
}

// Used by the website (guest) and by staff at the desk (walk-in group: no
// 7-day notice, confirmed straight away, paid at the counter or online).
export async function createCorporateReservation(body, staff = null) {
  try {
    const {
      companyName,
      firstName,
      lastName,
      guestName,
      email,
      phone,
      preferredContactMethod,
      contactLink,
      totalGuests,
      bookingType,
      tourPeriod: requestedTourPeriod,
      checkIn,
      checkOut,
      scheduleOption: requestedScheduleOption,
      preferredCheckInTime,
      preferredCheckOutTime,
      accommodationInterest,
      mealPlan,
      wholePropertyRental,
      notes,
      clientType,
      agency,
      roomIds, // rooms the group picked (optional)
      stepFree,
      packageId, // a bigger package the group picked (optional)
      referralSource, // how the group heard about the resort (optional)
      venueIds: requestedVenueIds, // venues the group rents (optional)
      hallHours, // function hall hours (4 included, up to 12)
    } = body || {};
    if (requestedVenueIds !== undefined && (!Array.isArray(requestedVenueIds)
      || requestedVenueIds.some(id => !VENUE_IDS.includes(id)))) {
      return reply(400, { error: 'Choose valid venues for your group.' });
    }
    if (hallHours !== undefined && (!Number.isInteger(hallHours) || cleanHallHours(hallHours) !== hallHours)) {
      return reply(400, { error: 'Choose 4 to 12 hours for the function hall.' });
    }
    const isFamily = clientType === 'family';
    const wantedRooms = Array.isArray(roomIds) ? [...new Set(roomIds)] : [];
    if (wantedRooms.length > MAX_ROOMS_PER_BOOKING || wantedRooms.some(id => typeof id !== 'string' || !id || id.length > 100)) {
      return reply(400, { error: `A booking can include up to ${MAX_ROOMS_PER_BOOKING} rooms in one transaction.` });
    }
    const selectedMealPlan = mealPlan === undefined ? 'none' : mealPlan;
    if (!CORPORATE_MEAL_PLANS.some(plan => plan.id === selectedMealPlan)
      || (stepFree !== undefined && typeof stepFree !== 'boolean')
      || (wholePropertyRental !== undefined && typeof wholePropertyRental !== 'boolean')) {
      return reply(400, { error: 'Choose valid meal plan, room, whole-property rental, and mobility options.' });
    }
    // Government agencies (per diem): no online deposit, billed to the agency.
    const isGovernment = clientType === 'government';
    const agencyDetails = isGovernment ? normalizeAgencyDetails(agency || {}) : { value: null };
    if (agencyDetails.error) return reply(400, { error: agencyDetails.error });

    const availabilitySnap = await adminDb.doc('siteSettings/resortAvailability').get();
    if (availabilitySnap.exists && availabilitySnap.data().available === false) {
      const reason = String(availabilitySnap.data().reason || '').trim();
      return reply(409, {
        error: reason
          ? `Reservations are temporarily closed. ${reason}`
          : 'Reservations are temporarily closed. Please contact the resort for updates.',
      });
    }
    // Planned closed dates (maintenance): other dates can still be booked.
    const closedPeriod = availabilitySnap.exists ? findClosedPeriod(availabilitySnap.data().closedDates, checkIn, checkOut) : null;
    if (closedPeriod) return reply(409, { error: closedPeriodMessage(closedPeriod) });

    // Group size: 15 to 250 guests, with a clear message either way.
    const guestError = getGroupGuestError(totalGuests);
    if (guestError) return reply(400, { error: guestError });

    // Families and staff-created walk-in groups don't need a company name.
    if ((!isFamily && !staff && (typeof companyName !== 'string' || !companyName.trim()))
      || (companyName !== undefined && typeof companyName !== 'string') || String(companyName || '').trim().length > 120
      || (email !== undefined && typeof email !== 'string')
      || (phone !== undefined && typeof phone !== 'string')
      || !Number.isSafeInteger(totalGuests) || !getCorporatePackage(totalGuests)
      || !['daytour', 'overnight'].includes(bookingType)
      || (requestedTourPeriod !== undefined && !['day', 'night'].includes(requestedTourPeriod))
      || (requestedScheduleOption !== undefined && typeof requestedScheduleOption !== 'string')
      || typeof checkIn !== 'string' || typeof checkOut !== 'string'
      || !validPreferredTime(preferredCheckInTime) || !validPreferredTime(preferredCheckOutTime)
      || (notes !== undefined && (typeof notes !== 'string' || notes.length > 1000))
      || (accommodationInterest !== undefined && typeof accommodationInterest !== 'boolean')) {
      return reply(400, { error: 'Please provide valid group, contact, and stay details.' });
    }

    // Email and mobile are optional, but the preferred method must be filled in.
    const contactError = getContactDetailsError({ preferredContactMethod, email, phone, contactLink });
    if (contactError) return reply(400, { error: contactError });
    const cleanEmail = String(email || '').trim();
    const cleanPhone = String(phone || '').trim();

    const nameParts = typeof guestName === 'string' ? splitGuestName(guestName) : {};
    const contactFirstName = String(firstName ?? nameParts.firstName ?? '').trim();
    const contactLastName = String(lastName ?? nameParts.lastName ?? '').trim();
    if (!NAME_PATTERN.test(contactFirstName) || !NAME_PATTERN.test(contactLastName)) {
      return reply(400, { error: 'Enter a valid first and last name (2-35 letters each).' });
    }
    const normalizedGuestName = joinGuestName(contactFirstName, contactLastName);

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const checkInDate = new Date(`${checkIn}T00:00:00`);
    const checkOutDate = new Date(`${checkOut}T00:00:00`);
    const isDayTour = bookingType === 'daytour';
    const tourPeriod = isDayTour && requestedTourPeriod === 'night' ? 'night' : 'day';
    if (!datePattern.test(checkIn) || !datePattern.test(checkOut)
      || Number.isNaN(checkInDate.getTime()) || Number.isNaN(checkOutDate.getTime())
      || dateKey(checkInDate) !== checkIn || dateKey(checkOutDate) !== checkOut
      || (isDayTour ? checkOut !== checkIn : checkOut <= checkIn)) {
      return reply(400, { error: 'Choose a valid event date or check-in and check-out dates.' });
    }

    let normalizedScheduleOption;
    let normalizedCheckInTime;
    let normalizedCheckOutTime;
    if (isDayTour) {
      const tourSchedule = CORPORATE_TOUR_TIME_SLOTS[tourPeriod];
      normalizedScheduleOption = tourPeriod;
      normalizedCheckInTime = tourSchedule.checkIn;
      normalizedCheckOutTime = tourSchedule.checkOut;
      if (requestedScheduleOption && requestedScheduleOption !== tourPeriod) {
        return reply(400, { error: 'Choose a valid time block for the selected tour.' });
      }
      if ((preferredCheckInTime && preferredCheckInTime !== normalizedCheckInTime)
        || (preferredCheckOutTime && preferredCheckOutTime !== normalizedCheckOutTime)) {
        return reply(400, { error: 'Day and night tours use their standard time blocks.' });
      }
    } else {
      const preset = CORPORATE_OVERNIGHT_TIME_SLOTS.find(slot => slot.id === requestedScheduleOption)
        || (!requestedScheduleOption && CORPORATE_OVERNIGHT_TIME_SLOTS.find(slot => (
          slot.checkIn === preferredCheckInTime && slot.checkOut === preferredCheckOutTime
        )));
      const custom = requestedScheduleOption === 'custom'
        || (!requestedScheduleOption && Boolean(preferredCheckInTime || preferredCheckOutTime) && !preset);
      if (requestedScheduleOption && requestedScheduleOption !== 'custom' && !preset) {
        return reply(400, { error: 'Choose a valid overnight time block.' });
      }
      // Other times (arriving earlier or leaving later) are agreed with the
      // resort first, so only staff can save them.
      if (custom && !staff) {
        return reply(400, { error: 'Choose one of the three check-in times. To arrive earlier or leave later, contact the resort.' });
      }
      if (custom) {
        if (!preferredCheckInTime || !preferredCheckOutTime) {
          return reply(400, { error: 'Choose both a custom check-in and check-out time.' });
        }
        normalizedScheduleOption = 'custom';
        normalizedCheckInTime = preferredCheckInTime;
        normalizedCheckOutTime = preferredCheckOutTime;
      } else {
        const standard = preset || CORPORATE_OVERNIGHT_TIME_SLOTS[0];
        if ((preferredCheckInTime && preferredCheckInTime !== standard.checkIn)
          || (preferredCheckOutTime && preferredCheckOutTime !== standard.checkOut)) {
          return reply(400, { error: 'The selected overnight time block does not match its times.' });
        }
        normalizedScheduleOption = standard.id;
        normalizedCheckInTime = standard.checkIn;
        normalizedCheckOutTime = standard.checkOut;
      }
    }
    const totalStayHours = getCorporateScheduleHours({
      checkIn,
      checkInTime: normalizedCheckInTime,
      checkOut: isDayTour ? checkIn : checkOut,
      checkOutTime: normalizedCheckOutTime,
    });
    const roomExtensionHours = getCorporateExtraHours({
      bookingType,
      checkIn,
      checkInTime: normalizedCheckInTime,
      checkOut,
      checkOutTime: normalizedCheckOutTime,
    });

    const stayError = isDayTour ? '' : getCorporateStayDurationError(checkIn, checkOut) || getStayDurationError(checkIn, checkOut);
    if (stayError) return reply(400, { error: stayError });

    // "Today" is the Philippine date (the server runs in UTC).
    const today = new Date(`${getResortNow().dateKey}T00:00:00`);
    const maxBookingDate = dateKey(addMonthsClamped(today, 2));
    if (checkIn < dateKey(today) || checkOut > maxBookingDate) {
      return reply(400, { error: `Choose dates from today through ${maxBookingDate}.` });
    }
    // Groups book at least a week ahead so the areas can be prepared.
    // Staff booking a walk-in group at the desk: no 7-day notice needed.
    const noticeError = staff ? '' : getGroupAdvanceNoticeError(checkIn);
    if (noticeError) return reply(400, { error: noticeError, code: 'GROUP_ADVANCE_NOTICE' });

    // The selected tier is a one-time flat fee for the whole group.
    const nights = getCorporateNights(bookingType, checkIn, checkOut);
    if (nights < 1) return reply(400, { error: 'Choose a check-out date after check-in.' });
    // The group may pick a bigger package than its size needs, never a smaller one.
    if (packageId !== undefined && packageId !== '' && !getAllowedCorporatePackages(totalGuests).some(tier => tier.id === packageId)) {
      return reply(400, { error: 'Choose the package for your group size or a bigger one.' });
    }
    const packageDetails = getCorporatePackage(totalGuests, nights, packageId || '');
    if (wholePropertyRental && packageDetails.id !== 'flex') {
      return reply(400, { error: 'Whole-property rental is available only with Bamboo Flex.' });
    }
    // Extra agreed hours (staff only) cost 10% of the package per hour, so a
    // group with no rooms pays for them too. Rooms add their own 10% below.
    const packageExtensionFee = getCorporateRoomExtensionFee(packageDetails.bundleFee, roomExtensionHours);
    // Venues (function hall, pavilion, KTV) or the whole property: part of
    // the booking total, so the 50% deposit covers them too.
    const wholeProperty = wholePropertyRental === true;
    const pickedVenueIds = wholeProperty ? VENUE_IDS : [...new Set(requestedVenueIds || [])];
    const venueQuote = getVenueQuote({
      venueIds: pickedVenueIds, hallHours, totalGuests, packageId: packageDetails.id, wholeProperty,
    });
    const venueDays = venueDates(checkIn, isDayTour ? checkIn : checkOut, bookingType);
    const venueProblem = await findVenueClash({ venueIds: pickedVenueIds, checkIn, checkOut: isDayTour ? checkIn : checkOut, bookingType });
    if (venueProblem) return reply(409, { error: venueProblem, code: 'VENUE_TAKEN' });
    const venueFee = venueQuote.total;
    const totalAmount = Math.round((packageDetails.totalAmount + packageExtensionFee + venueFee) * 100) / 100;
    if (!Number.isFinite(totalAmount) || totalAmount <= 0 || totalAmount > Number.MAX_SAFE_INTEGER) {
      return reply(400, { error: 'The group total is outside the supported booking range.' });
    }

    // The resort's guest limit (250 at a time), for website and desk groups.
    const capacityProblem = await checkResortCapacity({
      type: 'corporate',
      checkIn,
      checkOut: isDayTour ? checkIn : checkOut,
      bookingType: isDayTour ? 'daytour' : 'overnight',
      tourPeriod: isDayTour ? tourPeriod : '',
      totalGuests,
    });
    if (capacityProblem) return reply(409, { error: capacityProblem.message, code: 'RESORT_FULL', remaining: capacityProblem.remaining, date: capacityProblem.date });

    const reservationRef = adminDb.collection('reservations').doc();
    const reservation = {
      type: 'corporate',
      bookingType: 'corporate',
      roomBookingType: bookingType,
      companyName: String(companyName || '').trim() || (isFamily ? `${contactLastName} family` : ''),
      packageId: packageDetails.id,
      packageName: packageDetails.name,
      packageBundleFee: packageDetails.bundleFee,
      // Picked a bigger package than the group size needs.
      packageUpgraded: Boolean(packageDetails.upgraded),
      packagePerDiemRate: packageDetails.averagePerGuestPerNight,
      roomNumber: packageDetails.name,
      roomType: 'Corporate / Big Group Booking',
      guestName: normalizedGuestName,
      firstName: contactFirstName,
      lastName: contactLastName,
      email: cleanEmail,
      emailLower: cleanEmail.toLowerCase(),
      phone: cleanPhone,
      preferredContactMethod,
      contactLink: preferredContactMethod === 'Facebook Messenger' ? String(contactLink).trim() : '',
      checkIn,
      checkOut,
      scheduleOption: normalizedScheduleOption,
      tourPeriod,
      totalStayHours,
      roomExtensionHours,
      roomExtensionFee: 0,
      packageExtensionFee,
      // Guests without a room pay the entrance (see getGroupEntrance).
      entranceApplies: true,
      preferredCheckInTime: normalizedCheckInTime,
      preferredCheckOutTime: normalizedCheckOutTime,
      // The booked times, e.g. "8:00 AM" / "5:00 PM", like every other booking.
      checkInTime: formatClock24(normalizedCheckInTime),
      checkOutTime: formatClock24(normalizedCheckOutTime),
      adults: totalGuests,
      children: 0,
      totalGuests,
      nights,
      totalAmount,
      subtotalAmount: totalAmount,
      amountPaid: 0,
      extraCharges: 0,
      paymentMethod: isGovernment ? 'agency' : staff ? 'cash' : 'online',
      paymentStatus: 'pending',
      clientType: isGovernment ? 'government' : isFamily ? 'family' : 'private',
      ...(isGovernment ? {
        chargeToAgency: true,
        // A PO typed on the website is kept aside until staff check it in
        // Billing; only a staff-saved PO lets the group stay on credit.
        agencyBilling: staff
          ? { ...agencyDetails.value, ...(agencyDetails.value.poNumber ? { poSavedAt: FieldValue.serverTimestamp(), poSavedBy: staff.uid } : {}) }
          : { ...agencyDetails.value, poNumber: '', guestPoNumber: agencyDetails.value.poNumber, paymentTermsDays: DEFAULT_PAYMENT_TERMS_DAYS },
      } : {}),
      status: staff ? 'confirmed' : 'pending',
      ...(staff ? { source: 'walk-in', ...staffStamp(staff, 'createdBy') } : {}),
      accommodationInterest: Boolean(accommodationInterest),
      mealPlan: selectedMealPlan,
      mealPlanLabel: CORPORATE_MEAL_PLANS.find(plan => plan.id === selectedMealPlan).label,
      wholePropertyRental: wholeProperty,
      venueIds: pickedVenueIds,
      venueKeys: venueKeys(pickedVenueIds, venueDays),
      venueRentals: venueQuote.items,
      venueFee,
      venueDiscountPercent: venueQuote.discountPercent,
      ...(pickedVenueIds.includes('function-hall') && !wholeProperty ? { hallHours: cleanHallHours(hallHours) } : {}),
      stepFree: stepFree === true,
      notes: typeof notes === 'string' ? notes.trim() : '',
      referralSource: normalizeReferralSource(referralSource),
      createdAt: FieldValue.serverTimestamp(),
    };
    const entranceFor = roomCapacity => getGroupEntrance({
      totalGuests, roomCapacity, bookingType: isDayTour ? 'daytour' : 'overnight', tourPeriod,
    });
    if (!wantedRooms.length) {
      // No rooms: every guest pays the entrance (rooms include it).
      const entranceItem = groupEntranceItem(entranceFor(0));
      if (entranceItem) {
        reservation.extraCharges = entranceItem.amount;
        reservation.extraChargeItems = [entranceItem];
        reservation.groupEntrance = { guests: entranceFor(0).guests, rate: entranceFor(0).rate };
      }
      await reservationRef.create(reservation);
    } else {
      // Hold the rooms the group picked: each gets a room-block booking on the
      // same dates (like rooms staff assign), checked for double bookings.
      try {
        const assigned = await adminDb.runTransaction(async transaction => {
          const picked = [];
          for (const roomId of wantedRooms) {
            const roomSnap = await transaction.get(adminDb.collection('rooms').doc(roomId));
            if (!roomSnap.exists) throw Object.assign(new Error('One of the rooms you picked could not be found.'), { code: 404 });
            const room = roomSnap.data();
            if (BLOCKED_ROOM_STATUS.includes(String(room.status || '').toLowerCase())) {
              throw Object.assign(new Error(`Room ${room.roomNumber} isn't available. Pick another room.`), { code: 409 });
            }
            const bookings = await transaction.get(adminDb.collection('reservations').where('roomId', '==', roomId));
            const taken = bookings.docs.some(doc => {
              const other = doc.data();
              return holdsRoom(other) && stayRangesOverlap(checkIn, checkOut, dayKeyOf(other.checkIn), dayKeyOf(other.checkOut || other.checkIn));
            });
            if (taken) throw Object.assign(new Error(`Room ${room.roomNumber} was just booked for these dates. Pick another room.`), { code: 409 });
            picked.push({ roomId, room, blockRef: adminDb.collection('reservations').doc() });
          }
          if (stepFree && picked.some(({ room }) => roomHasStairs(room))) {
            throw Object.assign(new Error('Rooms with stairs can’t be selected when a guest needs step-free access.'), { code: 400 });
          }
          const selectedRoomCapacity = picked
            .reduce((sum, { room }) => sum + (Number(getRoomMaximumGuests(room)) || 0), 0);
          if (picked.length && selectedRoomCapacity < totalGuests) {
            throw Object.assign(new Error('The selected rooms need enough combined capacity for everyone.'), { code: 400 });
          }
          const seasonPeriods = picked.length ? await readSeasonPeriods() : [];
          const roomChargeItems = picked.map(({ roomId, room }) => {
            const price = getCorporateRoomCharge(room, {
              bookingType: bookingType === 'daytour' ? 'daytour' : 'overnight',
              nights,
              season: { periods: seasonPeriods, checkIn, checkOut },
              tourPeriod,
            });
            return {
              id: `corporate-room-${roomId}`,
              kind: 'corporate-room',
              roomId,
              description: `Selected room · Room ${room.roomNumber || roomId}`,
              amount: price,
              addedAt: new Date().toISOString(),
            };
          });
          const baseRoomTotal = roomChargeItems.reduce((sum, item) => sum + item.amount, 0);
          const roomExtensionFee = getCorporateRoomExtensionFee(baseRoomTotal, roomExtensionHours);
          if (roomExtensionFee > 0) {
            roomChargeItems.push({
              id: 'corporate-room-time-extension',
              kind: 'corporate-time-extension',
              description: `Extra agreed hours on rooms · ${roomExtensionHours} h at 10% per hour`,
              amount: roomExtensionFee,
              addedAt: new Date().toISOString(),
            });
          }
          // Guests the picked rooms don't sleep pay the entrance.
          const entranceItem = groupEntranceItem(entranceFor(selectedRoomCapacity));
          if (entranceItem) roomChargeItems.push(entranceItem);
          const extraCharges = roomChargeItems.reduce((sum, item) => sum + item.amount, 0);
          const groupName = reservation.companyName || normalizedGuestName;
          const assignedRooms = picked.map(({ roomId, room, blockRef }) => ({
            roomId,
            roomNumber: room.roomNumber || '',
            roomType: room.type || '',
            maxGuests: getRoomMaximumGuests(room) || null,
            blockId: blockRef.id,
            roomRateCharged: true,
            isExtra: false,
          }));
          transaction.create(reservationRef, {
            ...reservation,
            extraCharges,
            roomExtensionFee,
            extraChargeItems: roomChargeItems,
            assignedRooms,
            assignedRoomCount: assignedRooms.length,
            roomsAssignedBy: staff ? (staff.name || staff.email || staff.uid) : 'Guest (online booking)',
          });
          picked.forEach(({ roomId, room, blockRef }) => transaction.set(blockRef, {
            type: ROOM_BLOCK_TYPE,
            corporateId: reservationRef.id,
            groupId: reservationRef.id,
            roomId,
            roomNumber: room.roomNumber || '',
            roomType: room.type || '',
            guestName: `${groupName} (group)`,
            companyName: reservation.companyName,
            checkIn,
            checkOut,
            checkInTime: reservation.checkInTime,
            checkOutTime: reservation.checkOutTime,
            bookingType: 'corporate',
            roomBookingType: bookingType,
            status: reservation.status,
            totalAmount: 0,
            amountPaid: 0,
            extraCharges: 0,
            paymentStatus: 'paid',
            paymentMethod: 'corporate',
            // Unpaid online group: the room is only held for a while, like a
            // room booking waiting for payment (see src/lib/unpaidBookings).
            ...(isUnpaidOnlineGroup(reservation) ? { groupHoldUntil: groupHoldUntil() } : {}),
            notes: `Room for the ${groupName} group (booking #${reservationRef.id.slice(0, 8).toUpperCase()}).`,
            createdAt: FieldValue.serverTimestamp(),
          }));
          return { extraCharges, extraChargeItems: roomChargeItems, assignedRooms, roomExtensionFee };
        });
        if (assigned) {
          reservation.extraCharges = assigned.extraCharges;
          reservation.roomExtensionFee = assigned.roomExtensionFee;
          reservation.extraChargeItems = assigned.extraChargeItems;
          reservation.assignedRooms = assigned.assignedRooms;
        }
      } catch (roomError) {
        if (roomError.code === 400) return reply(400, { error: roomError.message, code: 'ROOM_SELECTION_INVALID' });
        if (roomError.code === 404 || roomError.code === 409) return reply(roomError.code, { error: roomError.message, code: 'ROOM_TAKEN' });
        throw roomError;
      }
    }

    await sendStaffPush({
      roles: ['admin', 'receptionist'],
      title: 'New group booking',
      body: `${normalizedGuestName} · ${totalGuests} guests · ${checkIn}${selectedMealPlan !== 'none' ? ` · ${reservation.mealPlanLabel}` : ''}${wholeProperty ? ' · whole-property rental' : venueQuote.items.length ? ` · ${venueQuote.items.map(item => item.label.split(' · ')[0]).join(', ')}` : ''}`,
      url: '/admin/reservations',
    });

    const baseRoomCharges = (reservation.extraChargeItems || [])
      .filter(item => item.kind === 'corporate-room')
      .reduce((sum, item) => sum + item.amount, 0);
    try {
      if (cleanEmail) await sendReservationPendingEmail({
        guestName: normalizedGuestName,
        email: cleanEmail,
        roomNumber: packageDetails.name,
        roomType: `${totalGuests}-guest group package`,
        checkIn,
        checkOut,
        totalAmount: reservation.totalAmount + reservation.extraCharges,
        nights,
        paymentMethod: isGovernment ? 'agency' : staff ? 'cash' : 'online',
        preferredCheckInTime: normalizedCheckInTime,
        preferredCheckOutTime: normalizedCheckOutTime,
        selectedRooms: (reservation.assignedRooms || []).map(room => room.roomNumber),
        packageAmount: reservation.totalAmount - packageExtensionFee - venueFee,
        packageExtensionFee,
        venueRentals: venueQuote.items,
        roomCharges: baseRoomCharges,
        roomExtensionHours: reservation.roomExtensionHours,
        roomExtensionFee: reservation.roomExtensionFee,
        mealPlan: reservation.mealPlanLabel,
        wholePropertyRental: reservation.wholePropertyRental,
      }, reservationRef.id.slice(0, 8).toUpperCase());
    } catch (emailError) {
      console.error('Failed to send corporate reservation-received email:', emailError);
    }

    return reply(200, {
      reservationId: reservationRef.id,
      totalAmount: reservation.totalAmount + reservation.extraCharges,
      packageAmount: reservation.totalAmount,
      packageExtensionFee,
      venueFee,
      roomCharges: reservation.extraCharges,
      baseRoomCharges,
      roomExtensionHours: reservation.roomExtensionHours,
      roomExtensionFee: reservation.roomExtensionFee,
      mealPlan: selectedMealPlan,
      wholePropertyRental: reservation.wholePropertyRental,
      packageName: packageDetails.name,
      chargeToAgency: isGovernment,
    });
  } catch (error) {
    console.error('create-corporate-reservation error:', error);
    return reply(500, { error: 'Could not create the group reservation. Please try again.' });
  }
}

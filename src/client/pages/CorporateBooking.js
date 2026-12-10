import React, { useEffect, useMemo, useState } from 'react';
import { loadPublicRooms } from '../lib/publicRooms';
import { getRoomDisplayRates, getRoomMaximumGuests, getStayDurationError } from '../../lib/bookingPricing';
import { createPayMongoCheckout } from '../../lib/paymongo';
import { getOnlinePaymentAmount, RESERVATION_DEPOSIT_PERCENTAGE } from '../../lib/paymentPolicy';
import {
  formatCorporateGuestRange, formatLongDate, getCorporateExtraHours, getCorporateNights, getCorporatePackage, getCorporateRoomExtensionFee, getCorporateScheduleHours, getCorporateStayDurationError, getEarliestGroupDate, getGroupAdvanceNoticeError, getGroupGuestError,
  CORPORATE_FEATURE_ROWS, GROUP_MEALS, getGroupEntrance, CORPORATE_OVERNIGHT_TIME_SLOTS, CORPORATE_PACKAGES, CORPORATE_TOUR_TIME_SLOTS, GROUP_ADVANCE_DAYS, MAX_CORPORATE_STAY_NIGHTS, MIN_GROUP_GUESTS, isCorporateFeatureIncluded, isCorporateFeatureOffered, getAllowedCorporatePackages,
} from '../../lib/corporatePackages';
import { NAME_PATTERN, joinGuestName } from '../../lib/nameValidation';
import { phoneTypingError } from '../../lib/liveFieldErrors';
import { FACEBOOK_CONTACT_METHOD, PREFERRED_CONTACT_METHODS, getContactFieldErrors, getContactLinkError } from '../../lib/preferredContactMethods';
import { BRASS, CREAM, FOREST, FOREST_DEEP, INK, LINE, PAPER, SERIF, SANS } from '../components/clientTheme';
import { useResortAvailability } from '../components/ResortAvailabilityContext';
import { openBookingTypeModal } from '../lib/bookingTypeModal';
import { CLIENT_TYPES, DEFAULT_PAYMENT_TERMS_DAYS, normalizeAgencyDetails, PAY_LATER_LABEL, perDiemFit } from '../../lib/agencyBilling';
import BookingSteps from '../components/BookingSteps';
import { decorateRoom } from '../lib/roomCatalog';
import { roomHasStairs } from '../../lib/roomAccess';
import { closedPeriodMessage, findClosedPeriod } from '../../lib/closedDates';
import { describeBooking } from '../../lib/stayDescription';
import { suggestRoomCombinations } from '../../lib/bookingSuggestions';
import RequiredMark from '../components/RequiredMark';
import { DateField, TimeField } from '../../components/ui/date-field';
import { REFERRAL_SOURCES } from '../../lib/referralSources';
import {
  FUNCTION_HALL_BASE_HOURS, FUNCTION_HALL_CAPACITY, FUNCTION_HALL_ID, FUNCTION_HALL_MAX_HOURS, VENUES, VENUE_DISCOUNT_PERCENT, WHOLE_PROPERTY_PRICE,
  getFunctionHallRate, getVenueQuote,
} from '../../lib/venueRentals';

const GROUP_STEPS = ['Your group', 'Dates', 'Rooms', 'Review & pay'];
const formatDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const formatPreferredTime = value => {
  const [hours, minutes] = String(value || '').split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return value;
  if (hours === 0 && minutes === 0) return '12:00 MN';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
};
const addMonths = (date, months) => {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1);
  result.setDate(Math.min(date.getDate(), new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()));
  return result;
};

export default function CorporateBooking() {
  const { available, error: availabilityError, loading: availabilityLoading, closedDates = [] } = useResortAvailability();
  const maxDate = formatDate(addMonths(new Date(), 2));
  // Groups book at least a week ahead (Philippine date).
  const earliestDate = getEarliestGroupDate();
  const [form, setForm] = useState({
    companyName: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    preferredContactMethod: '',
    contactLink: '',
    totalGuests: 15,
    bookingType: 'overnight',
    tourPeriod: 'day',
    checkIn: '',
    checkOut: '',
    scheduleOption: 'morning',
    preferredCheckInTime: '11:00',
    preferredCheckOutTime: '08:00',
    wholePropertyRental: false,
    venueIds: [],
    hallHours: FUNCTION_HALL_BASE_HOURS,
    notes: '',
    referralSource: '',
    clientType: 'family',
    office: '',
    tin: '',
    poNumber: '',
    perDiemRate: '',
  });
  // Government agencies send a request (no online deposit) and pay after the
  // event through their Purchase Order.
  const isGovernment = form.clientType === 'government';
  const isFamily = form.clientType === 'family';
  const [sentRequest, setSentRequest] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [savedReservationId, setSavedReservationId] = useState('');

  const totalGuests = Number(form.totalGuests);
  const isTour = form.bookingType === 'daytour';
  const stayType = isTour ? (form.tourPeriod === 'night' ? 'nighttour' : 'daytour') : 'overnight';
  const stayTypeLabel = stayType === 'daytour' ? 'Day Tour' : stayType === 'nighttour' ? 'Night Tour' : 'Overnight Stay';
  // Nights from the dates (tours count as 1). Until check-out is picked, the
  // price shows for 1 night.
  const nights = getCorporateNights(form.bookingType, form.checkIn, form.checkOut) || 1;
  const corporateStayError = form.bookingType === 'overnight'
    ? getCorporateStayDurationError(form.checkIn, form.checkOut)
    : '';
  // The group can pick a bigger package than its size needs ('' = the fitting one).
  const [pickedPackageId, setPickedPackageId] = useState('');
  const allowedPackages = getAllowedCorporatePackages(totalGuests);
  const selectedPackage = getCorporatePackage(totalGuests, nights, pickedPackageId);
  // Venues the group rents (or the whole property, Bamboo Flex only). They
  // are part of the booking total, so the 50% deposit covers them too.
  const wholeProperty = selectedPackage?.id === 'flex' && form.wholePropertyRental;
  const venueQuote = selectedPackage
    ? getVenueQuote({ venueIds: form.venueIds, hallHours: form.hallHours, totalGuests, packageId: selectedPackage.id, wholeProperty })
    : { items: [], total: 0, discountPercent: 0 };
  const groupPackageTotal = (selectedPackage?.bundleFee || 0) + venueQuote.total;
  const guestName = joinGuestName(form.firstName, form.lastName);
  const depositAmount = selectedPackage ? getOnlinePaymentAmount(groupPackageTotal, 'deposit') : 0;
  const scheduleDurationHours = getCorporateScheduleHours({
    checkIn: form.checkIn,
    checkInTime: form.preferredCheckInTime,
    checkOut: isTour ? form.checkIn : form.checkOut,
    checkOutTime: form.preferredCheckOutTime,
  });
  const roomExtensionHours = getCorporateExtraHours({
    bookingType: form.bookingType,
    checkIn: form.checkIn,
    checkOut: isTour ? form.checkIn : form.checkOut,
    checkInTime: form.preferredCheckInTime,
    checkOutTime: form.preferredCheckOutTime,
  });
  const customSchedule = form.bookingType === 'overnight' && form.scheduleOption === 'custom';
  const scheduleLabel = isTour
    ? CORPORATE_TOUR_TIME_SLOTS[form.tourPeriod === 'night' ? 'night' : 'day'].label
    : customSchedule
      ? `Custom Time · ${formatPreferredTime(form.preferredCheckInTime)} – ${formatPreferredTime(form.preferredCheckOutTime)}`
      : CORPORATE_OVERNIGHT_TIME_SLOTS.find(slot => slot.id === form.scheduleOption)?.label || CORPORATE_OVERNIGHT_TIME_SLOTS[0].label;
  const formatHours = hours => Number.isInteger(hours) ? String(hours) : Number(hours.toFixed(2)).toString();
  const dateValid = Boolean(form.checkIn && (form.bookingType === 'daytour'
    ? form.checkIn >= earliestDate && form.checkIn <= maxDate
    : form.checkOut > form.checkIn && form.checkIn >= earliestDate && form.checkOut <= maxDate && !corporateStayError));
  const guestError = form.totalGuests === '' ? '' : getGroupGuestError(totalGuests);
  const noticeError = form.checkIn ? getGroupAdvanceNoticeError(form.checkIn) : '';

  // The form goes step by step, like a personal booking.
  const [groupStep, setGroupStep] = useState(0);
  const [touched, setTouched] = useState({});
  const [stepFree, setStepFree] = useState(false);
  const closedPeriod = form.checkIn ? findClosedPeriod(closedDates, form.checkIn, form.bookingType === 'daytour' ? form.checkIn : form.checkOut || form.checkIn) : null;
  const contactErrors = getContactFieldErrors(form);
  const [capacityProblem, setCapacityProblem] = useState(null); // resort guest limit, checked below
  const fieldErrors = {
    companyName: isFamily || form.companyName.trim() ? '' : isGovernment ? 'Enter the agency name.' : 'Enter the company or organization name.',
    totalGuests: form.totalGuests === '' ? 'Enter the number of guests.' : guestError,
    firstName: NAME_PATTERN.test(form.firstName.trim()) ? '' : 'Enter a first name (2-35 letters).',
    lastName: NAME_PATTERN.test(form.lastName.trim()) ? '' : 'Enter a last name (2-35 letters).',
    ...contactErrors,
    checkIn: !form.checkIn ? 'Choose a date.' : noticeError
      || (form.checkIn > maxDate ? `Choose a date up to ${formatLongDate(maxDate)}.` : '')
      || (closedPeriod ? closedPeriodMessage(closedPeriod) : '')
      || capacityProblem?.message || '',
    checkOut: form.bookingType === 'daytour' ? '' : !form.checkOut ? 'Choose a check-out date.'
      : form.checkIn && form.checkOut <= form.checkIn ? 'Check-out must be after check-in.'
        : form.checkOut > maxDate ? `Choose a date up to ${formatLongDate(maxDate)}.`
          : corporateStayError || (form.checkIn && getStayDurationError(form.checkIn, form.checkOut)) || '',
    preferredCheckInTime: customSchedule && !form.preferredCheckInTime ? 'Choose a custom check-in time.' : '',
    preferredCheckOutTime: customSchedule && !form.preferredCheckOutTime ? 'Choose a custom check-out time.' : '',
  };
  const touch = event => { const { name } = event.target; setTouched(previous => ({ ...previous, [name]: true })); };
  const visibleError = name => (touched[name] ? fieldErrors[name] : '');
  const fieldError = name => (visibleError(name)
    ? <span role="alert" style={{ color: '#b42318', font: `500 11px/1.5 ${SANS}`, letterSpacing: 0, textTransform: 'none' }}>{visibleError(name)}</span>
    : null);
  const STEP_FIELDS = [['companyName', 'totalGuests', 'firstName', 'lastName', 'email', 'phone', 'preferredContactMethod', 'contactLink'], ['checkIn', 'checkOut', 'preferredCheckInTime', 'preferredCheckOutTime'], [], []];
  const scrollToForm = () => document.getElementById('group-booking-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const goToGroupStep = step => { setErrorMessage(''); setGroupStep(step); setTimeout(scrollToForm, 0); };
  const nextGroupStep = () => {
    const names = STEP_FIELDS[groupStep];
    setTouched(previous => ({ ...previous, ...Object.fromEntries(names.map(name => [name, true])) }));
    const problem = names.map(name => fieldErrors[name]).find(Boolean);
    if (problem) return; // each problem is shown beside its field
    if (groupStep === 0 && isGovernment) {
      const agencyCheck = normalizeAgencyDetails(form);
      if (agencyCheck.error) { setErrorMessage(agencyCheck.error); return; }
    }
    goToGroupStep(groupStep + 1);
  };

  const fit = isGovernment && selectedPackage ? perDiemFit(selectedPackage.averagePerGuestPerNight, form.perDiemRate) : null;

  // Rooms the group can pick (optional): free on the chosen dates.
  const [allRooms, setAllRooms] = useState([]);
  const [freeRoomIds, setFreeRoomIds] = useState(null); // null = not checked yet
  const [roomIds, setRoomIds] = useState([]);
  const [roomFilter, setRoomFilter] = useState('');
  const [showAllRooms, setShowAllRooms] = useState(false);
  const stayEnd = form.bookingType === 'daytour' ? form.checkIn : form.checkOut;
  useEffect(() => {
    loadPublicRooms()
      .then(rooms => setAllRooms(rooms.map(decorateRoom).sort((a, b) => String(a.roomNumber || '').localeCompare(String(b.roomNumber || '')))))
      .catch(() => setAllRooms([]));
  }, []);
  // The resort's guest limit (250 at a time) for this group, shown on the
  // dates step instead of after the whole form is filled in.
  const capacityStay = form.bookingType === 'daytour' ? (form.tourPeriod === 'night' ? 'night' : 'day') : 'overnight';
  const capacityGuests = Number.isInteger(totalGuests) && totalGuests > 0 ? totalGuests : 0;
  useEffect(() => {
    setFreeRoomIds(null);
    setCapacityProblem(null);
    if (!dateValid || noticeError) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      fetch(`/api/room-availability?${new URLSearchParams({
        startDate: form.checkIn, endDate: stayEnd,
        ...(capacityGuests ? { guests: String(capacityGuests), stay: capacityStay } : {}),
      })}`)
        .then(response => (response.ok ? response.json() : Promise.reject()))
        .then(data => {
          if (!active) return;
          const free = Array.isArray(data.availableRoomIds) ? data.availableRoomIds : [];
          setFreeRoomIds(free);
          setRoomIds(current => current.filter(id => free.includes(id)));
          setCapacityProblem(data.resortFull || data.capacityProblem || null);
        })
        .catch(() => { if (active) setFreeRoomIds([]); });
    }, 400);
    return () => { active = false; clearTimeout(timer); };
  }, [form.checkIn, stayEnd, dateValid, noticeError, capacityGuests, capacityStay]);
  const freeRooms = useMemo(() => freeRoomIds
    ? allRooms.filter(room => freeRoomIds.includes(room.id) && (!stepFree || !roomHasStairs(room)))
    : [], [allRooms, freeRoomIds, stepFree]);
  const matchingFreeRooms = useMemo(() => {
    const query = roomFilter.trim().toLowerCase();
    if (!query) return freeRooms;
    return freeRooms.filter(room => [
      room.title, room.groupTitle, room.roomNumber, room.location,
    ].some(value => String(value || '').toLowerCase().includes(query)));
  }, [freeRooms, roomFilter]);
  const visibleFreeRooms = showAllRooms ? matchingFreeRooms : matchingFreeRooms.slice(0, 5);
  const stairRoomsHidden = stepFree && freeRoomIds ? allRooms.filter(room => freeRoomIds.includes(room.id) && roomHasStairs(room)).length : 0;
  const suggestedRoomSets = useMemo(() => suggestRoomCombinations(freeRooms, totalGuests, 5), [freeRooms, totalGuests]);
  const [photoIndex, setPhotoIndex] = useState({});
  // Room whose description is shown over its photo (tap the photo again to hide).
  const [infoRoomId, setInfoRoomId] = useState('');
  const movePhoto = (room, by) => setPhotoIndex(current => ({ ...current, [room.id]: ((current[room.id] || 0) + by + room.gallery.length) % room.gallery.length }));
  const pickedRooms = allRooms.filter(room => roomIds.includes(room.id));
  const selectedRoomCapacity = pickedRooms.reduce((sum, room) => sum + (getRoomMaximumGuests(room) || 0), 0);
  const roomRateKind = form.bookingType === 'daytour' ? 'daytour' : 'overnight';
  const roomRateDetails = pickedRooms.map(room => ({ room, unitRate: getRoomDisplayRates(room)[roomRateKind] }));
  const roomChargeEstimate = roomRateDetails.every(item => item.unitRate > 0)
    ? roomRateDetails.reduce((sum, item) => sum + item.unitRate * nights, 0)
    : null;
  const roomExtensionEstimate = pickedRooms.length === 0
    ? 0
    : roomChargeEstimate === null ? null : getCorporateRoomExtensionFee(roomChargeEstimate, roomExtensionHours);
  const roomTotalEstimate = roomChargeEstimate === null || roomExtensionEstimate === null
    ? null
    : roomChargeEstimate + roomExtensionEstimate;
  // Guests the picked rooms don't sleep pay the entrance (rooms include it).
  const groupEntrance = getGroupEntrance({
    totalGuests: Number.isInteger(totalGuests) ? totalGuests : 0,
    roomCapacity: pickedRooms.length ? selectedRoomCapacity : 0,
    bookingType: form.bookingType,
    tourPeriod: form.tourPeriod,
  });
  const toggleRoom = id => {
    setRoomIds(current => current.includes(id)
      ? current.filter(roomId => roomId !== id)
      : [...current, id]);
  };
  useEffect(() => {
    if (!stepFree || !allRooms.length) return;
    const inaccessible = new Set(allRooms.filter(room => roomHasStairs(room)).map(room => room.id));
    setRoomIds(current => current.filter(id => !inaccessible.has(id)));
  }, [stepFree, allRooms]);
  // Group bookings have a shorter maximum stay than individual room bookings.
  const lastCheckOut = (() => {
    if (!form.checkIn) return maxDate;
    const date = new Date(`${form.checkIn}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + MAX_CORPORATE_STAY_NIGHTS);
    const key = date.toISOString().slice(0, 10);
    return maxDate && maxDate < key ? maxDate : key;
  })();

  const packageFeatures = useMemo(() => selectedPackage
    ? CORPORATE_FEATURE_ROWS.filter(row => isCorporateFeatureIncluded(selectedPackage.id, nights, row.id, { hasRooms: roomIds.length > 0 }))
    : [], [selectedPackage, nights, roomIds.length]);

  const changeField = event => {
    const { name, value, type, checked } = event.target;
    // Dates and choices are checked straight away; typed fields when left.
    if (['checkIn', 'checkOut', 'totalGuests', 'preferredContactMethod'].includes(name)) {
      setTouched(previous => ({ ...previous, [name]: true, ...(name === 'preferredContactMethod' ? { email: true, phone: true } : {}) }));
    }
    // A mobile number that can no longer be valid is flagged while typing.
    if (name === 'phone' && phoneTypingError(value)) setTouched(previous => ({ ...previous, phone: true }));
    setForm(previous => ({
      ...previous,
      [name]: type === 'checkbox' ? checked : value,
      ...(name === 'bookingType' && value === 'daytour' ? { checkOut: previous.checkIn } : {}),
      ...(name === 'checkIn' && previous.bookingType === 'daytour' ? { checkOut: value } : {}),
      ...(name === 'checkIn' && previous.bookingType === 'overnight' && previous.checkOut && previous.checkOut <= value ? { checkOut: '' } : {}),
    }));
  };
  const selectOvernightTimeChoice = event => {
    const choice = CORPORATE_OVERNIGHT_TIME_SLOTS.find(option => option.id === event.target.value);
    setForm(previous => ({
      ...previous,
      scheduleOption: event.target.value,
      preferredCheckInTime: choice?.checkIn || previous.preferredCheckInTime || '11:00',
      preferredCheckOutTime: choice?.checkOut || previous.preferredCheckOutTime || '08:00',
    }));
  };
  const selectStayType = event => {
    const value = event.target.value;
    setForm(previous => {
      if (value === 'daytour' || value === 'nighttour') {
        const period = value === 'nighttour' ? 'night' : 'day';
        const schedule = CORPORATE_TOUR_TIME_SLOTS[period];
        return {
          ...previous,
          bookingType: 'daytour',
          tourPeriod: period,
          checkOut: previous.checkIn,
          preferredCheckInTime: schedule.checkIn,
          preferredCheckOutTime: schedule.checkOut,
        };
      }
      const standard = CORPORATE_OVERNIGHT_TIME_SLOTS[0];
      return {
        ...previous,
        bookingType: 'overnight',
        tourPeriod: 'day',
        checkOut: previous.checkOut && previous.checkOut > previous.checkIn ? previous.checkOut : '',
        scheduleOption: standard.id,
        preferredCheckInTime: standard.checkIn,
        preferredCheckOutTime: standard.checkOut,
      };
    });
  };

  const startPayment = async reservationId => {
    const { checkoutUrl } = await createPayMongoCheckout({
      reservationId,
      paymentType: 'booking',
      paymentChoice: 'deposit',
    });
    window.location.href = checkoutUrl;
  };

  const submit = async event => {
    event.preventDefault();
    if (groupStep < GROUP_STEPS.length - 1) { nextGroupStep(); return; }
    setErrorMessage('');
    if (availabilityLoading || !available) {
      setErrorMessage(availabilityError || 'Reservations are temporarily closed.');
      return;
    }
    if (!selectedPackage) {
      setErrorMessage(getGroupGuestError(totalGuests));
      return;
    }
    if (noticeError) {
      setErrorMessage(noticeError);
      return;
    }
    if (roomIds.length && selectedRoomCapacity < totalGuests) {
      setErrorMessage('The selected rooms need enough combined capacity for everyone. Choose more rooms or continue without selecting rooms.');
      setGroupStep(2);
      return;
    }
    if (!dateValid) {
      setErrorMessage(`Choose dates from ${formatLongDate(earliestDate)} through ${formatLongDate(maxDate)}.`);
      return;
    }
    if (capacityProblem) {
      setErrorMessage(capacityProblem.message);
      setGroupStep(1);
      return;
    }
    if (!NAME_PATTERN.test(form.firstName.trim()) || !NAME_PATTERN.test(form.lastName.trim())) {
      setErrorMessage('Enter a valid first and last name (2–35 letters each).');
      return;
    }
    const contactProblem = STEP_FIELDS[0].map(name => fieldErrors[name]).find(Boolean);
    if (contactProblem) {
      setErrorMessage(contactProblem);
      setGroupStep(0);
      return;
    }
    const agency = isGovernment ? normalizeAgencyDetails(form) : { value: null };
    if (agency.error) {
      setErrorMessage(agency.error);
      return;
    }

    setSubmitting(true);
    let reservationId = savedReservationId;
    try {
      if (!reservationId) {
        const response = await fetch('/api/create-corporate-reservation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyName: form.companyName.trim(),
            roomIds,
            stepFree,
            firstName: form.firstName.trim(),
            lastName: form.lastName.trim(),
            guestName,
            email: form.email.trim(),
            phone: form.phone.trim(),
            preferredContactMethod: form.preferredContactMethod,
            contactLink: form.preferredContactMethod === FACEBOOK_CONTACT_METHOD ? form.contactLink.trim() : '',
            totalGuests,
            packageId: selectedPackage?.upgraded ? selectedPackage.id : '',
            bookingType: form.bookingType,
            tourPeriod: form.tourPeriod,
            checkIn: form.checkIn,
            checkOut: form.bookingType === 'daytour' ? form.checkIn : form.checkOut,
            scheduleOption: form.bookingType === 'overnight' ? form.scheduleOption : form.tourPeriod,
            preferredCheckInTime: form.preferredCheckInTime,
            preferredCheckOutTime: form.preferredCheckOutTime,
            wholePropertyRental: wholeProperty,
            venueIds: wholeProperty ? [] : form.venueIds,
            ...(!wholeProperty && form.venueIds.includes(FUNCTION_HALL_ID) ? { hallHours: Number(form.hallHours) } : {}),
            notes: form.notes.trim(),
            referralSource: form.referralSource,
            clientType: form.clientType,
            ...(isGovernment ? { agency: agency.value } : {}),
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          // A picked room was just taken: check the free rooms again.
          if (result.code === 'ROOM_TAKEN') setFreeRoomIds(null);
          if (result.code === 'VENUE_TAKEN') setGroupStep(2);
          throw new Error(result.error || 'Could not create the group reservation.');
        }
        reservationId = result.reservationId;
        if (!reservationId) throw new Error('The group reservation was created without a reference. Please contact the resort.');
        setSavedReservationId(reservationId);
        if (result.chargeToAgency) {
          setSentRequest({ reference: reservationId.slice(0, 8).toUpperCase(), email: form.email.trim() });
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
      }
      await startPayment(reservationId);
    } catch (error) {
      setErrorMessage(reservationId
        ? `Your group request is saved as #${reservationId.slice(0, 8).toUpperCase()}, but payment checkout could not start. You can retry the deposit payment. ${error.message}`
        : error.message || 'Could not start your group reservation. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputStyle = { width: '100%', boxSizing: 'border-box', border: `1px solid ${LINE}`, background: '#fff', padding: '12px', color: INK, font: `13px ${SANS}` };
  const labelStyle = { display: 'grid', gap: '7px', color: FOREST, font: `600 10px ${SANS}`, letterSpacing: '.08em', textTransform: 'uppercase' };

  return (
    <main style={{ background: PAPER, minHeight: '100vh', paddingBottom: '88px' }}>
      <style>{`
        @media (max-width: 800px) {
          .corporate-booking-layout { grid-template-columns: minmax(0, 1fr) !important; padding: 24px 16px !important; }
          .corporate-booking-layout > *, .corporate-booking-layout form > section { min-width: 0; }
          .corporate-booking-summary { position: static !important; }
          .corporate-packages-top { padding: 24px 16px 0 !important; }
        }
        @media (max-width: 640px) {
          .corporate-packages-top .pkg-table { display: none !important; }
          .corporate-packages-top .pkg-cards { display: grid !important; }
        }
        .lk-room-tray { position: sticky; bottom: 12px; z-index: 20; margin-top: 18px; background: ${CREAM}; color: ${INK};
          border: 1px solid ${LINE}; border-left: 4px solid ${BRASS}; padding: 16px 18px; display: grid; gap: 12px;
          box-shadow: 0 14px 30px -12px rgba(35,42,27,.35); font-family: ${SANS}; }
        .lk-room-tray__head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
        .lk-room-tray__kicker { display: block; color: ${BRASS}; font: 600 10px ${SANS}; letter-spacing: .16em; text-transform: uppercase; }
        .lk-room-tray__count { display: block; font: 500 26px/1.1 ${SERIF}; color: ${FOREST_DEEP}; }
        .lk-room-tray__count span { font: 400 14px ${SANS}; color: #6b6a5c; }
        .lk-room-tray__total { display: grid; justify-items: end; font-size: 11px; color: #6b6a5c; }
        .lk-room-tray__total strong { font: 500 20px ${SERIF}; color: ${FOREST_DEEP}; }
        .lk-room-tray__chips { list-style: none; margin: 0; padding: 0; display: flex; gap: 8px; overflow-x: auto; scrollbar-width: thin; }
        .lk-room-tray__chips li { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; background: #fff; border: 1px solid ${LINE}; padding: 4px 4px 4px 4px; max-width: 240px; }
        .lk-room-tray__chips img { width: 36px; height: 36px; object-fit: cover; display: block; }
        .lk-room-tray__chips li > span { font: 600 12px/1.3 ${SANS}; color: ${FOREST_DEEP}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .lk-room-tray__chips em { display: block; font: 400 11px ${SANS}; font-style: normal; color: #6b6a5c; }
        .lk-room-tray__chips button { border: 0; background: transparent; color: #6b6a5c; width: 28px; height: 28px; font-size: 18px; line-height: 1; cursor: pointer; }
        .lk-room-tray__chips button:hover { color: #9b2c24; }
        .lk-room-tray__meter { display: grid; gap: 6px; }
        .lk-room-tray__bar { height: 6px; background: #e7e0cb; overflow: hidden; }
        .lk-room-tray__bar span { display: block; height: 100%; transition: width .3s ease; }
        .lk-room-tray__meter-text { font-size: 12px; color: ${FOREST}; }
        .lk-room-tray__actions { display: flex; justify-content: flex-end; align-items: center; gap: 14px; flex-wrap: wrap; }
        .lk-room-tray__clear { border: 0; background: none; color: ${INK}; font: 500 11px ${SANS}; letter-spacing: .14em; text-transform: uppercase; text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
        .lk-room-tray__next { border: 0; background: ${FOREST_DEEP}; color: #fff; padding: 12px 18px; font: 600 11px ${SANS}; letter-spacing: .12em; text-transform: uppercase; cursor: pointer; }
        .lk-room-tray__next:disabled { opacity: .45; cursor: not-allowed; }
        @media (max-width: 520px) {
          .lk-room-tray { padding: 14px; bottom: 78px; } /* clears the chat button */
          .lk-room-tray__actions { justify-content: space-between; }
          .lk-room-tray__next { flex: 1; }
        }
        .pkg-table tbody tr:nth-child(even) { background: #f5f5f5; }
        .pkg-table th, .pkg-table td { border-right: 1px solid #dedede; }
        .pkg-table th:last-child, .pkg-table td:last-child { border-right: 0; }
      `}</style>
      <header style={{ background: FOREST_DEEP, color: '#fff', padding: '64px 24px 56px' }}>
        <div style={{ maxWidth: '1100px', margin: '0 auto' }}>
          <button type="button" onClick={openBookingTypeModal} style={{ border: 0, background: 'transparent', color: '#e4d4a7', padding: 0, marginBottom: '24px', cursor: 'pointer', font: `600 11px ${SANS}` }}>← CHANGE BOOKING TYPE</button>
          <div style={{ color: '#e4d4a7', font: `600 11px ${SANS}`, letterSpacing: '.16em', textTransform: 'uppercase', marginBottom: '12px' }}>Big Group Booking · Families, companies & agencies · {MIN_GROUP_GUESTS} pax or more</div>
          <h1 style={{ margin: '0 0 12px', font: `500 clamp(38px, 6vw, 64px)/1.05 ${SERIF}` }}>Bring the whole group.</h1>
          <p style={{ maxWidth: '650px', color: 'rgba(255,255,255,.76)', font: `14px/1.8 ${SANS}`, margin: 0 }}>For family reunions, celebrations, company outings and government events. Select your group size to see its flat, one-time bundle fee. Room arrangements depend on your group’s requirements and the specific rooms requested; choose available rooms or ask the resort to assign them.</p>
        </div>
      </header>

      {/* Packages first, so guests compare tiers before filling in the form. */}
      <div className="corporate-packages-top" style={{ maxWidth: '1100px', margin: '0 auto', padding: '38px 24px 0' }}>
        <section style={{ background: '#fff', border: `1px solid ${LINE}`, padding: '24px' }}>
          <h2 style={{ color: FOREST_DEEP, font: `500 28px ${SERIF}`, margin: '0 0 8px' }}>Compare packages</h2>
          <p style={{ color: '#6b6a5c', font: `12px/1.7 ${SANS}`, margin: '0 0 16px' }}>
            Your tier depends on the number of guests. The bundle fee is a one-time flat price for the whole group and does not increase with guest count or nights.
            Inclusions shown for {isTour ? stayTypeLabel.toLowerCase() : `${nights} night${nights === 1 ? '' : 's'}`}. Availability of accommodation and whole-property rental is confirmed by the resort.
          </p>
          <div className="pkg-table" style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: '620px', borderCollapse: 'collapse', font: `12px/1.5 ${SANS}`, color: INK }}>
              <thead>
                <tr style={{ background: CREAM }}>
                  <th scope="col" style={{ textAlign: 'left', padding: '12px', minWidth: '260px' }}>Package inclusion</th>
                  {CORPORATE_PACKAGES.map(tier => {
                    const yours = selectedPackage?.id === tier.id;
                    return (
                      <th key={tier.id} scope="col" style={{ padding: '12px 8px', textAlign: 'center', background: yours ? FOREST : undefined, color: yours ? '#fff' : undefined, verticalAlign: 'top' }}>
                        <span style={{ display: 'block', fontWeight: 700, textTransform: 'uppercase' }}>{tier.name}</span>
                        <span style={{ display: 'block', fontWeight: 700 }}>₱{tier.bundleFee.toLocaleString()} flat group bundle</span>
                        <span style={{ display: 'block', fontWeight: 400, lineHeight: 1.3 }}>One-time fee for {formatCorporateGuestRange(tier)} guests</span>
                        {yours && <span style={{ display: 'block', marginTop: '4px', font: `600 9px ${SANS}`, letterSpacing: '.12em', color: yours ? '#e4d4a7' : FOREST }}>YOUR GROUP</span>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>{CORPORATE_FEATURE_ROWS.map(row => (
                <tr key={row.id} style={{ borderBottom: `1px solid ${LINE}` }}>
                  <th scope="row" style={{ textAlign: 'left', fontWeight: 500, padding: '12px', verticalAlign: 'top' }}>
                    <div>{row.tableTitle || row.label}</div>
                    {row.details && <ul style={{ margin: '8px 0 0', paddingLeft: '20px', fontWeight: 400 }}>{row.details.map(detail => <li key={detail}>{detail}</li>)}</ul>}
                  </th>
                  {CORPORATE_PACKAGES.map(tier => (
                    <td key={tier.id} aria-label={`${tier.name}: ${isCorporateFeatureOffered(tier.id, row.id) ? 'included' : 'not included'}`} style={{ textAlign: 'center', verticalAlign: 'middle', padding: '12px', background: selectedPackage?.id === tier.id ? '#f1f5ec' : undefined, color: isCorporateFeatureOffered(tier.id, row.id) ? FOREST : '#aaa', fontSize: '16px', fontWeight: 700 }}>
                      {isCorporateFeatureOffered(tier.id, row.id) ? '✓' : '×'}
                    </td>
                  ))}
                </tr>
              ))}</tbody>
            </table>
          </div>
          {/* Phones: one card per package, so nothing is hidden off to the side. */}
          <div className="pkg-cards" style={{ display: 'none', gap: '12px' }}>
            {CORPORATE_PACKAGES.map(tier => {
              const yours = selectedPackage?.id === tier.id;
              const included = CORPORATE_FEATURE_ROWS.filter(row => isCorporateFeatureOffered(tier.id, row.id));
              return (
                <article key={tier.id} style={{ border: `1px solid ${yours ? FOREST : LINE}`, background: yours ? '#f1f5ec' : '#fff', padding: '14px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ color: FOREST_DEEP, font: `600 16px ${SANS}` }}>{tier.name}</strong>
                    {yours && <span style={{ background: FOREST, color: '#fff', font: `600 9px ${SANS}`, letterSpacing: '.12em', padding: '3px 8px' }}>YOUR GROUP</span>}
                  </div>
                  <div style={{ color: '#626355', font: `12px/1.6 ${SANS}`, margin: '2px 0 8px' }}>
                    {formatCorporateGuestRange(tier)} guests · ₱{tier.bundleFee.toLocaleString()} flat group bundle
                  </div>
                  <ul style={{ margin: 0, padding: 0, listStyle: 'none', color: INK, font: `12px/1.7 ${SANS}` }}>
                    {included.map(row => <li key={row.id}><span aria-hidden="true" style={{ color: FOREST, fontWeight: 700 }}>✓</span> {row.tableTitle || row.label}{row.details && <ul style={{ margin: '2px 0 8px', paddingLeft: '22px', listStyle: 'disc' }}>{row.details.map(detail => <li key={detail}>{detail}</li>)}</ul>}</li>)}
                  </ul>
                </article>
              );
            })}
          </div>
        </section>
      </div>

      <div className="corporate-booking-layout" style={{ maxWidth: '1100px', margin: '0 auto', padding: '38px 24px', display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(280px, .75fr)', gap: '24px', alignItems: 'start' }}>
        {sentRequest ? (
          <section role="status" style={{ background: '#fff', border: `1px solid ${LINE}`, padding: '28px' }}>
            <h2 style={{ color: FOREST_DEEP, font: `500 28px ${SERIF}`, margin: '0 0 10px' }}>Request sent: #{sentRequest.reference}</h2>
            <p style={{ color: INK, font: `14px/1.7 ${SANS}`, margin: '0 0 10px' }}>Thank you. {sentRequest.email ? <>We emailed a copy to <strong>{sentRequest.email}</strong>.</> : 'The resort will contact you using your preferred contact method.'}</p>
            <ol style={{ color: '#4b4d42', font: `13px/1.8 ${SANS}`, paddingLeft: '20px', margin: 0 }}>
              <li>Our team sends your agency a quotation.</li>
              <li>Your agency issues the Purchase Order (PO) and sends it to us.</li>
              <li>We confirm the booking once the PO is received.</li>
              <li>Your group enjoys the stay first: nothing to pay at check-in or check-out.</li>
              <li>After the event, we send the Statement of Account and your agency pays within {DEFAULT_PAYMENT_TERMS_DAYS} days after check-out.</li>
            </ol>
          </section>
        ) : (
        <form id="group-booking-form" noValidate onSubmit={submit} style={{ display: 'grid', gap: '22px', scrollMarginTop: '100px', minWidth: 0 }}>
          <BookingSteps steps={GROUP_STEPS} current={groupStep} onStep={goToGroupStep} style={{ marginBottom: 0 }} />
          {groupStep === 0 && (
          <section style={{ background: '#fff', border: `1px solid ${LINE}`, padding: '24px' }}>
            <h2 style={{ color: FOREST_DEEP, font: `500 28px ${SERIF}`, margin: '0 0 18px' }}>Your group</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
              <label style={labelStyle}>Who is booking?<select name="clientType" value={form.clientType} onChange={changeField} style={inputStyle}>{CLIENT_TYPES.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}</select></label>
              <label style={labelStyle}><span>{isGovernment ? 'Agency name' : isFamily ? 'Group name' : 'Company / organization'}{!isFamily && <RequiredMark />}</span><input required={!isFamily} maxLength={120} name="companyName" value={form.companyName} onChange={changeField} placeholder={isGovernment ? 'e.g. Department of Education' : isFamily ? 'e.g. Santos family reunion' : ''} onBlur={touch} aria-invalid={Boolean(visibleError('companyName'))} style={inputStyle} />{fieldError('companyName')}</label>
              {isGovernment && (
                <>
                  <label style={labelStyle}>Office / unit<input maxLength={120} name="office" value={form.office} onChange={changeField} placeholder="e.g. Region III, HR Division" style={inputStyle} /></label>
                  <label style={labelStyle}>Agency TIN<input maxLength={20} name="tin" value={form.tin} onChange={changeField} placeholder="123-456-789-000" style={inputStyle} /></label>
                  <label style={labelStyle}>Per diem per person per day<input type="number" min="0" max="20000" name="perDiemRate" value={form.perDiemRate} onChange={changeField} placeholder="₱" style={inputStyle} /></label>
                  <label style={labelStyle}>Purchase Order no.<input maxLength={40} name="poNumber" value={form.poNumber} onChange={changeField} placeholder="Can be sent later" style={inputStyle} /></label>
                </>
              )}
              <label style={labelStyle}><span>Number of guests ({MIN_GROUP_GUESTS} pax or more)<RequiredMark /></span><input required type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" name="totalGuests" value={form.totalGuests} onChange={event => changeField({ target: { name: 'totalGuests', value: event.target.value.replace(/\D/g, '').slice(0, 3), type: 'text' } })} aria-invalid={Boolean(guestError)} style={inputStyle} />{fieldError('totalGuests')}</label>
              {allowedPackages.length > 0 && (
                <fieldset style={{ gridColumn: '1 / -1', border: 0, margin: 0, padding: 0, minWidth: 0 }}>
                  <legend style={{ ...labelStyle, display: 'block', marginBottom: '8px' }}>Package</legend>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
                    {allowedPackages.map((tier, index) => {
                      const on = selectedPackage?.id === tier.id;
                      return (
                        <button key={tier.id} type="button" aria-pressed={on} onClick={() => setPickedPackageId(index === 0 ? '' : tier.id)}
                          style={{ textAlign: 'left', border: `1px solid ${on ? FOREST_DEEP : LINE}`, outline: on ? `1px solid ${FOREST_DEEP}` : 'none', background: on ? CREAM : '#fff', color: INK, padding: '12px 14px', cursor: 'pointer', font: `13px/1.5 ${SANS}` }}>
                          <strong style={{ display: 'block', font: `500 17px ${SERIF}`, color: FOREST_DEEP }}>{tier.name}</strong>
                          <span style={{ display: 'block' }}>₱{tier.bundleFee.toLocaleString()} for the group</span>
                          <span style={{ display: 'block', color: index === 0 ? FOREST : BRASS, fontSize: '11px', fontWeight: 600 }}>{index === 0 ? 'Fits your group size' : 'Upgrade: more bundles and perks'}</span>
                        </button>
                      );
                    })}
                  </div>
                  {allowedPackages.length > 1 && <p style={{ margin: '8px 0 0', color: '#626355', font: `12px/1.6 ${SANS}` }}>You can pick a bigger package to get its free gifts and perks. You pay that package's fee.</p>}
                </fieldset>
              )}
              <label style={labelStyle}><span>Contact first name<RequiredMark /></span><input required minLength="2" maxLength="35" name="firstName" value={form.firstName} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('firstName'))} style={inputStyle} />{fieldError('firstName')}</label>
              <label style={labelStyle}><span>Contact last name<RequiredMark /></span><input required minLength="2" maxLength="35" name="lastName" value={form.lastName} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('lastName'))} style={inputStyle} />{fieldError('lastName')}</label>
              <label style={labelStyle}><span>Email address{form.preferredContactMethod === 'Email' && <RequiredMark />}</span><input type="email" maxLength="254" name="email" value={form.email} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('email'))} style={inputStyle} />{fieldError('email')}</label>
              <label style={labelStyle}><span>Mobile number{form.preferredContactMethod === 'Phone' && <RequiredMark />}</span><input type="tel" inputMode="numeric" maxLength="11" placeholder="09XXXXXXXXX" name="phone" value={form.phone} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('phone'))} style={inputStyle} />{fieldError('phone')}</label>
              <label style={labelStyle}><span>Preferred Contact Method<RequiredMark /></span><select name="preferredContactMethod" value={form.preferredContactMethod} onChange={changeField} style={inputStyle}><option value="">Select a method</option>{PREFERRED_CONTACT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}</select>{fieldError('preferredContactMethod')}
                {['Email', 'Phone'].includes(form.preferredContactMethod) && (
                  <span style={{ font: `500 12px/1.5 ${SANS}`, letterSpacing: 0, textTransform: 'none', color: FOREST_DEEP }}>
                    {(form.preferredContactMethod === 'Email' ? form.email : form.phone).trim()
                      ? <>We'll contact you at <strong style={{ overflowWrap: 'anywhere' }}>{(form.preferredContactMethod === 'Email' ? form.email : form.phone).trim()}</strong></>
                      : `Enter your ${form.preferredContactMethod === 'Email' ? 'email address' : 'mobile number'} above.`}
                  </span>
                )}
              </label>
              {form.preferredContactMethod === FACEBOOK_CONTACT_METHOD && (
                <label style={labelStyle}><span>Facebook profile link<RequiredMark /></span>
                  <input type="url" maxLength="200" name="contactLink" value={form.contactLink} onChange={changeField} onBlur={touch} placeholder="https://www.facebook.com/your.name" style={inputStyle} />
                  <span style={{ font: `500 11px/1.5 ${SANS}`, letterSpacing: 0, textTransform: 'none', color: form.contactLink && getContactLinkError(form.preferredContactMethod, form.contactLink) ? '#b42318' : '#6b7280' }}>
                    {(form.contactLink && getContactLinkError(form.preferredContactMethod, form.contactLink)) || 'Copy the link from your Facebook profile and paste it here.'}
                  </span>
                </label>
              )}
              <label style={labelStyle}>How did you hear about us?
                <select name="referralSource" value={form.referralSource} onChange={changeField} style={inputStyle}>
                  <option value="">Choose one (optional)</option>
                  {REFERRAL_SOURCES.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}
                </select>
              </label>
            </div>
          </section>
          )}

          {groupStep === 1 && (
          <section style={{ background: '#fff', border: `1px solid ${LINE}`, padding: '24px' }}>
            <h2 style={{ color: FOREST_DEEP, font: `500 28px ${SERIF}`, margin: '0 0 18px' }}>Dates and stay</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
              <label style={labelStyle}>Stay type<select value={stayType} onChange={selectStayType} style={inputStyle}>
                <option value="daytour">{CORPORATE_TOUR_TIME_SLOTS.day.label}</option>
                <option value="nighttour">{CORPORATE_TOUR_TIME_SLOTS.night.label}</option>
                <option value="overnight">Overnight Stay (21-hour standard blocks)</option>
              </select></label>
              <label style={labelStyle}><span>{isTour ? 'Event date' : 'Check-in'}<RequiredMark /></span><DateField name="checkIn" min={earliestDate} max={maxDate} value={form.checkIn} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('checkIn'))} style={inputStyle} />{fieldError('checkIn')}</label>
              {form.bookingType === 'overnight' && <label style={labelStyle}><span>Check-out (up to {MAX_CORPORATE_STAY_NIGHTS} nights)<RequiredMark /></span><DateField name="checkOut" min={form.checkIn || earliestDate} max={lastCheckOut} value={form.checkOut} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('checkOut'))} style={inputStyle} />{fieldError('checkOut')}</label>}
            </div>
            {form.bookingType === 'overnight' && form.checkIn && form.checkOut && form.checkOut > form.checkIn && (
              <p style={{ margin: '14px 0 0', color: FOREST, font: `600 13px/1.6 ${SANS}` }}>
                {nights} night{nights === 1 ? '' : 's'} · {formatLongDate(form.checkIn)} to {formatLongDate(form.checkOut)}{nights > MAX_CORPORATE_STAY_NIGHTS ? ` (the most is ${MAX_CORPORATE_STAY_NIGHTS} nights)` : ''}
              </p>
            )}
            {form.bookingType === 'overnight' ? (
              <>
                <label style={{ ...labelStyle, marginTop: '18px' }}>Check-in / check-out time
                <select value={form.scheduleOption} onChange={selectOvernightTimeChoice} style={inputStyle}>
                  {CORPORATE_OVERNIGHT_TIME_SLOTS.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
                </select>
                </label>
                {customSchedule && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginTop: '14px' }}>
                  <label style={labelStyle}><span>Custom check-in time<RequiredMark /></span>
                    <TimeField name="preferredCheckInTime" value={form.preferredCheckInTime} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('preferredCheckInTime'))} style={inputStyle} required />
                    {fieldError('preferredCheckInTime')}
                  </label>
                  <label style={labelStyle}><span>Custom check-out time<RequiredMark /></span>
                    <TimeField name="preferredCheckOutTime" value={form.preferredCheckOutTime} onChange={changeField} onBlur={touch} aria-invalid={Boolean(visibleError('preferredCheckOutTime'))} style={inputStyle} required />
                    {fieldError('preferredCheckOutTime')}
                  </label>
                </div>}
              </>
            ) : (
              <p style={{ margin: '14px 0 0', color: FOREST, font: `600 13px/1.6 ${SANS}` }}>{scheduleLabel}</p>
            )}
            <p style={{ margin: '8px 0 0', color: '#626355', font: `12px/1.6 ${SANS}` }}>
              {customSchedule
                ? `Custom schedule is subject to resort availability confirmation. ${scheduleDurationHours === null ? '' : `${formatHours(scheduleDurationHours)} hours total${roomExtensionHours > 0 ? ` · ${formatHours(roomExtensionHours)} extra hours` : ''}.`}`
                : 'The selected time block is subject to resort availability confirmation. Need to arrive earlier or leave later? Contact the resort first; extra hours are 10% of your package rate per hour.'}
            </p>
            <p style={{ margin: '14px 0 0', padding: '10px 12px', background: CREAM, color: '#626355', font: `12px/1.6 ${SANS}` }}>
              {`Overnight group stays can be 1 to ${MAX_CORPORATE_STAY_NIGHTS} nights. Group and corporate bookings must be made at least ${GROUP_ADVANCE_DAYS} days before check-in, so the resort can inspect and prepare the areas. The earliest date you can choose is ${formatLongDate(earliestDate)}.`}
            </p>
            <label style={{ ...labelStyle, marginTop: '18px' }}>Additional details<textarea name="notes" maxLength="1000" rows="4" value={form.notes} onChange={changeField} placeholder="Tell us about your retreat, seminar, or event needs." style={{ ...inputStyle, resize: 'vertical' }} /></label>
          </section>
          )}

          {groupStep === 2 && (
          <section style={{ background: '#fff', border: `1px solid ${LINE}`, padding: '24px', minWidth: 0 }}>
            <h2 style={{ color: FOREST_DEEP, font: `500 28px ${SERIF}`, margin: '0 0 6px' }}>Choose your rooms</h2>
            <p style={{ margin: '0 0 14px', color: '#626355', font: `13px/1.6 ${SANS}` }}>Rooms are optional. Choose the specific available rooms your group wants, or continue without selecting rooms. Every selected room is charged separately at its room rate and added to the group package fee. The resort can also assign rooms later.</p>
            <p style={{ margin: '0 0 14px', color: '#626355', font: `12px/1.6 ${SANS}` }}>
              <strong style={{ color: INK }}>Meals are optional</strong> and not included in the package. You’re welcome to bring your own food. Meals can be ordered at the resort for the guests who want them: plated meal ₱{GROUP_MEALS.plated.toLocaleString()} or buffet ₱{GROUP_MEALS.buffet.toLocaleString()} per guest, paid with your balance.
            </p>
            <fieldset style={{ border: `1px solid ${LINE}`, padding: '14px 16px', margin: '0 0 16px', minWidth: 0 }}>
              <legend style={{ padding: '0 6px', color: FOREST_DEEP, font: `600 13px ${SANS}` }}>Venues (optional)</legend>
              <p style={{ margin: '0 0 10px', color: '#626355', font: `12px/1.6 ${SANS}` }}>
                Rent a venue for your event. One group per venue per day.{venueQuote.discountPercent ? ` Your ${selectedPackage.name} package takes ${venueQuote.discountPercent}% off venues.` : ` Group discount on venues: Bamboo Core ${VENUE_DISCOUNT_PERCENT.core}%, Bamboo Grand ${VENUE_DISCOUNT_PERCENT.grand}%, Bamboo Flex ${VENUE_DISCOUNT_PERCENT.flex}%.`}
              </p>
              {selectedPackage?.id === 'flex' && (
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', margin: '0 0 10px', color: INK, font: `13px/1.5 ${SANS}` }}>
                  <input type="checkbox" name="wholePropertyRental" checked={form.wholePropertyRental} onChange={changeField} style={{ marginTop: '3px' }} />
                  <span>Rent the whole property · ₱{WHOLE_PROPERTY_PRICE.toLocaleString()} <span style={{ display: 'block', color: '#626355', font: `12px/1.5 ${SANS}` }}>Bamboo Flex only. Every venue and amenity is included; rooms are paid separately.</span></span>
                </label>
              )}
              {!wholeProperty && VENUES.map(venue => {
                const checked = form.venueIds.includes(venue.id);
                const hallRate = venue.id === FUNCTION_HALL_ID ? getFunctionHallRate(totalGuests) : null;
                const price = hallRate ? hallRate.price : venue.price;
                return (
                  <div key={venue.id} style={{ margin: '0 0 8px' }}>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', color: INK, font: `13px/1.5 ${SANS}`, cursor: 'pointer' }}>
                      <input type="checkbox" checked={checked} style={{ marginTop: '3px' }}
                        onChange={event => setForm(previous => ({
                          ...previous,
                          venueIds: event.target.checked ? [...previous.venueIds, venue.id] : previous.venueIds.filter(id => id !== venue.id),
                        }))} />
                      <span>{venue.name} · ₱{price.toLocaleString()}
                        <span style={{ display: 'block', color: '#626355', font: `12px/1.5 ${SANS}` }}>
                          {hallRate
                            ? `For up to ${hallRate.maxGuests} guests, ${FUNCTION_HALL_BASE_HOURS} hours with all basic equipment. Extra hours ₱${hallRate.extraHour.toLocaleString()} each.${totalGuests > FUNCTION_HALL_CAPACITY ? ` The hall holds up to ${FUNCTION_HALL_CAPACITY} guests.` : ''}`
                            : venue.summary}
                        </span>
                      </span>
                    </label>
                    {hallRate && checked && (
                      <label style={{ ...labelStyle, margin: '8px 0 0 26px', maxWidth: '220px' }}>Hours in the hall
                        <select value={form.hallHours} onChange={event => setForm(previous => ({ ...previous, hallHours: Number(event.target.value) }))} style={inputStyle}>
                          {Array.from({ length: FUNCTION_HALL_MAX_HOURS - FUNCTION_HALL_BASE_HOURS + 1 }, (_, index) => FUNCTION_HALL_BASE_HOURS + index).map(hours => (
                            <option key={hours} value={hours}>{hours} hours{hours > FUNCTION_HALL_BASE_HOURS ? ` (+₱${((hours - FUNCTION_HALL_BASE_HOURS) * hallRate.extraHour).toLocaleString()})` : ' (included)'}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                );
              })}
              {venueQuote.items.length > 0 && (
                <p style={{ margin: '10px 0 0', color: FOREST, font: `600 13px/1.6 ${SANS}` }}>Venues: ₱{venueQuote.total.toLocaleString()}{venueQuote.discountPercent ? ` after the ${venueQuote.discountPercent}% group discount` : ''}</p>
              )}
            </fieldset>
            <label style={{ display: 'flex', gap: '9px', alignItems: 'flex-start', margin: '0 0 14px', color: INK, font: `13px/1.5 ${SANS}`, cursor: 'pointer' }}>
              <input type="checkbox" checked={stepFree} onChange={event => setStepFree(event.target.checked)} style={{ marginTop: '3px' }} />
              <span>A senior citizen or guest with limited mobility is in our group <span style={{ color: '#6b6a5c' }}>(hide rooms with stairs{stairRoomsHidden ? `: ${stairRoomsHidden} hidden` : ''})</span></span>
            </label>
            {freeRoomIds === null ? (
              <p role="status" style={{ margin: 0, color: '#626355', font: `13px/1.6 ${SANS}` }}>Checking free rooms…</p>
            ) : freeRooms.length === 0 ? (
              <p style={{ margin: 0, color: '#626355', font: `13px/1.6 ${SANS}` }}>No matching rooms are free on these dates. You can still book the package; the resort will contact you about rooms.</p>
            ) : (
              <>
                {suggestedRoomSets.length > 0 && (
                  <div style={{ marginBottom: '20px' }}>
                    <h3 style={{ margin: '0 0 4px', color: FOREST_DEEP, font: `500 20px ${SERIF}` }}>Suggested room combinations</h3>
                    <p style={{ margin: '0 0 12px', color: '#626355', font: `12px/1.6 ${SANS}` }}>
                      These available combinations have enough room capacity for all {totalGuests} guests. Choose one, or build your own below.
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '10px' }}>
                      {suggestedRoomSets.map((suggestion, index) => {
                        const selected = suggestion.rooms.map(room => room.id);
                        // Press again to undo: the same rooms (in any order) means it is picked.
                        const isPicked = selected.length === roomIds.length && selected.every(id => roomIds.includes(id));
                        return (
                          <button key={selected.join('|')} type="button" aria-pressed={isPicked}
                            aria-label={`${isPicked ? 'Remove' : 'Select'} suggested room combination ${index + 1}`}
                            onClick={() => setRoomIds(isPicked ? [] : selected)}
                            style={{ display: 'grid', gap: '7px', textAlign: 'left', border: `${isPicked ? 2 : 1}px solid ${isPicked ? FOREST_DEEP : LINE}`, background: isPicked ? CREAM : '#f6f8f1', padding: isPicked ? '13px' : '14px', color: INK, cursor: 'pointer', fontFamily: SANS }}>
                            <strong style={{ color: FOREST_DEEP, fontSize: '13px' }}>Suggestion {index + 1} · {selected.length} room{selected.length === 1 ? '' : 's'}</strong>
                            <span style={{ fontSize: '12px', lineHeight: 1.5 }}>{suggestion.rooms.map(room => room.title || `Room ${room.roomNumber || room.id}`).join(' + ')}</span>
                            <span style={{ color: '#626355', fontSize: '11px' }}>Fits {totalGuests} guests · capacity for {suggestion.capacity}</span>
                            <span style={{ color: FOREST, fontSize: '11px', fontWeight: 700 }}>{isPicked ? '✓ Selected · press again to remove' : 'Select this combination'}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {!suggestedRoomSets.length && (
                  <p role="status" style={{ margin: '0 0 14px', color: '#8a4b08', font: `12px/1.6 ${SANS}` }}>
                    The available rooms do not currently have enough combined capacity for all {totalGuests} guests. You can continue without selecting rooms so the resort can help arrange accommodation.
                  </p>
                )}
                <h3 style={{ margin: '0 0 10px', color: FOREST_DEEP, font: `500 20px ${SERIF}` }}>All available rooms</h3>
                <p style={{ margin: '0 0 12px', color: '#626355', font: `12px/1.6 ${SANS}` }}>
                  Every room you select is billed separately at its published rate. The selected rooms must have enough combined capacity for your group.
                </p>
                <label style={{ display: 'grid', gap: '6px', maxWidth: '420px', marginBottom: '12px', color: FOREST, font: `600 10px ${SANS}`, letterSpacing: '.08em', textTransform: 'uppercase' }}>
                  Filter available rooms
                  <input type="search" value={roomFilter} onChange={event => { setRoomFilter(event.target.value); setShowAllRooms(false); }}
                    placeholder="Search by room name, type, or number" aria-label="Filter available rooms by name, type, or number"
                    style={inputStyle} />
                </label>
                {matchingFreeRooms.length === 0 ? (
                  <p role="status" style={{ margin: '0 0 12px', color: '#626355', font: `12px/1.6 ${SANS}` }}>No available rooms match that filter. Try another name or type.</p>
                ) : (
                <>
                <p role="status" style={{ margin: '0 0 12px', color: '#626355', font: `12px/1.6 ${SANS}` }}>
                  Showing {visibleFreeRooms.length} of {matchingFreeRooms.length} available room{matchingFreeRooms.length === 1 ? '' : 's'}.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
                {visibleFreeRooms.map(room => {
                  const on = roomIds.includes(room.id);
                  const roomRate = getRoomDisplayRates(room)[roomRateKind];
                  const photo = room.gallery[(photoIndex[room.id] || 0) % room.gallery.length] || room.cover;
                  const arrow = side => ({ position: 'absolute', top: '50%', [side]: 6, transform: 'translateY(-50%)', width: 28, height: 28, borderRadius: '50%', border: 0, background: 'rgba(255,255,255,.9)', color: FOREST_DEEP, cursor: 'pointer' });
                  return (
                    <article key={room.id} style={{ border: `2px solid ${on ? FOREST : LINE}`, background: on ? CREAM : '#fff', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                      <div style={{ position: 'relative', height: 140, background: '#000' }}>
                        <button type="button" onClick={() => setInfoRoomId(current => (current === room.id ? '' : room.id))} aria-expanded={infoRoomId === room.id}
                          aria-label={`${infoRoomId === room.id ? 'Hide' : 'Show'} ${room.title} details`}
                          style={{ display: 'block', width: '100%', height: '100%', padding: 0, border: 0, background: 'none', cursor: 'pointer' }}>
                          <img src={photo} alt={`${room.title}, view ${(photoIndex[room.id] || 0) + 1}`} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                        </button>
                        {infoRoomId === room.id && (
                          <button type="button" onClick={() => setInfoRoomId('')} aria-label={`Hide ${room.title} details`}
                            style={{ position: 'absolute', inset: 0, overflowY: 'auto', textAlign: 'left', border: 0, cursor: 'pointer', background: 'rgba(23,28,18,.88)', color: '#fff', padding: '12px 14px', font: `300 12px/1.6 'Jost', ${SANS}` }}>
                            <span style={{ display: 'block', font: `400 11px 'Jost', ${SANS}`, letterSpacing: '.14em', textTransform: 'uppercase', marginBottom: 6 }}>{room.title} · tap to close</span>
                            {room.description || 'Details for this room are confirmed by the resort.'}
                          </button>
                        )}
                        {room.gallery.length > 1 && (
                          <>
                            <button type="button" aria-label={`Previous photo of ${room.title}`} onClick={() => movePhoto(room, -1)} style={arrow('left')}>‹</button>
                            <button type="button" aria-label={`Next photo of ${room.title}`} onClick={() => movePhoto(room, 1)} style={arrow('right')}>›</button>
                          </>
                        )}
                      </div>
                      <div style={{ padding: '12px', display: 'grid', gap: '4px', flex: 1, font: `12px/1.5 ${SANS}`, color: '#626355' }}>
                        <strong style={{ font: `500 18px ${SERIF}`, color: INK }}>{room.title}</strong>
                        <span>{room.groupTitle} · up to {getRoomMaximumGuests(room) || '?'} guests</span>
                        <span>{roomRate > 0
                          ? `₱${roomRate.toLocaleString()} / ${form.bookingType === 'daytour' ? 'day' : 'night'}`
                          : 'Room rate confirmed by the resort'}</span>
                        {room.location && <span>{room.location}</span>}
                        <button type="button" aria-pressed={on} onClick={() => toggleRoom(room.id)}
                          style={{ marginTop: '8px', border: `1px solid ${FOREST}`, background: on ? FOREST : '#fff', color: on ? '#fff' : FOREST, padding: '9px', font: `600 12px ${SANS}`, cursor: 'pointer' }}>
                          {on ? '✓ Selected · charged separately' : 'Select room'}
                        </button>
                      </div>
                    </article>
                  );
                })}
                </div>
                {matchingFreeRooms.length > 5 && (
                  <button type="button" onClick={() => setShowAllRooms(current => !current)}
                    style={{ marginTop: '12px', border: `1px solid ${FOREST}`, background: '#fff', color: FOREST, padding: '10px 14px', font: `600 12px ${SANS}`, cursor: 'pointer' }}>
                    {showAllRooms ? 'Show only the first 5 rooms' : `Show all ${matchingFreeRooms.length} matching rooms`}
                  </button>
                )}
                </>
                )}
              </>
            )}
            {roomIds.length > 0 && (() => {
              const guestsNeeded = totalGuests || 0;
              const covered = Math.min(selectedRoomCapacity, guestsNeeded);
              const share = guestsNeeded ? Math.round((covered / guestsNeeded) * 100) : 100;
              const enough = !guestsNeeded || selectedRoomCapacity >= guestsNeeded;
              return (
                <div role="status" aria-live="polite" className="lk-room-tray">
                  <div className="lk-room-tray__head">
                    <div>
                      <span className="lk-room-tray__kicker">Your rooms</span>
                      <strong className="lk-room-tray__count">{roomIds.length} <span>room{roomIds.length === 1 ? '' : 's'} picked</span></strong>
                    </div>
                    <div className="lk-room-tray__total">
                      {roomChargeEstimate === null
                        ? <span>Rate confirmed by the resort</span>
                        : <><span>Rooms, about</span><strong>₱{roomChargeEstimate.toLocaleString()}</strong><span>{form.bookingType === 'daytour' ? 'for the day' : `${nights} night${nights === 1 ? '' : 's'}`}</span></>}
                    </div>
                  </div>
                  <ul className="lk-room-tray__chips">
                    {pickedRooms.map(room => (
                      <li key={room.id}>
                        {(room.cover || room.gallery?.[0]) && <img src={room.cover || room.gallery[0]} alt="" />}
                        <span>{room.title || `Room ${room.roomNumber || room.id}`}<em>sleeps {getRoomMaximumGuests(room) || '?'}</em></span>
                        <button type="button" onClick={() => toggleRoom(room.id)} aria-label={`Remove ${room.title || `Room ${room.roomNumber || room.id}`}`}>×</button>
                      </li>
                    ))}
                  </ul>
                  <div className="lk-room-tray__meter" aria-label={`Beds for ${covered} of ${guestsNeeded} guests`}>
                    <div className="lk-room-tray__bar"><span style={{ width: `${share}%`, background: enough ? FOREST : BRASS }} /></div>
                    <span className="lk-room-tray__meter-text">
                      {enough
                        ? `Sleeps all ${guestsNeeded} guests${selectedRoomCapacity > guestsNeeded ? ` (room for ${selectedRoomCapacity})` : ''}`
                        : `Sleeps ${selectedRoomCapacity} of ${guestsNeeded} guests: add ${guestsNeeded - selectedRoomCapacity} more bed${guestsNeeded - selectedRoomCapacity === 1 ? '' : 's'}, or clear to book without rooms`}
                    </span>
                  </div>
                  <div className="lk-room-tray__actions">
                    <button type="button" className="lk-room-tray__clear" onClick={() => setRoomIds([])}>Clear all</button>
                    <button type="button" className="lk-room-tray__next" onClick={nextGroupStep} disabled={!enough}>
                      Next: review &amp; pay →
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>
          )}

          {groupStep === 3 && (
          <section style={{ background: '#fff', border: `1px solid ${LINE}`, padding: '24px', minWidth: 0 }}>
            <h2 style={{ color: FOREST_DEEP, font: `500 28px ${SERIF}`, margin: '0 0 14px' }}>Review your booking</h2>
            <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', margin: 0, font: `13px/1.5 ${SANS}`, color: INK }}>
              {[
                ['Group', form.companyName.trim() || `${form.lastName.trim()} family`],
                ['Guests', totalGuests],
                ['Contact', guestName],
                ['Preferred contact', form.preferredContactMethod === 'Email' ? form.email.trim() : form.preferredContactMethod === 'Phone' ? form.phone.trim() : form.contactLink.trim()],
                ['Stay type', stayTypeLabel],
                ['Schedule', `${scheduleLabel}${customSchedule && roomExtensionHours > 0 ? ` · ${formatHours(roomExtensionHours)} extra hours` : ''}`],
                [form.bookingType === 'daytour' ? 'Event date' : 'Stay', form.bookingType === 'daytour' ? formatLongDate(form.checkIn) : `${formatLongDate(form.checkIn)} to ${formatLongDate(form.checkOut)}`],
                ...(form.preferredCheckInTime ? [[form.bookingType === 'daytour' ? 'Preferred arrival time' : 'Preferred check-in time', formatPreferredTime(form.preferredCheckInTime)]] : []),
                ...(form.preferredCheckOutTime ? [[form.bookingType === 'daytour' ? 'Preferred departure time' : 'Preferred check-out time', formatPreferredTime(form.preferredCheckOutTime)]] : []),
                ['Rooms', pickedRooms.length
                  ? pickedRooms.map(room => room.title || `Room ${room.roomNumber || room.id}`).join(', ')
                  : 'No rooms selected; assignment is optional'],
                ...(groupEntrance.amount > 0 ? [['Entrance', `₱${groupEntrance.amount.toLocaleString()} (${groupEntrance.guests} guest${groupEntrance.guests === 1 ? '' : 's'} without a room × ₱${groupEntrance.rate.toLocaleString()})`]] : []),
                ['Base room total', pickedRooms.length
                  ? roomChargeEstimate === null ? 'Rate confirmed by the resort' : `About ₱${roomChargeEstimate.toLocaleString()}`
                  : '₱0 (no rooms selected)'],
                ...(venueQuote.items.length ? [['Venues', venueQuote.items.map(item => `${item.label}: ₱${item.amount.toLocaleString()}`).join('; ')]] : []),
              ].map(([term, value]) => <div key={term} style={{ minWidth: 0 }}><dt style={{ color: '#6b6a5c', fontSize: '11px' }}>{term}</dt><dd style={{ margin: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</dd></div>)}
            </dl>
          </section>
          )}

          {errorMessage && <div role="alert" style={{ background: '#fff1f0', border: '1px solid #efc2bf', color: '#9b2c24', padding: '14px', font: `12px/1.6 ${SANS}` }}>{errorMessage}</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
            {groupStep > 0 ? <button type="button" onClick={() => goToGroupStep(groupStep - 1)} style={{ border: `1px solid ${LINE}`, background: '#fff', color: FOREST, padding: '15px 20px', cursor: 'pointer', font: `600 12px ${SANS}` }}>← BACK</button> : <span />}
            {groupStep < GROUP_STEPS.length - 1
              ? <button type="button" onClick={nextGroupStep} style={{ flex: '1 1 220px', border: 0, background: FOREST, color: '#fff', padding: '16px 20px', cursor: 'pointer', font: `600 12px ${SANS}`, letterSpacing: '.06em' }}>NEXT: {GROUP_STEPS[groupStep + 1].toUpperCase()} →</button>
              : (
          <button type="submit" disabled={submitting || availabilityLoading || !available || !selectedPackage} style={{ border: 0, background: FOREST, color: '#fff', padding: '16px 20px', cursor: submitting || !available ? 'not-allowed' : 'pointer', opacity: submitting || !available ? .65 : 1, font: `600 12px ${SANS}`, letterSpacing: '.06em' }}>
            {isGovernment ? (submitting ? 'SENDING REQUEST…' : 'SEND BOOKING REQUEST · NO PAYMENT NOW') : submitting ? 'STARTING SECURE CHECKOUT…' : savedReservationId ? `RETRY ${RESERVATION_DEPOSIT_PERCENTAGE}% DEPOSIT PAYMENT` : `CONTINUE · PAY ${RESERVATION_DEPOSIT_PERCENTAGE}% DEPOSIT${selectedPackage ? ` (₱${depositAmount.toLocaleString()})` : ''}`}
          </button>
              )}
          </div>
        </form>
        )}

        <aside className="corporate-booking-summary" style={{ position: 'sticky', top: '105px', background: FOREST_DEEP, color: '#fff', padding: '25px' }}>
          <div style={{ color: '#e4d4a7', font: `600 10px ${SANS}`, letterSpacing: '.14em', textTransform: 'uppercase' }}>Your package</div>
          {selectedPackage ? (
            <>
              <h2 style={{ font: `500 30px ${SERIF}`, margin: '12px 0 5px' }}>{selectedPackage.name}</h2>
              <div style={{ color: 'rgba(255,255,255,.7)', font: `12px ${SANS}` }}>{totalGuests} guests · ₱{selectedPackage.bundleFee.toLocaleString()} flat group bundle</div>
              {form.checkIn && (form.bookingType === 'daytour' || form.checkOut) && (
                <div style={{ marginTop: '12px', background: 'rgba(255,255,255,.1)', padding: '10px 12px', font: `600 13px/1.5 ${SANS}` }}>
                  {describeBooking({ type: 'corporate', packageName: selectedPackage.name, totalGuests, bookingType: form.bookingType, tourPeriod: form.tourPeriod, checkIn: form.checkIn, checkOut: form.bookingType === 'daytour' ? form.checkIn : form.checkOut })}
                </div>
              )}
              {form.checkIn && (isTour || form.checkOut) && (
                <div style={{ marginTop: '10px', color: 'rgba(255,255,255,.82)', font: `12px/1.6 ${SANS}` }}>
                  <strong>Schedule:</strong> {scheduleLabel}
                  {scheduleDurationHours !== null && ` · ${formatHours(scheduleDurationHours)} hours`}
                  {customSchedule && roomExtensionHours > 0 && ` · ${formatHours(roomExtensionHours)} extra hours`}
                </div>
              )}
              <div style={{ borderTop: '1px solid rgba(255,255,255,.2)', margin: '22px 0 10px', paddingTop: '16px', display: 'grid', gap: '6px', font: `12px ${SANS}`, color: 'rgba(255,255,255,.78)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}><span>Flat one-time bundle fee for the group</span><span>₱{selectedPackage.bundleFee.toLocaleString()}</span></div>
              </div>
              {venueQuote.items.map(item => (
                <div key={item.venueId} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', margin: '-4px 0 8px', font: `12px ${SANS}`, color: 'rgba(255,255,255,.78)' }}>
                  <span>{item.label}</span><span>₱{item.amount.toLocaleString()}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '14px', font: `600 15px ${SANS}` }}><span>{venueQuote.items.length ? 'Package + venues' : 'Group package total'}</span><span>₱{groupPackageTotal.toLocaleString()}</span></div>
              {groupEntrance.amount > 0 && (
                <div style={{ display: 'grid', gap: '4px', marginBottom: '14px', font: `12px ${SANS}`, color: 'rgba(255,255,255,.78)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                    <span>Entrance · {groupEntrance.guests} guest{groupEntrance.guests === 1 ? '' : 's'} without a room × ₱{groupEntrance.rate.toLocaleString()}</span>
                    <span>₱{groupEntrance.amount.toLocaleString()}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', color: '#fff', font: `600 13px ${SANS}` }}>
                    <span>Package + entrance</span><span>₱{(groupPackageTotal + groupEntrance.amount).toLocaleString()}</span>
                  </div>
                  <p style={{ margin: 0, color: '#e4d4a7', font: `11px/1.5 ${SANS}` }}>Rooms include the entrance for the guests they sleep. The entrance is added to your balance and paid before check-in.</p>
                </div>
              )}
              {form.bookingType === 'overnight' && (
                <div style={{ display: 'grid', gap: '8px', marginBottom: '12px', font: `12px ${SANS}`, color: 'rgba(255,255,255,.78)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                    <span>Base room total (estimate)</span>
                    <span>{roomChargeEstimate === null ? 'Rate confirmed by resort' : `₱${roomChargeEstimate.toLocaleString()}`}</span>
                  </div>
                  {customSchedule && <p style={{ margin: 0, color: '#e4d4a7', font: `11px/1.5 ${SANS}` }}>Custom check-in/check-out is subject to resort availability confirmation.</p>}
                </div>
              )}
              {pickedRooms.length > 0 ? (
                <>
                  {isTour && <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', marginBottom: '8px', font: `12px ${SANS}`, color: 'rgba(255,255,255,.78)' }}>
                    <span>Selected room charges (estimate)</span>
                    <span>{roomChargeEstimate === null ? 'Rate confirmed by resort' : `₱${roomChargeEstimate.toLocaleString()}`}</span>
                  </div>}
                  {roomTotalEstimate !== null && <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px', font: `600 13px ${SANS}` }}>
                    <span>Package + room estimate</span><span>₱{(groupPackageTotal + roomTotalEstimate + groupEntrance.amount).toLocaleString()}</span>
                  </div>}
                  <p style={{ margin: '-4px 0 14px', color: '#e4d4a7', font: `11px/1.5 ${SANS}` }}>
                    Room charges are added separately to your booking balance. The {RESERVATION_DEPOSIT_PERCENTAGE}% deposit is calculated on the group package{venueQuote.items.length ? ' and venues' : ''} only; the resort confirms any date-based room adjustments. Meals ordered at the resort are added to your balance.
                  </p>
                </>
              ) : (
                <p style={{ margin: '-6px 0 14px', color: '#e4d4a7', font: `11px/1.5 ${SANS}` }}>
                  No rooms selected, so room charges and room extension are ₱0. {customSchedule && 'The custom schedule is subject to resort availability confirmation. '}Meals ordered at the resort are added to your balance.
                </p>
              )}
              {isGovernment ? (
                <div style={{ display: 'grid', gap: '8px', color: 'rgba(255,255,255,.82)', font: `12px/1.6 ${SANS}` }}>
                  <div style={{ color: '#e4d4a7', fontWeight: 600 }}>{PAY_LATER_LABEL}: no payment now</div>
                  {fit && <div style={{ color: fit.fits ? '#c8e6a0' : '#fcd9a8' }}>{fit.message}</div>}
                  <div>We email a quotation. Your agency issues the PO, your group enjoys the stay, and the agency pays within {DEFAULT_PAYMENT_TERMS_DAYS} days after check-out against our Statement of Account.</div>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#e4d4a7', font: `600 14px ${SANS}` }}><span>{RESERVATION_DEPOSIT_PERCENTAGE}% deposit</span><span>₱{depositAmount.toLocaleString()}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', color: 'rgba(255,255,255,.7)', font: `12px ${SANS}` }}><span>Package balance after deposit (room charges added separately)</span><span>₱{(groupPackageTotal - depositAmount).toLocaleString()}</span></div>
                </>
              )}
            </>
          ) : <p style={{ color: 'rgba(255,255,255,.78)', font: `13px/1.6 ${SANS}` }}>Corporate packages are available for groups of 15 guests or more.</p>}
          <p style={{ borderTop: '1px solid rgba(255,255,255,.2)', paddingTop: '16px', margin: '20px 0 0', color: 'rgba(255,255,255,.7)', font: `11px/1.7 ${SANS}` }}>Your request is subject to resort confirmation. Optional rooms and venues are checked for availability when you book.</p>
          {packageFeatures.length > 0 && <div aria-label="Included package benefits" style={{ marginTop: '18px', display: 'grid', gap: '7px', color: '#f1ead9', font: `11px/1.5 ${SANS}` }}>{packageFeatures.slice(0, 4).map(feature => <span key={feature.id}>✓ {feature.label}</span>)}</div>}
        </aside>
      </div>
    </main>
  );
}

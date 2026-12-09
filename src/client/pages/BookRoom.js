import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { db } from '../../firebase/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { createPayMongoCheckout } from '../../lib/paymongo';
import { getOnlinePaymentAmount, RESERVATION_DEPOSIT_PERCENTAGE } from '../../lib/paymentPolicy';
import {
  calculateBookingPrice,
  MAX_DAY_VISITORS,
  LATE_ARRIVAL_SURCHARGE_RATE,
  getSwimmingRate,
  COTTAGE_OPTIONS,
  cottageName,
  DAYTOUR_TIME_SLOT,
  NIGHTTOUR_TIME_SLOT,
  OVERNIGHT_TIME_SLOTS,
  ONLINE_OVERNIGHT_TIME_SLOTS,
  getGuestCountViolation,
  getRoomCapacityPolicy,
  getStayDurationError,
  getStayUnits,
  getCottageFee,
  getCottageLabel,
  getOvernightCutoffError,
  isCheckInPassed,
  getTourCutoffError,
  isSingleDayStay,
  describeRoomCapacity,
} from '../../lib/bookingPricing';
import { IMAGE_WIDTHS, optimizeImage } from '../../lib/imageUrl';
import { EXTRA_GUEST_MEAL_RATE, EXTRA_PERSON_NOTE, ROOM_RATE_INCLUDES } from '../../lib/bookingPricing';
import { phoneTypingError } from '../../lib/liveFieldErrors';
import { FACEBOOK_CONTACT_METHOD, PREFERRED_CONTACT_METHODS, getContactFieldErrors, getContactLinkError, isPreferredContactMethod } from '../../lib/preferredContactMethods';
import { FALLBACK_ROOM_IMAGES, resolveRoomImage } from '../components/clientTheme';
import OccupancyBadge from '../components/OccupancyBadge';
import BookingSteps from '../components/BookingSteps';
import { Pagination, usePagination } from '../../components/ui/pagination';
import { useResortAvailability } from '../components/ResortAvailabilityContext';
import { closedPeriodMessage, findClosedPeriod } from '../../lib/closedDates';
import { splitGuestsAcrossRooms } from '../../lib/groupBooking';
import { NAME_ALLOWED_CHARACTERS, NAME_PATTERN, joinGuestName, splitGuestName } from '../../lib/nameValidation';
import { appAlert, appConfirm } from '../../components/ui/app-dialog';
import { decorateRoom } from '../lib/roomCatalog';
import { useSeasonPeriods } from '../../lib/useSeasonPeriods';
import { useCottageCatalog } from '../../lib/useCottageCatalog';
import { normalizeSeniorPwdDeclared } from '../../lib/seniorPwdGuests';
import { loadPublicRooms } from '../lib/publicRooms';
import DiscountIdForm, { idEntryError } from '../components/DiscountIdForm';
import { discountKindsFor } from '../../lib/discountReview';
import { roomHasStairs } from '../../lib/roomAccess';
import RequiredMark from '../components/RequiredMark';
import { DateField } from '../../components/ui/date-field';
import { REFERRAL_SOURCES } from '../../lib/referralSources';

const ACCENT = '#4a7c59';
const DARK = '#1a3a1a';
const LIGHT = '#f0f7f0';
const RECEIPT_NOTICE = 'Your official booking receipt and confirmation details will be sent to the email address provided.';
const GUEST_PROFILE_KEY = 'guest_profile';
const BOOKING_HISTORY_KEY = 'booking_history';
const ROOM_COMFORT_DETAILS = {
  couple: { layout: 'Private couple room', comfort: 'Cozy stay for a couple with one child.' },
  familyroom: { layout: 'Family room layout', comfort: 'Practical shared space for families.' },
  juniorsuite: { layout: 'Separate living area', comfort: 'Premium furnishings and a more spacious suite layout.' },
  familysuite: { layout: 'Living room and kitchenette', comfort: 'Extra room and suite comforts for families.' },
  presidential: { layout: 'Private living room and full kitchen', comfort: 'Premium large-group suite with multiple bedrooms.' },
  mainvilla: { layout: 'Multiple bedrooms, full kitchen, and event space', comfort: 'The resort’s largest private accommodation for groups.' },
};

const formatDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const addMonths = (date, months) => {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1);
  result.setDate(Math.min(date.getDate(), new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()));
  return result;
};

function readLocalValue(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    console.error(`Unable to read ${key} from local storage:`, error);
    return fallback;
  }
}

function writeLocalValue(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Unable to save ${key} to local storage:`, error);
    return false;
  }
}

function getRoomComparisonDetails(room) {
  const text = [room?.type, room?.name, room?.roomNumber, room?.description].join(' ').toLowerCase().replace(/[^a-z0-9]/g, '');
  const detail = text.includes('mainvilla')
    ? ROOM_COMFORT_DETAILS.mainvilla
    : text.includes('presidential') || text.includes('paraiso') || text.includes('halimuyak')
      ? ROOM_COMFORT_DETAILS.presidential
      : text.includes('familysuite')
        ? ROOM_COMFORT_DETAILS.familysuite
        : text.includes('juniorsuite') || text.includes('hiwaga')
          ? ROOM_COMFORT_DETAILS.juniorsuite
          : text.includes('familyroom')
            ? ROOM_COMFORT_DETAILS.familyroom
            : ROOM_COMFORT_DETAILS.couple;
  const amenities = typeof room?.amenities === 'string'
    ? room.amenities.split(',').map(item => item.trim()).filter(Boolean)
    : [];
  return { ...detail, amenities: amenities.length ? amenities : ['Air conditioning', 'Wi-Fi', 'Hot shower'] };
}

// Small inline icons (no emojis) -----------------------------------------

function IconBed({ size = 48, color = 'rgba(255,255,255,0.85)' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M2 18v-6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 18v2M22 18v2" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M4 10V7a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v3" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="7" cy="8" r="1.2" stroke={color} strokeWidth="1.4" />
    </svg>
  );
}

function IconWarning({ size = 40, color = '#9ca3af' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="12" cy="12" r="9" stroke={color} strokeWidth="1.6" />
      <path d="M12 8v5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="16" r="0.9" fill={color} />
    </svg>
  );
}

function IconCheck({ size = 32, color = DARK }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M5 13l4 4L19 7" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconLock({ size = 12, color = '#9ca3af' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ verticalAlign: 'middle', marginRight: '4px' }}>
      <rect x="5" y="11" width="14" height="9" rx="2" stroke={color} strokeWidth="1.8" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function IconCard({ size = 16, color = '#111' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ marginRight: '6px', verticalAlign: 'middle' }}>
      <rect x="2" y="5" width="20" height="14" rx="2" stroke={color} strokeWidth="1.6" />
      <path d="M2 10h20" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

const WALLETS = [
  { id: 'gcash', label: 'GCash' },
  { id: 'maya', label: 'Maya' },
  { id: 'grabpay', label: 'GrabPay' },
];

// --------------------------------------------------------------------------

export default function BookRoom() {
  const navigate = useNavigate();
  const location = useLocation();
  const { available: resortAvailable, reason: unavailableReason, closedDates, error: availabilityError, loading: availabilityLoading } = useResortAvailability();
  const today = formatDate(new Date());
  const maximumBookingDate = formatDate(addMonths(new Date(), 2));
  const isBookingsRoute = window.location.pathname === '/my-bookings';
  const roomId = isBookingsRoute ? null : window.location.pathname.split('/').pop();
  const params = new URLSearchParams(window.location.search);
  const [room, setRoom] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [bookingRef, setBookingRef] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [roomLoadError, setRoomLoadError] = useState('');

  // Preview-only state — used when /api/create-checkout-session can't be
  // reached (e.g. running `npm start` locally instead of `vercel dev`).
  // Nothing entered here is ever sent anywhere; it exists purely so the
  // payment step can be reviewed visually during development.
  const [previewMode, setPreviewMode] = useState(false);
  const [previewMethod, setPreviewMethod] = useState('gcash'); // 'gcash' | 'maya' | 'grabpay' | 'card'
  const [previewReservationRef, setPreviewReservationRef] = useState('');
  const [termsRead, setTermsRead] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  // The form is split into steps so it isn't all on one screen:
  // 0 Stay details, 1 Your details, 2 Review & pay.
  // 0: your details (stay extras + who is booking), 1: review & pay.
  const [formStep, setFormStep] = useState(0);
  // Stay type and guest counts were chosen on the first step; they show as
  // a summary here, with a Change link that opens them again.
  const [editStay, setEditStay] = useState(false);
  useCottageCatalog(); // the admin's current cottage list
  // Saving the guest's details on this device is opt-in (off unless they
  // already chose to save them before). See the Privacy Policy.
  const [rememberDetails, setRememberDetails] = useState(() => Boolean(readLocalValue(GUEST_PROFILE_KEY, null)));
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoFeedback, setPromoFeedback] = useState(null);
  const [promoChecking, setPromoChecking] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [activeTab, setActiveTab] = useState(isBookingsRoute ? 'history' : 'book');
  const [savedProfile, setSavedProfile] = useState(null);
  const [bookingHistory, setBookingHistory] = useState([]);
  const [lookupReference, setLookupReference] = useState('');
  const [lookupContact, setLookupContact] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupResult, setLookupResult] = useState(null);

  const [form, setForm] = useState(() => ({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    address: '',
    preferredContactMethod: '',
    contactLink: '', // Facebook profile link when Facebook Messenger is chosen
    checkIn: params.get('checkIn') || '',
    checkOut: params.get('checkOut') || '',
    adults: 1,
    children: 0,
    stepFree: false,
    // Same-day dates can only be booked as a day tour.
    bookingType: params.get('checkIn') && params.get('checkIn') === params.get('checkOut') ? 'daytour' : 'overnight',
    tourPeriod: 'day',
    overnightTimeSlot: 'morning',
    cottageId: '',
    // Guests joining an overnight stay for a day/night tour only.
    hasDayVisitors: false,
    dayVisitorAdults: 1,
    dayVisitorChildren: 0,
    dayVisitorPeriod: 'day',
    notes: '',
    referralSource: '',
    paymentMethod: 'online',
    website: '', // honeypot — real guests leave this blank; see hidden field below
    ...(location.state?.bookingForm || {}),
  }));
  const guestName = joinGuestName(form.firstName, form.lastName);
  const singleDay = isSingleDayStay(form.checkIn, form.checkOut);
  const datesValid = Boolean(form.checkIn && form.checkOut
    && form.checkIn >= today && form.checkOut >= form.checkIn
    && form.checkIn <= maximumBookingDate && form.checkOut <= maximumBookingDate
    && !getStayDurationError(form.checkIn, form.checkOut, { allowSingleDay: true }));
  // A single-day booking counts as one billable day.
  const nights = useMemo(() => getStayUnits(form.checkIn, form.checkOut), [form.checkIn, form.checkOut]);
  // Same-day tours can't be booked after their check-in time (checked in Philippine time).
  const dayTourClosed = Boolean(getTourCutoffError(form.checkIn, 'day'));
  const nightTourClosed = Boolean(getTourCutoffError(form.checkIn, 'night'));
  const tourCutoffError = form.bookingType === 'daytour'
    ? getTourCutoffError(form.checkIn, form.tourPeriod)
    : getOvernightCutoffError(form.checkIn, form.overnightTimeSlot, new Date(), { online: true });
  const nextOpenOvernightSlot = ONLINE_OVERNIGHT_TIME_SLOTS.find(slot => !isCheckInPassed(form.checkIn, slot));
  const historyPagination = usePagination(bookingHistory, { pageSize: 5 });

  // ── Change dates without leaving this page ──
  // The new dates are checked against this room's availability; if it's free
  // the booking form updates in place (and the address bar follows).
  const [dateEditor, setDateEditor] = useState({ open: false, checkIn: '', checkOut: '', checking: false, error: '' });
  const editorIsTour = form.bookingType === 'daytour';
  const openDateEditor = () => setDateEditor({
    open: true, checkIn: form.checkIn || today, checkOut: form.checkOut || '', checking: false, error: '',
  });
  const applyDates = async () => {
    const checkIn = dateEditor.checkIn;
    const checkOut = editorIsTour ? checkIn : dateEditor.checkOut;
    const fail = error => setDateEditor(current => ({ ...current, checking: false, error }));
    if (!checkIn || !checkOut) return fail(editorIsTour ? 'Choose a date.' : 'Choose both check-in and check-out dates.');
    if (checkIn < today || checkOut > maximumBookingDate) return fail(`Choose dates from today through ${maximumBookingDate}.`);
    const durationError = getStayDurationError(checkIn, checkOut, { allowSingleDay: true });
    if (durationError) return fail(durationError);
    setDateEditor(current => ({ ...current, checking: true, error: '' }));
    try {
      const [response, roomResponse] = await Promise.all([
        fetch(`/api/room-availability?${new URLSearchParams({ startDate: checkIn, endDate: checkOut })}`),
        fetch(`/api/room-availability?${new URLSearchParams({ startDate: checkIn, endDate: checkOut, roomId })}`, { cache: 'no-store' }),
      ]);
      const result = await response.json().catch(() => ({}));
      const roomResult = await roomResponse.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Availability could not be checked.');
      // The resort holds up to 250 guests at a time.
      if (result.resortFull) return fail(result.resortFull.message);
      // The one-room answer is fresh; the list can be a minute old.
      const free = roomResponse.ok && typeof roomResult.available === 'boolean'
        ? roomResult.available
        : (result.availableRoomIds || []).includes(roomId);
      if (!free) {
        return fail(`${room?.roomNumber ? `Room ${room.roomNumber}` : 'This room'} is already booked for those dates. Try other dates.`);
      }
      setForm(previous => ({ ...previous, checkIn, checkOut }));
      navigate(`/book/${roomId}?checkIn=${encodeURIComponent(checkIn)}&checkOut=${encodeURIComponent(checkOut)}`, { replace: true });
      setDateEditor({ open: false, checkIn: '', checkOut: '', checking: false, error: '' });
    } catch (error) {
      fail(error.message || 'Availability could not be checked. Please try again.');
    }
  };
  const renderDateEditor = () => (
    <form onSubmit={event => { event.preventDefault(); applyDates(); }}
      style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', alignItems: 'end', marginTop: '12px', textAlign: 'left' }}>
      <label style={{ display: 'grid', gap: '5px', fontSize: '11px', fontWeight: 600, color: '#355a42' }}>{editorIsTour ? 'Date' : 'Check-in'}
        <DateField required min={today} max={maximumBookingDate} value={dateEditor.checkIn}
          onChange={event => { const value = event.target.value; setDateEditor(current => ({ ...current, checkIn: value, checkOut: current.checkOut && current.checkOut < value ? '' : current.checkOut, error: '' })); }}
          style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '9px', font: 'inherit', background: '#fff' }} />
      </label>
      {!editorIsTour && (
        <label style={{ display: 'grid', gap: '5px', fontSize: '11px', fontWeight: 600, color: '#355a42' }}>Check-out
          <DateField required min={dateEditor.checkIn || today} max={maximumBookingDate} value={dateEditor.checkOut}
            onChange={event => setDateEditor(current => ({ ...current, checkOut: event.target.value, error: '' }))}
            style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '9px', font: 'inherit', background: '#fff' }} />
        </label>
      )}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button type="submit" disabled={dateEditor.checking}
          style={{ flex: 1, border: 0, borderRadius: '8px', padding: '10px 14px', background: DARK, color: '#fff', fontWeight: 700, cursor: dateEditor.checking ? 'wait' : 'pointer', font: 'inherit' }}>
          {dateEditor.checking ? 'Checking…' : 'Update dates'}
        </button>
        {form.checkIn && (
          <button type="button" onClick={() => setDateEditor(current => ({ ...current, open: false, error: '' }))}
            style={{ border: '1px solid #d1d5db', borderRadius: '8px', padding: '10px 12px', background: '#fff', color: '#374151', cursor: 'pointer', font: 'inherit' }}>Cancel</button>
        )}
      </div>
      {dateEditor.error && <div role="alert" style={{ gridColumn: '1 / -1', color: '#b91c1c', fontSize: '12px' }}>{dateEditor.error}</div>}
    </form>
  );
  const stayUnit = form.bookingType === 'daytour' ? 'day' : 'night';
  const dayVisitors = useMemo(() => (form.bookingType === 'overnight' && form.hasDayVisitors
    && Number(form.dayVisitorAdults) + Number(form.dayVisitorChildren) > 0
    ? { adults: Number(form.dayVisitorAdults), children: Number(form.dayVisitorChildren), tourPeriod: form.dayVisitorPeriod }
    : null), [form.bookingType, form.hasDayVisitors, form.dayVisitorAdults, form.dayVisitorChildren, form.dayVisitorPeriod]);
  const visitorRate = getSwimmingRate(form.dayVisitorPeriod);
  const extraGuestRate = form.bookingType === 'overnight' ? 800 : getSwimmingRate(form.tourPeriod).adult;
  const extraGuestRateUnit = form.bookingType === 'overnight' || form.tourPeriod === 'night' ? 'night' : 'day';
  // Arriving after 9:00 PM adds 10% of the room rate.
  const lateArrivalChosen = form.bookingType === 'overnight'
    && Boolean(OVERNIGHT_TIME_SLOTS.find(slot => slot.id === form.overnightTimeSlot)?.lateArrival);
  const isTourBooking = form.bookingType === 'daytour';

  // How many of each cottage are still free for this date and time.
  const [cottageAvailability, setCottageAvailability] = useState(null);
  useEffect(() => {
    if (!form.checkIn) return undefined;
    let active = true;
    const period = form.bookingType === 'daytour' ? form.tourPeriod : 'both';
    fetch(`/api/cottage-availability?date=${encodeURIComponent(form.checkIn)}&tourPeriod=${period}`)
      .then(response => (response.ok ? response.json() : null))
      .then(result => { if (active) setCottageAvailability(result?.availability || null); })
      .catch(() => { if (active) setCottageAvailability(null); });
    return () => { active = false; };
  }, [form.checkIn, form.bookingType, form.tourPeriod]);

  // Switching between an overnight stay and a tour keeps the dates sensible:
  // a day or night tour is one date, an overnight stay needs a later check-out.
  const changeBookingType = choice => {
    setForm(previous => {
      if (choice === 'overnight') {
        let checkOut = previous.checkOut;
        if (previous.checkIn && previous.checkOut <= previous.checkIn) {
          const next = new Date(`${previous.checkIn}T00:00:00`);
          next.setDate(next.getDate() + 1);
          checkOut = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
          if (checkOut > maximumBookingDate) checkOut = previous.checkOut;
        }
        return { ...previous, bookingType: 'overnight', checkOut };
      }
      return { ...previous, bookingType: 'daytour', tourPeriod: choice, checkOut: previous.checkIn || previous.checkOut };
    });
  };
  const seasonPeriods = useSeasonPeriods();
  const [availableRooms, setAvailableRooms] = useState([]);
  // Several rooms (picked on "Choose a room"): the group the guest entered is
  // split across them automatically, cheapest split first.
  const [extraRoomIds] = useState(() => (Array.isArray(location.state?.extraRoomIds) ? location.state.extraRoomIds : []));
  // Day / night tour: the extra guests can add a meal (₱350 each).
  const [extraGuestMeal, setExtraGuestMeal] = useState(false);
  // Senior citizens / PWDs in the group (the discount is applied at the front desk).
  const [seniorPwd, setSeniorPwd] = useState({ senior: '', pwd: '' });
  const [seniorPwdSelected, setSeniorPwdSelected] = useState({ senior: false, pwd: false });
  // Only asked when the guest said on the earlier step that a senior citizen or
  // PWD is in the group; otherwise the section is left off the stay details.
  const [seniorPwdInGroup, setSeniorPwdInGroup] = useState(() => Boolean(location.state?.seniorPwdInGroup ?? location.state?.bookingForm?.stepFree));
  const [seniorPwdTried, setSeniorPwdTried] = useState(false);
  const removeSeniorPwd = () => {
    setSeniorPwdInGroup(false);
    setSeniorPwdSelected({ senior: false, pwd: false });
    setSeniorPwd({ senior: '', pwd: '' });
    setErrorMsg('');
  };
  const seniorPwdGroup = (Number(form.adults) || 0) + (Number(form.children) || 0);
  const seniorPwdCheck = seniorPwdInGroup && !seniorPwdSelected.senior && !seniorPwdSelected.pwd
    ? { error: 'Tick Senior citizens or PWD and enter how many are in your group, or choose “No senior or PWD in our group”.' }
    : seniorPwdSelected.senior && !Number(seniorPwd.senior)
    ? { error: 'Enter the number of senior citizens in your group.' }
    : seniorPwdSelected.pwd && !Number(seniorPwd.pwd)
      ? { error: 'Enter the number of PWDs in your group.' }
      : normalizeSeniorPwdDeclared(seniorPwd, seniorPwdGroup);
  // Seniors or PWDs in the group: recommend rooms without stairs, even if the
  // guest didn't tick "limited mobility" when choosing dates.
  // "Nothing ticked yet" only shows as an error after the guest presses Next.
  const seniorPwdNoneTicked = seniorPwdInGroup && !seniorPwdSelected.senior && !seniorPwdSelected.pwd;
  const seniorPwdShownError = seniorPwdCheck.error && (!seniorPwdNoneTicked || seniorPwdTried) ? seniorPwdCheck.error : '';
  const seniorPwdCount = (Number(seniorPwd.senior) || 0) + (Number(seniorPwd.pwd) || 0);
  const needsStepFree = Boolean(form.stepFree) || seniorPwdCount > 0;
  // Discount requested online: IDs are sent now, payment follows staff approval.
  const availableDiscountKinds = discountKindsFor(seniorPwdCheck.value || {});
  const [selectedDiscountKind, setSelectedDiscountKind] = useState('');
  const effectiveDiscountKind = availableDiscountKinds.includes(selectedDiscountKind)
    ? selectedDiscountKind
    : availableDiscountKinds[0] || '';
  const discountKinds = discountKindsFor(seniorPwdCheck.value || {}, effectiveDiscountKind);
  const canRequestDiscount = availableDiscountKinds.length > 0 && extraRoomIds.length === 0;
  const [wantsDiscountReview, setWantsDiscountReview] = useState(false);
  const discountActive = wantsDiscountReview && canRequestDiscount;
  const [discountEntries, setDiscountEntries] = useState([]);
  const [showDiscountErrors, setShowDiscountErrors] = useState(false);
  const [savedDiscountBooking, setSavedDiscountBooking] = useState(null);
  const [discountSubmitted, setDiscountSubmitted] = useState(false);
  useEffect(() => {
    setDiscountEntries([]);
    setShowDiscountErrors(false);
  }, [effectiveDiscountKind]);
  const discountEntryProblem = discountActive ? discountKinds.map((kind, i) => idEntryError(discountEntries[i], kind, today)).find(Boolean) || '' : '';
  const uploadDiscountIds = async (reservationId, token) => {
    for (let index = 0; index < discountKinds.length; index += 1) {
      const response = await fetch('/api/discount-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upload', reservationId, token, index, entry: discountEntries[index] }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Your ID could not be sent.');
    }
  };
  const mealChosen = form.bookingType === 'daytour' && extraGuestMeal;
  const pricingFor = (target, a, c) => calculateBookingPrice({
    room: target, bookingType: form.bookingType, nights: Math.max(1, nights || 1), adults: a, children: c,
    tourPeriod: form.bookingType === 'daytour' ? form.tourPeriod : 'day', cottageId: '', cottageFee: 0,
    lateArrival: lateArrivalChosen, season: { periods: seasonPeriods, checkIn: form.checkIn, checkOut: form.checkOut },
    extraGuestMeal: mealChosen,
  });
  const priceRoomFor = (target, a, c) => {
    try {
      return pricingFor(target, a, c).subtotalAmount;
    } catch { return null; }
  };
  const extraRoomDocs = extraRoomIds.map(id => availableRooms.find(item => item.id === id)).filter(Boolean);
  const roomsLoaded = extraRoomDocs.length === extraRoomIds.length;
  const roomSplit = room && extraRoomIds.length && roomsLoaded
    ? splitGuestsAcrossRooms([room, ...extraRoomDocs], Number(form.adults), Number(form.children), {
      fits: (target, a, c) => !getGuestCountViolation(target, a, c),
      priceOf: (target, a, c) => priceRoomFor(target, a, c) ?? 1e9,
    })
    : null;
  const splitProblem = extraRoomIds.length && roomsLoaded && room && !roomSplit
    ? `These ${extraRoomIds.length + 1} rooms don't fit ${Number(form.adults) + Number(form.children)} guests. Go back and change the rooms.`
    : '';
  const mainAdults = roomSplit ? roomSplit[0].adults : Number(form.adults);
  const mainChildren = roomSplit ? roomSplit[0].children : Number(form.children);
  const extraRooms = roomSplit
    ? roomSplit.slice(1).map((item, i) => ({ ...item, roomNumber: extraRoomDocs[i].roomNumber, price: priceRoomFor(extraRoomDocs[i], item.adults, item.children) || 0 }))
    : [];
  const pricing = useMemo(() => room && nights > 0
    ? calculateBookingPrice({
      room,
      bookingType: form.bookingType,
      nights,
      adults: mainAdults,
      children: mainChildren,
      tourPeriod: form.tourPeriod,
      cottageId: form.cottageId,
      cottageFee: getCottageFee(form.cottageId) ?? 0,
      dayVisitors: dayVisitors,
      lateArrival: lateArrivalChosen,
      season: { periods: seasonPeriods, checkIn: form.checkIn, checkOut: form.checkOut },
      extraGuestMeal: mealChosen,
    })
    : null, [room, nights, form.bookingType, mainAdults, mainChildren, form.tourPeriod, form.cottageId, dayVisitors, lateArrivalChosen, seasonPeriods, form.checkIn, form.checkOut, mealChosen]);
  // Extra guests across every room in the booking (for the meal option).
  const tourExtraGuests = form.bookingType === 'daytour'
    ? (pricing?.extraGuests || 0) + extraRooms.reduce((sum, item, i) => {
      try { return sum + pricingFor(extraRoomDocs[i], item.adults, item.children).extraGuests; } catch { return sum; }
    }, 0)
    : 0;
  const totalAmount = pricing?.subtotalAmount || 0;
  const [selectedPaymentChoice, setSelectedPaymentChoice] = useState('');
  const activePromo = appliedPromo?.subtotal === totalAmount ? appliedPromo : null;
  const discountAmount = activePromo?.discountAmount || 0;
  const bookingTotal = useMemo(() => Math.max(0, totalAmount - discountAmount), [totalAmount, discountAmount]);
  // More rooms for the same stay (booked and paid together).
  const extrasTotal = extraRooms.reduce((sum, item) => sum + Number(item.price || 0), 0);
  const grandTotal = Math.round((bookingTotal + extrasTotal) * 100) / 100;
  const paymentChoice = selectedPaymentChoice || 'deposit';
  const onlinePaymentAmount = grandTotal > 0 ? getOnlinePaymentAmount(grandTotal, paymentChoice) : 0;
  const depositPercentage = RESERVATION_DEPOSIT_PERCENTAGE;
  const depositAmount = grandTotal > 0 ? getOnlinePaymentAmount(grandTotal, 'deposit') : 0;
  const balanceAmount = Math.max(0, grandTotal - depositAmount);
  const roomCapacity = getRoomCapacityPolicy(room);
  const guestCountViolation = extraRoomIds.length
    ? (roomsLoaded ? splitProblem : '')
    : getGuestCountViolation(room, Number(form.adults), Number(form.children));
  const maxExtraGuests = roomCapacity ? Math.max(0, roomCapacity.maxGuests - (pricing?.baseCapacity || 2)) : 0;
  const [roomSuggestionsLoading, setRoomSuggestionsLoading] = useState(false);
  const baseCapacity = pricing?.baseCapacity || 2;
  const groupSize = Number(form.adults) + Number(form.children);

  // ── Are the rooms still free, and does the group fit the resort? ──
  // Checked as soon as the page opens and whenever the dates, rooms or guests
  // change, so a guest who arrives from an old link or a list that is a minute
  // old learns it here, not after filling in the whole form. The booking
  // itself checks everything again when it is saved.
  const roomCheckEnd = singleDay ? form.checkIn : form.checkOut;
  const checkedRoomIds = useMemo(() => (roomId ? [roomId, ...extraRoomIds] : []), [roomId, extraRoomIds]);
  const [takenRoomIds, setTakenRoomIds] = useState([]);
  const [closedRoomIds, setClosedRoomIds] = useState([]);
  useEffect(() => {
    if (!checkedRoomIds.length || !form.checkIn || !roomCheckEnd) return undefined;
    let active = true;
    Promise.all(checkedRoomIds.map(id => fetch(`/api/room-availability?${new URLSearchParams({ startDate: form.checkIn, endDate: roomCheckEnd, roomId: id })}`, { cache: 'no-store' })
      .then(response => (response.ok ? response.json() : null))
      .catch(() => null)))
      .then(results => {
        if (!active) return;
        // A failed check doesn't block: booking re-checks the rooms anyway.
        setTakenRoomIds(checkedRoomIds.filter((id, index) => results[index]?.available === false && results[index]?.reason !== 'closed'));
        setClosedRoomIds(checkedRoomIds.filter((id, index) => results[index]?.available === false && results[index]?.reason === 'closed'));
      });
    return () => { active = false; };
  }, [checkedRoomIds, form.checkIn, roomCheckEnd]);

  // Rooms free on these dates (for the suggestions) and the resort's guest
  // limit for this group, from the shared availability list.
  const [freeRoomIds, setFreeRoomIds] = useState(null);
  const [capacityProblem, setCapacityProblem] = useState(null);
  const stayKind = form.bookingType === 'daytour' ? (form.tourPeriod === 'night' ? 'night' : 'day') : 'overnight';
  const visitorCount = dayVisitors ? dayVisitors.adults + dayVisitors.children : 0;
  useEffect(() => {
    if (!roomId || !form.checkIn || !roomCheckEnd || !groupSize) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      fetch(`/api/room-availability?${new URLSearchParams({
        startDate: form.checkIn, endDate: roomCheckEnd, guests: String(groupSize), stay: stayKind,
        ...(visitorCount ? { visitors: String(visitorCount), visitorPeriod: dayVisitors.tourPeriod === 'night' ? 'night' : 'day' } : {}),
      })}`)
        .then(response => (response.ok ? response.json() : null))
        .then(data => {
          if (!active || !data) return;
          setFreeRoomIds(Array.isArray(data.availableRoomIds) ? data.availableRoomIds : null);
          setCapacityProblem(data.resortFull || data.capacityProblem || null);
        })
        .catch(() => {});
    }, 400); // wait for the guest to stop changing the numbers
    return () => { active = false; clearTimeout(timer); };
  }, [roomId, form.checkIn, roomCheckEnd, groupSize, stayKind, visitorCount, dayVisitors?.tourPeriod]); // eslint-disable-line react-hooks/exhaustive-deps

  const roomLabel = id => {
    const doc = id === roomId ? room : availableRooms.find(item => item.id === id);
    return doc?.roomNumber ? `Room ${doc.roomNumber}` : 'One of your rooms';
  };
  const mainTaken = takenRoomIds.includes(roomId) || closedRoomIds.includes(roomId);
  const roomTaken = takenRoomIds.length > 0 || closedRoomIds.length > 0;
  const roomTakenMessage = !roomTaken ? '' : [
    ...takenRoomIds.map(id => `${roomLabel(id)} is already booked for ${singleDay ? 'this date' : 'part of these dates'}.`),
    ...closedRoomIds.map(id => `${roomLabel(id)} is closed for cleaning or repairs right now.`),
  ].join(' ');
  const otherRoomsLink = `/book?${new URLSearchParams({
    step: 'room',
    stay: stayKind,
    checkIn: form.checkIn || '',
    ...(form.bookingType === 'daytour' ? {} : { checkOut: roomCheckEnd || '' }),
    adults: String(form.adults || 2),
    children: String(form.children || 0),
  })}`;
  const bookingBlocked = roomTaken || Boolean(capacityProblem);
  // Rooms that fit the group, cheapest for this booking first (room rate
  // plus extra guests). The top 3 are shown as cards (for 3 guests these are
  // the Couple Rooms with Extra Bed); other room kinds that also fit are
  // listed underneath as alternatives.
  const { suggestedRooms, otherRoomKinds } = useMemo(() => {
    const adults = Number(form.adults);
    const children = Number(form.children);
    const priceFor = item => {
      try {
        return calculateBookingPrice({
          room: item, bookingType: form.bookingType, nights: Math.max(1, nights || 1), adults, children,
          tourPeriod: form.tourPeriod,
        }).subtotalAmount;
      } catch { return Number.MAX_SAFE_INTEGER; }
    };
    const matchingRooms = availableRooms
      .filter(item => item.id !== room?.id && !['maintenance', 'cleaning', 'occupied', 'unavailable', 'out-of-service', 'out-of-order'].includes(String(item.status || '').toLowerCase()))
      // Only rooms free on these dates (once that is known).
      .filter(item => !freeRoomIds || freeRoomIds.includes(item.id))
      .filter(item => !getGuestCountViolation(item, adults, children))
      .filter(item => !needsStepFree || !roomHasStairs(decorateRoom(item, 0)))
      .map(item => ({ item, price: priceFor(item), kind: getRoomCapacityPolicy(item)?.label || item.type || '' }))
      .sort((a, b) => a.price - b.price
        || (getRoomCapacityPolicy(a.item)?.maxGuests || 99) - (getRoomCapacityPolicy(b.item)?.maxGuests || 99)
        || String(a.item.roomNumber || a.item.name).localeCompare(String(b.item.roomNumber || b.item.name)));
    const withPrice = entry => ({ ...entry.item, suggestedPrice: entry.price, suggestedKind: entry.kind });
    const picks = matchingRooms.slice(0, 3).map(withPrice);
    const shownKinds = new Set(picks.map(item => item.suggestedKind));
    const others = [];
    matchingRooms.slice(3).forEach(entry => {
      if (others.length >= 3 || shownKinds.has(entry.kind)) return;
      shownKinds.add(entry.kind);
      others.push(withPrice(entry));
    });
    return { suggestedRooms: picks, otherRoomKinds: others };
  }, [availableRooms, freeRoomIds, form.adults, form.children, form.bookingType, form.tourPeriod, needsStepFree, nights, room?.id]);

  // Land at the top whenever the page moves to another step (bookings tab,
  // payment preview, confirmation).
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }, [activeTab, previewMode, success]);

  // Overnight stays need at least one night, so same-day dates switch to a day tour.
  useEffect(() => {
    if (singleDay && form.bookingType !== 'daytour') {
      setForm(previous => ({ ...previous, bookingType: 'daytour' }));
    }
  }, [singleDay, form.bookingType]);

  // A day or night tour covers one date only. If a tour still has two dates
  // (e.g. it was switched from an overnight stay), keep just the first date.
  useEffect(() => {
    if (form.bookingType === 'daytour' && form.checkIn && form.checkOut !== form.checkIn) {
      setForm(previous => ({ ...previous, checkOut: previous.checkIn }));
    }
  }, [form.bookingType, form.checkIn, form.checkOut]);

  // Keep the address bar in step with the dates on the form, only while this
  // room's page is the one showing (not while leaving for the booking steps).
  useEffect(() => {
    if (!roomId || !form.checkIn || !form.checkOut) return;
    if (location.pathname !== `/book/${roomId}`) return;
    const current = new URLSearchParams(location.search);
    if (current.get('checkIn') === form.checkIn && current.get('checkOut') === form.checkOut) return;
    navigate(`/book/${roomId}?checkIn=${encodeURIComponent(form.checkIn)}&checkOut=${encodeURIComponent(form.checkOut)}`, { replace: true, state: location.state });
  }, [roomId, form.checkIn, form.checkOut, location.pathname, location.search, location.state, navigate]);

  // An old broken link (/book/book?…) goes to the booking steps instead.
  useEffect(() => {
    if (roomId === 'book') navigate(`/book${location.search}`, { replace: true });
  }, [roomId, location.search, navigate]);

  // Today's day tour closes at its 8:00 AM check-in, so move to the night tour while it's still open.
  useEffect(() => {
    if (form.bookingType === 'daytour' && form.tourPeriod === 'day' && dayTourClosed && !nightTourClosed) {
      setForm(previous => ({ ...previous, tourPeriod: 'night' }));
    }
  }, [form.bookingType, form.tourPeriod, dayTourClosed, nightTourClosed]);

  // Same for overnight stays starting today: move to the next check-in time that hasn't passed.
  useEffect(() => {
    const current = OVERNIGHT_TIME_SLOTS.find(slot => slot.id === form.overnightTimeSlot);
    if (form.bookingType === 'overnight' && isCheckInPassed(form.checkIn, current) && nextOpenOvernightSlot) {
      setForm(previous => ({ ...previous, overnightTimeSlot: nextOpenOvernightSlot.id }));
    }
  }, [form.bookingType, form.checkIn, form.overnightTimeSlot, nextOpenOvernightSlot]);

  useEffect(() => {
    const fetchRoom = async () => {
      if (!roomId) {
        setLoading(false);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'rooms', roomId));
        if (snap.exists()) {
          setRoom({ id: snap.id, ...snap.data() });
        } else {
          setRoomLoadError('This room could not be found. You can still view your saved bookings.');
        }
      } catch (error) {
        console.error('Unable to load the selected room:', error);
        setRoomLoadError('Room details could not be loaded. Please try again or view your saved bookings.');
      } finally {
        setLoading(false);
      }
    };
    fetchRoom();
  }, [roomId]);

  useEffect(() => {
    if (!room) return undefined;
    let active = true;
    const fetchRooms = async () => {
      setRoomSuggestionsLoading(true);
      try {
        const list = await loadPublicRooms();
        if (active) setAvailableRooms(list);
      } catch (error) {
        console.error('Unable to load room recommendations:', error);
      } finally {
        if (active) setRoomSuggestionsLoading(false);
      }
    };
    fetchRooms();
    return () => { active = false; };
  }, [room]);

  useEffect(() => {
    const profile = readLocalValue(GUEST_PROFILE_KEY, null);
    if (profile && typeof profile === 'object') {
      const savedName = typeof profile.guestName === 'string'
        ? splitGuestName(profile.guestName)
        : {};
      setSavedProfile(profile);
      setLookupContact(typeof profile.phone === 'string' && profile.phone
        ? profile.phone
        : typeof profile.email === 'string' ? profile.email : '');
      setForm(previous => ({
        ...previous,
        firstName: typeof profile.firstName === 'string' ? profile.firstName : savedName.firstName || previous.firstName,
        lastName: typeof profile.lastName === 'string' ? profile.lastName : savedName.lastName || previous.lastName,
        phone: typeof profile.phone === 'string' ? profile.phone : previous.phone,
        email: typeof profile.email === 'string' ? profile.email : previous.email,
        address: typeof profile.address === 'string' ? profile.address : previous.address,
        preferredContactMethod: isPreferredContactMethod(profile.preferredContactMethod)
          ? profile.preferredContactMethod
          : previous.preferredContactMethod,
        contactLink: typeof profile.contactLink === 'string' ? profile.contactLink : previous.contactLink,
      }));
    }

    const history = readLocalValue(BOOKING_HISTORY_KEY, []);
    if (Array.isArray(history)) setBookingHistory(history.filter(item => item && typeof item === 'object'));
  }, []);

  useEffect(() => {
    if (appliedPromo && appliedPromo.subtotal !== totalAmount) {
      setAppliedPromo(null);
      setPromoFeedback({ type: 'error', text: 'Stay dates changed. Apply the promo code again.' });
    }
  }, [appliedPromo, totalAmount]);

  const applyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code || totalAmount <= 0) return;
    setPromoChecking(true);
    setPromoFeedback(null);
    try {
      const response = await fetch('/api/validate-promo-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal: totalAmount }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not apply this promo code.');
      setAppliedPromo({ ...result, subtotal: totalAmount });
      setPromoInput(result.code);
      setPromoFeedback({ type: 'success', text: `-₱${Number(result.discountAmount).toLocaleString()} (${result.code} applied)` });
    } catch (error) {
      setAppliedPromo(null);
      setPromoFeedback({ type: 'error', text: error.message || 'Could not apply this promo code.' });
    } finally {
      setPromoChecking(false);
    }
  };

  const removePromo = () => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoFeedback(null);
  };

  const changeGuestCount = (key, value) => {
    const minimum = key === 'adults' ? 1 : 0;
    const parsed = Number(value);
    const safeValue = Number.isFinite(parsed) ? Math.max(minimum, Math.floor(parsed)) : minimum;
    setForm(previous => ({ ...previous, [key]: safeValue }));
  };

  const switchToRoom = targetRoom => {
    const query = `?checkIn=${encodeURIComponent(form.checkIn)}&checkOut=${encodeURIComponent(form.checkOut)}`;
    navigate(`/book/${targetRoom.id}${query}`, { state: { bookingForm: form } });
  };

  const clearSavedProfile = () => {
    try {
      window.localStorage.removeItem(GUEST_PROFILE_KEY);
      setSavedProfile(null);
      setRememberDetails(false);
      setForm(previous => ({ ...previous, firstName: '', lastName: '', phone: '', email: '', address: '' }));
      setFieldErrors({});
    } catch (error) {
      console.error('Unable to clear the saved guest profile:', error);
      setErrorMsg('Could not clear the saved profile in this browser.');
    }
  };

  const requestRefund = bookingId => {
    const booking = bookingHistory.find(item => item.bookingId === bookingId);
    if (!booking || !['Pending', 'Confirmed'].includes(booking.status)) return;
    submitRefundRequest(booking);
  };

  const findReservation = async (reference, contact) => {
    const response = await fetch('/api/reservation-guest-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'lookup', reference, contact }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not find this reservation.');
    return data.reservation;
  };

  const lookupBooking = async event => {
    event.preventDefault();
    setLookupLoading(true);
    setLookupError('');
    setLookupResult(null);
    try {
      const reservation = await findReservation(lookupReference, lookupContact);
      setLookupResult(reservation);
    } catch (error) {
      setLookupError(error.message || 'Could not find this reservation.');
    } finally {
      setLookupLoading(false);
    }
  };

  const submitRefundRequest = async booking => {
    const contact = String(savedProfile?.phone || savedProfile?.email || lookupContact || '').trim();
    if (!contact) {
      setLookupError('Enter the phone number or email used for this booking to submit a refund request.');
      return;
    }
    if (!(await appConfirm(`The resort reviews the request under the cancellation policy and contacts you with the result.`, {
      title: `Cancel booking #${String(booking.bookingId).slice(0, 8).toUpperCase()}?`, tone: 'warning', confirmLabel: 'Send request', cancelLabel: 'Keep booking',
    }))) return;
    setLookupLoading(true);
    setLookupError('');
    try {
      const response = await fetch('/api/reservation-guest-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'refund',
          reference: booking.bookingId,
          contact,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not send the refund request.');
      const update = item => item.bookingId === booking.bookingId
        ? { ...item, refundRequestStatus: 'requested', status: 'Pending Refund' }
        : item;
      const updatedHistory = bookingHistory.map(update);
      setBookingHistory(updatedHistory);
      writeLocalValue(BOOKING_HISTORY_KEY, updatedHistory);
      if (lookupResult?.bookingId === booking.bookingId) {
        setLookupResult({ ...lookupResult, refundRequestStatus: 'requested' });
      }
    } catch (error) {
      setLookupError(error.message || 'Could not send the refund request.');
    } finally {
      setLookupLoading(false);
    }
  };

  const validateField = (key, value) => {
    if (key === 'firstName' || key === 'lastName') {
      const name = String(value || '').trim();
      return NAME_PATTERN.test(name)
        ? ''
        : `${key === 'firstName' ? 'First' : 'Last'} name must contain only letters, spaces, hyphens, or apostrophes (2-35 characters).`;
    }
    if (['email', 'phone', 'contactLink', 'preferredContactMethod'].includes(key)) {
      return getContactFieldErrors({ ...form, [key]: value })[key];
    }
    return '';
  };
  // Changing the preferred method re-checks the field it depends on.
  const changeContactMethod = value => {
    setForm(previous => ({ ...previous, preferredContactMethod: value }));
    const errors = getContactFieldErrors({ ...form, preferredContactMethod: value });
    setFieldErrors(previous => ({ ...previous, ...errors }));
  };
  const contactStepErrors = () => getContactFieldErrors(form);

  const handleGuestFieldChange = (event) => {
    const { name, value } = event.target;
    const isNameField = name === 'firstName' || name === 'lastName';
    const sanitized = isNameField
      ? value.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 35)
      : value.replace(/\D/g, '').slice(0, 11);
    setForm(previous => ({ ...previous, [name]: sanitized }));
    setFieldErrors(previous => ({
      ...previous,
      [name]: isNameField
        ? (!NAME_ALLOWED_CHARACTERS.test(value) ? 'Numbers and special symbols are not allowed' : '')
        : phoneTypingError(sanitized), // warned while typing, e.g. not starting with 09
    }));
  };

  const handleGuestFieldBlur = (event) => {
    const { name, value } = event.target;
    const normalized = name === 'firstName' || name === 'lastName' ? value.trim() : value;
    if (normalized !== value) setForm(previous => ({ ...previous, [name]: normalized }));
    setFieldErrors(previous => ({ ...previous, [name]: validateField(name, normalized) }));
  };
  const handleEmailChange = event => {
    const { value } = event.target;
    setForm(previous => ({ ...previous, email: value }));
    if (fieldErrors.email) setFieldErrors(previous => ({ ...previous, email: validateField('email', value) }));
  };

  // Checks for the current step before moving on. Returns true when OK.
  const checkStayStep = () => {
    if (!datesValid || nights <= 0) { setErrorMsg('Choose valid dates first.'); return false; }
    if (tourCutoffError) { setErrorMsg(tourCutoffError); return false; }
    if (roomTaken) { setErrorMsg(`${roomTakenMessage} Choose other dates, or pick another room for these dates.`); window.scrollTo({ top: 0, behavior: 'smooth' }); return false; }
    if (capacityProblem) { setErrorMsg(capacityProblem.message); window.scrollTo({ top: 0, behavior: 'smooth' }); return false; }
    if (guestCountViolation) { setErrorMsg(guestCountViolation); return false; }
    if (seniorPwdCheck.error) {
      setSeniorPwdTried(true);
      setErrorMsg(seniorPwdCheck.error);
      document.getElementById('senior-pwd-group')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    return true;
  };
  const checkDetailsStep = () => {
    const guestErrors = {
      firstName: validateField('firstName', form.firstName),
      lastName: validateField('lastName', form.lastName),
      ...contactStepErrors(),
    };
    setFieldErrors(guestErrors);
    const firstBad = Object.keys(guestErrors).find(key => guestErrors[key]);
    if (firstBad) { document.getElementById(firstBad)?.focus(); return false; }
    return true;
  };
  const showStayControls = editStay || Boolean(guestCountViolation) || Boolean(tourCutoffError);
  const goToFormStep = next => {
    setErrorMsg('');
    setFormStep(next);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };
  const nextFormStep = () => {
    setErrorMsg('');
    if (formStep === 0 && (!checkStayStep() || !checkDetailsStep())) return;
    goToFormStep(1);
  };
  // Back to the room choice step, keeping the dates and guests.
  const backToRoomChoice = () => {
    const stay = form.bookingType === 'daytour' ? (form.tourPeriod === 'night' ? 'night' : 'day') : 'overnight';
    navigate(`/book?${new URLSearchParams({ type: 'personal', stay, checkIn: form.checkIn, ...(stay === 'overnight' ? { checkOut: form.checkOut } : {}), adults: String(form.adults), children: String(form.children), step: 'room', ...(seniorPwdInGroup ? { access: '1' } : {}) })}`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Enter on an earlier step moves to the next step instead of paying.
    if (formStep < 1) { nextFormStep(); return; }
    if (!resortAvailable || availabilityError) {
      setErrorMsg(availabilityError || unavailableReason || 'Reservations are temporarily closed.');
      return;
    }
    if (!room) return;
    const closedPeriod = findClosedPeriod(closedDates, form.checkIn, singleDay ? form.checkIn : form.checkOut);
    if (closedPeriod) { setErrorMsg(closedPeriodMessage(closedPeriod)); return; }
    if (extraRoomIds.length && !roomSplit) { setErrorMsg(splitProblem || 'Your rooms are still loading. Try again in a moment.'); return; }
    const guestErrors = {
      firstName: validateField('firstName', form.firstName),
      lastName: validateField('lastName', form.lastName),
      ...contactStepErrors(),
    };
    setFieldErrors(guestErrors);
    if (Object.values(guestErrors).some(Boolean)) {
      setFormStep(0);
      setErrorMsg('Please correct your contact details.');
      return;
    }
    if (discountEntryProblem) {
      setShowDiscountErrors(true);
      setErrorMsg(discountEntryProblem);
      return;
    }
    if (guestCountViolation) {
      setErrorMsg(guestCountViolation);
      return;
    }
    if (!datesValid || nights <= 0) return appAlert('Choose valid dates from the availability calendar first.', { title: 'Dates needed', tone: 'warning' });
    if (tourCutoffError) { setErrorMsg(tourCutoffError); return; }
    if (!termsRead || !termsAccepted) return appAlert('Please read the full Terms and Agreement and tick the box to agree before continuing.', { title: 'Terms not accepted yet', tone: 'warning' });

    setSubmitting(true);
    setErrorMsg('');
    setPreviewMode(false);

    try {
      // Reservation creation now happens server-side (see
      // /api/create-reservation.js). That endpoint runs the honeypot check
      // and a date-overlap check against existing
      // reservations for this room — none of which can be trusted if done
      // only in the browser, since a bot can skip your page's JS entirely
      // and call this same endpoint directly. The server is the one place
      // these checks actually hold.
      if (seniorPwdCheck.error) throw new Error(seniorPwdCheck.error);
      // The booking was saved but an ID did not go through: send the IDs again.
      if (discountActive && savedDiscountBooking) {
        try {
          await uploadDiscountIds(savedDiscountBooking.reservationId, savedDiscountBooking.token);
          setDiscountSubmitted(true);
          setSuccess(true);
        } catch (uploadError) {
          setErrorMsg(`Booking #${savedDiscountBooking.reservationId.slice(0, 8).toUpperCase()} is saved. ${uploadError.message} Please try again.`);
        }
        setSubmitting(false);
        return;
      }
      const response = await fetch('/api/create-reservation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: room.id,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          guestName,
          email: form.email,
          phone: form.phone,
          address: form.address,
          preferredContactMethod: form.preferredContactMethod,
          contactLink: form.preferredContactMethod === FACEBOOK_CONTACT_METHOD ? form.contactLink.trim() : '',
          checkIn: form.checkIn,
          checkOut: form.checkOut,
          checkInTime: form.bookingType === 'daytour'
            ? (form.tourPeriod === 'night' ? NIGHTTOUR_TIME_SLOT.checkIn : DAYTOUR_TIME_SLOT.checkIn)
            : OVERNIGHT_TIME_SLOTS.find(slot => slot.id === form.overnightTimeSlot).checkIn,
          checkOutTime: form.bookingType === 'daytour'
            ? (form.tourPeriod === 'night' ? NIGHTTOUR_TIME_SLOT.checkOut : DAYTOUR_TIME_SLOT.checkOut)
            : OVERNIGHT_TIME_SLOTS.find(slot => slot.id === form.overnightTimeSlot).checkOut,
          adults: mainAdults,
          children: mainChildren,
          bookingType: form.bookingType,
          tourPeriod: form.tourPeriod,
          cottageId: form.cottageId,
          dayVisitors,
          notes: form.notes,
          referralSource: form.referralSource || '',
          paymentMethod: form.paymentMethod,
          promoCode: activePromo?.code || '',
          additionalRooms: extraRooms.map(item => ({ roomId: item.roomId, adults: Number(item.adults), children: Number(item.children) })),
          extraGuestMeal: mealChosen && tourExtraGuests > 0,
          seniorPwd: seniorPwdCheck.value || { senior: 0, pwd: 0 },
          stepFree: Boolean(form.stepFree),
          discountRequest: discountActive,
          discountKind: effectiveDiscountKind,
          discountPaymentChoice: paymentChoice,
          website: form.website,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setErrorMsg(data.error || 'Something went wrong. Please try again.');
        setSubmitting(false);
        return;
      }

      const { reservationId } = data;
      const ref8 = reservationId.slice(0, 8).toUpperCase();
      setBookingRef(ref8);

      const profile = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        guestName,
        phone: form.phone,
        email: form.email.trim(),
        address: form.address.trim(),
        preferredContactMethod: form.preferredContactMethod,
        contactLink: form.preferredContactMethod === FACEBOOK_CONTACT_METHOD ? form.contactLink.trim() : '',
      };
      if (rememberDetails) {
        setSavedProfile(profile);
        if (!writeLocalValue(GUEST_PROFILE_KEY, profile)) {
          setErrorMsg('Reservation submitted, but your details could not be saved in this browser.');
        }
      } else {
        // Not remembered: make sure nothing from an earlier booking stays saved.
        try { window.localStorage.removeItem(GUEST_PROFILE_KEY); } catch { /* storage unavailable */ }
        setSavedProfile(null);
      }

      const historyEntry = {
        bookingId: reservationId,
        roomName: extraRooms.length ? `Rooms ${[room.roomNumber, ...extraRooms.map(item => item.roomNumber)].join(', ')}` : `Room ${room.roomNumber} (${room.type})`,
        checkIn: form.checkIn,
        checkOut: form.checkOut,
        totalAmount: Number(data.groupTotal ?? data.totalAmount ?? 0),
        status: 'Pending',
        createdAt: new Date().toISOString(),
      };
      const updatedHistory = [historyEntry, ...bookingHistory.filter(item => item.bookingId !== reservationId)];
      setBookingHistory(updatedHistory);
      if (!writeLocalValue(BOOKING_HISTORY_KEY, updatedHistory)) {
        setErrorMsg('Reservation submitted, but the booking history could not be saved in this browser.');
      }

      // Senior / PWD discount: send the IDs. Payment comes after staff approve.
      if (discountActive) {
        setSavedDiscountBooking({ reservationId, token: data.discountUploadToken });
        try {
          await uploadDiscountIds(reservationId, data.discountUploadToken);
          setDiscountSubmitted(true);
          setSuccess(true);
        } catch (uploadError) {
          setErrorMsg(`Booking #${ref8} is saved. ${uploadError.message} Please try again.`);
        }
        setSubmitting(false);
        return;
      }

      // The server priced this booking itself. If that differs from what this
      // page showed (stale rates, or the page was edited), ask before paying.
      const serverTotal = Number(data.groupTotal ?? data.totalAmount ?? 0);
      if (Math.round(serverTotal * 100) !== Math.round(grandTotal * 100)) {
        const serverDue = getOnlinePaymentAmount(serverTotal, paymentChoice);
        const proceed = await appConfirm(
          `The resort's price for this booking is ₱${serverTotal.toLocaleString()}, not the ₱${grandTotal.toLocaleString()} shown on this page.\nContinue to pay ₱${serverDue.toLocaleString()} now?`,
          { title: 'The price has changed', tone: 'warning', confirmLabel: `Pay ₱${serverDue.toLocaleString()}`, cancelLabel: 'Not now' },
        );
        if (!proceed) {
          setErrorMsg(`Your reservation #${ref8} is saved but not paid. Its total is ₱${serverTotal.toLocaleString()}.`);
          setSubmitting(false);
          return;
        }
      }

      // PayMongo hosts card and e-wallet checkout; card data never enters this app.
      // The amount charged is calculated on the server from the saved reservation.
      let checkoutUrl;
      try {
        ({ checkoutUrl } = await createPayMongoCheckout({
          reservationId,
          paymentType: 'booking',
          paymentChoice,
        }));
      } catch (checkoutError) {
        // The server's own words (it releases the booking so a retry works).
        setErrorMsg(checkoutError.message || 'The payment page could not be opened. Please try again in a moment.');
        setSubmitting(false);
        return;
      }
      window.location.href = checkoutUrl;
      return;
    } catch (err) {
      console.error(err);

      const isLocalDev = ['localhost', '127.0.0.1'].includes(window.location.hostname);

      if (isLocalDev) {
        // Most likely cause: running `npm start` instead of `vercel dev`,
        // so /api/create-checkout-session (or /api/create-reservation)
        // isn't being served at all. Show a visual-only preview instead
        // of a dead-end error.
        setPreviewReservationRef(bookingRef || 'PREVIEW');
        setPreviewMode(true);
      } else {
        setErrorMsg('Your reservation could not be started. Please try again.');
      }
    }
    setSubmitting(false);
  };

  const handleSimulatePreviewPayment = () => {
    setPreviewMode(false);
    setSuccess(true);
  };

  if (loading && activeTab === 'book') return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '14px', fontFamily: "'Poppins', sans-serif", color: '#9ca3af', padding: '0 20px' }}>
      <span>Loading room details...</span>
      <button type="button" onClick={() => setActiveTab('history')} style={{ border: 0, background: 'transparent', color: DARK, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>View My Bookings</button>
    </div>
  );

  if (!room && activeTab === 'book') return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Poppins', sans-serif", padding: '0 20px' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'center' }}><IconWarning /></div>
        <div style={{ fontWeight: '600', color: '#111' }}>Room not found</div>
        {roomLoadError && <p role="alert" style={{ color: '#6b7280', fontSize: '12px', maxWidth: '320px' }}>{roomLoadError}</p>}
        <button type="button" onClick={() => setActiveTab('history')} style={{ marginTop: '8px', border: 0, background: 'transparent', color: DARK, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>View My Bookings</button>
        <button onClick={() => navigate('/rooms')}
          style={{ marginTop: '16px', background: ACCENT, color: '#fff', border: 'none', borderRadius: '10px', padding: '10px 24px', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
          Back to Rooms
        </button>
      </div>
    </div>
  );

  if (success) return (
    <div style={{ minHeight: '100vh', background: LIGHT, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Poppins', sans-serif", padding: '40px' }}>
      <div style={{ background: '#fff', borderRadius: '20px', padding: '50px', textAlign: 'center', maxWidth: '480px', width: '100%', boxShadow: '0 20px 60px rgba(0,0,0,0.08)' }}>
        <div style={{ width: '70px', height: '70px', background: '#d4f550', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
          <IconCheck />
        </div>
        <h2 style={{ fontSize: '24px', fontWeight: '700', color: '#111', marginBottom: '10px' }}>{discountSubmitted ? 'ID Submitted for Review' : 'Booking Confirmed!'}</h2>
        <p style={{ color: '#6b7280', fontSize: '13px', marginBottom: '24px' }}>
          {discountSubmitted
            ? <>Thank you, <strong>{guestName}</strong>. No payment is due yet. Our staff will review your ID, usually within 5–10 minutes, and your room will be held while they do.</>
            : <>Thank you, <strong>{guestName}</strong>! Your reservation has been submitted successfully.</>}
        </p>
        <p role="status" style={{ color: '#355a42', background: LIGHT, borderRadius: '8px', padding: '12px', fontSize: '12px', lineHeight: 1.6, marginBottom: '18px' }}>
          {discountSubmitted
            ? form.preferredContactMethod === 'Email'
              ? `We’ll email the review result and payment instructions to ${form.email.trim()}. You can leave this page or make another booking. Please bring the same ID when you arrive.`
              : `Your ID is under review. Please wait for the resort to contact you using your preferred method. You can leave this page or make another booking. Please bring the same ID when you arrive.`
            : form.email.trim() ? RECEIPT_NOTICE : 'Keep your booking reference. The resort will contact you using your preferred contact method.'}
        </p>
        <div style={{ background: LIGHT, borderRadius: '12px', padding: '20px', marginBottom: '24px', textAlign: 'left' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
            <span style={{ color: '#6b7280' }}>Booking Reference</span>
            <span style={{ fontWeight: '700', color: ACCENT }}>#{bookingRef}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
            <span style={{ color: '#6b7280' }}>Room</span>
            <span style={{ fontWeight: '600' }}>Room {room.roomNumber} ({room.type})</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
            <span style={{ color: '#6b7280' }}>Check-in</span>
            <span style={{ fontWeight: '600' }}>{form.checkIn}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
            <span style={{ color: '#6b7280' }}>Check-out</span>
            <span style={{ fontWeight: '600' }}>{form.checkOut}</span>
          </div>
          {extraRooms.length > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
              <span style={{ color: '#6b7280' }}>Rooms</span>
              <span style={{ fontWeight: '600' }}>{[room?.roomNumber, ...extraRooms.map(item => item.roomNumber)].filter(Boolean).map(n => `Room ${n}`).join(', ')}</span>
            </div>
          )}
          {activePromo && <>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}><span style={{ color: '#6b7280' }}>Subtotal</span><span style={{ fontWeight: '600' }}>₱{totalAmount.toLocaleString()}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px', color: '#15803d' }}><span>{activePromo.code} discount</span><span>−₱{discountAmount.toLocaleString()}</span></div>
          </>}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', borderTop: '1px solid #e5e7eb', paddingTop: '10px', marginTop: '10px' }}>
            <span style={{ fontWeight: '600' }}>Total Amount</span>
            <span style={{ fontWeight: '700', color: ACCENT }}>₱{grandTotal.toLocaleString()}</span>
          </div>
        </div>
        <p style={{ fontSize: '12px', color: '#9ca3af', marginBottom: '20px' }}>
          Please keep your booking reference for your records.
        </p>
        <button onClick={() => navigate('/rooms')}
          style={{ width: '100%', background: DARK, color: '#d4f550', border: 'none', borderRadius: '12px', padding: '14px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
          Browse More Rooms
        </button>
        <button onClick={() => { setSuccess(false); setActiveTab('history'); }}
          style={{ width: '100%', marginTop: '10px', background: '#fff', color: DARK, border: `1px solid ${DARK}`, borderRadius: '12px', padding: '14px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
          View My Bookings
        </button>
      </div>
    </div>
  );

  return (
    <div style={{ fontFamily: "'Poppins', sans-serif", background: '#f9fafb', minHeight: '100vh', padding: '0 20px' }}>
      <div style={{ maxWidth: '1180px', width: '100%', boxSizing: 'border-box', margin: '40px auto', padding: 0 }}>
        <div role="tablist" aria-label="Booking and reservation history" style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #e5e7eb', marginBottom: '24px' }}>
          {[
            { id: 'book', label: 'Book a Room' },
            { id: 'history', label: `My Bookings${bookingHistory.length ? ` (${bookingHistory.length})` : ''}` },
          ].map(tab => (
            <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}
              style={{ border: 0, borderBottom: activeTab === tab.id ? `3px solid ${ACCENT}` : '3px solid transparent', background: 'transparent', color: activeTab === tab.id ? DARK : '#6b7280', padding: '12px 16px', fontFamily: "'Poppins', sans-serif", fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>
              {tab.label}
            </button>
          ))}
        </div>
        {activeTab === 'history' ? (
          <section style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '16px', padding: '24px' }}>
            <h1 style={{ color: '#111', fontSize: '22px', margin: '0 0 6px' }}>My Bookings</h1>
            <p style={{ color: '#6b7280', fontSize: '12px', lineHeight: 1.7, margin: '0 0 20px' }}>Your bookings saved on this device appear below. If you booked on another device, look up your reservation using its reference and the phone number or email used to book.</p>
            {errorMsg && <div role="alert" style={{ marginBottom: '16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '12px', color: '#b91c1c', fontSize: '12px' }}>{errorMsg}</div>}
            {(lookupError || lookupLoading) && <div role={lookupError ? 'alert' : 'status'} style={{ marginBottom: '16px', color: lookupError ? '#b91c1c' : '#6b7280', fontSize: '12px' }}>{lookupLoading ? 'Checking reservation…' : lookupError}</div>}
            {bookingHistory.length === 0 ? (
              <>
                <div style={{ padding: '12px 0 20px', color: '#6b7280', fontSize: '13px' }}>No bookings are saved in this browser yet.</div>
                <form onSubmit={lookupBooking} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px', borderTop: '1px solid #e5e7eb', paddingTop: '20px' }}>
                  <label style={{ display: 'grid', gap: '6px', color: '#374151', fontSize: '11px', fontWeight: 600 }}>
                    BOOKING REFERENCE
                    <input required value={lookupReference} onChange={event => setLookupReference(event.target.value.trim().toUpperCase().slice(0, 32))} placeholder="e.g. A1B2C3D4" autoComplete="off" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #d1d5db', borderRadius: 8, padding: '11px', fontSize: 13 }} />
                  </label>
                  <label style={{ display: 'grid', gap: '6px', color: '#374151', fontSize: '11px', fontWeight: 600 }}>
                    BOOKING PHONE OR EMAIL
                    <input required value={lookupContact} onChange={event => setLookupContact(event.target.value.trim())} placeholder="Phone number or email" autoComplete="email" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #d1d5db', borderRadius: 8, padding: '11px', fontSize: 13 }} />
                  </label>
                  <button type="submit" disabled={lookupLoading} style={{ alignSelf: 'end', border: 0, borderRadius: 8, background: DARK, color: '#fff', padding: '12px 16px', fontWeight: 700, cursor: lookupLoading ? 'wait' : 'pointer' }}>
                    {lookupLoading ? 'Searching…' : 'Find reservation'}
                  </button>
                </form>
                {lookupResult && (
                  <article style={{ marginTop: 18, border: '1px solid #e5e7eb', borderRadius: 12, padding: 18, display: 'grid', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                      <div><div style={{ color: '#9ca3af', fontSize: 10, textTransform: 'uppercase' }}>Booking reference</div><strong style={{ color: DARK }}>#{String(lookupResult.bookingId).slice(0, 8).toUpperCase()}</strong></div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: DARK }}>{lookupResult.refundRequestStatus === 'requested' ? 'Refund request pending' : lookupResult.status}</span>
                    </div>
                    <div className="booking-history-details">
                      <div><span>Room</span><strong>{lookupResult.roomName}</strong></div>
                      <div><span>Check-in</span><strong>{lookupResult.checkIn}</strong></div>
                      <div><span>Check-out</span><strong>{lookupResult.checkOut}</strong></div>
                      <div><span>Total</span><strong>₱{Number(lookupResult.totalAmount || 0).toLocaleString()}</strong></div>
                    </div>
                    {['pending', 'confirmed'].includes(String(lookupResult.status).toLowerCase()) && lookupResult.refundRequestStatus !== 'requested' && (
                      <button type="button" onClick={() => submitRefundRequest(lookupResult)} disabled={lookupLoading} style={{ justifySelf: 'start', border: '1px solid #b91c1c', borderRadius: 8, background: '#fff', color: '#b91c1c', padding: '9px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>Request Refund / Cancel</button>
                    )}
                  </article>
                )}
              </>
            ) : (
              <div style={{ display: 'grid', gap: '12px' }}>
                {historyPagination.pageItems.map(booking => (
                  <article key={booking.bookingId} style={{ border: '1px solid #e5e7eb', borderRadius: '12px', padding: '18px', display: 'grid', gap: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ color: '#9ca3af', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '.06em' }}>Booking ID</div>
                        <strong style={{ display: 'block', color: DARK, fontSize: '13px', marginTop: '3px' }}>#{String(booking.bookingId).slice(0, 8).toUpperCase()}</strong>
                      </div>
                      <span style={{ borderRadius: '999px', padding: '5px 10px', background: booking.status === 'Pending Refund' ? '#fff7ed' : booking.status === 'Refunded' ? '#f3f4f6' : LIGHT, color: booking.status === 'Pending Refund' ? '#9a3412' : DARK, fontSize: '10px', fontWeight: 700 }}>{booking.status}</span>
                    </div>
                    <div className="booking-history-details">
                      <div><span>Room</span><strong>{booking.roomName}</strong></div>
                      <div><span>Check-in</span><strong>{booking.checkIn}</strong></div>
                      <div><span>Check-out</span><strong>{booking.checkOut}</strong></div>
                      <div><span>Total</span><strong>₱{Number(booking.totalAmount || 0).toLocaleString()}</strong></div>
                    </div>
                    {['Pending', 'Confirmed'].includes(booking.status) && booking.refundRequestStatus !== 'requested' && (
                      <button type="button" onClick={() => requestRefund(booking.bookingId)} disabled={lookupLoading} style={{ justifySelf: 'start', border: '1px solid #b91c1c', borderRadius: '8px', background: '#fff', color: '#b91c1c', padding: '9px 12px', fontSize: '11px', fontWeight: 700, cursor: lookupLoading ? 'wait' : 'pointer' }}>
                        Request Refund / Cancel
                      </button>
                    )}
                  </article>
                ))}
                <Pagination
                  pagination={historyPagination}
                  itemLabel="bookings"
                  pageSizeOptions={[5, 10, 25]}
                  colors={{ accent: DARK }}
                  style={{ padding: '4px 0 0' }}
                />
              </div>
            )}
          </section>
        ) : !datesValid ? (
          <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '16px', padding: '32px', textAlign: 'center', maxWidth: '560px', margin: '0 auto' }}>
            <h1 style={{ color: '#111', fontSize: '20px', margin: '0 0 10px' }}>Choose stay dates first</h1>
            <p style={{ color: '#6b7280', fontSize: '13px', lineHeight: 1.6 }}>Select valid available check-in and check-out dates (or a single date for a day tour) before continuing to this room. You can still view your saved bookings from the tab above.</p>
            {room && resortAvailable ? (
              dateEditor.open ? renderDateEditor() : (
                <button onClick={openDateEditor} style={{ background: DARK, color: '#fff', border: 0, borderRadius: '8px', padding: '11px 18px', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>Choose dates here</button>
              )
            ) : (
              <button onClick={() => navigate(`/book?room=${encodeURIComponent(roomId || '')}&type=personal`)} style={{ background: DARK, color: '#fff', border: 0, borderRadius: '8px', padding: '11px 18px', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>Choose dates</button>
            )}
          </div>
        ) : (
        <div className="booking-layout">
        {/* Booking Form */}
        <div>
          <BookingSteps current={2 + formStep} onStep={index => (index <= 1 ? backToRoomChoice() : goToFormStep(index - 2))} />
          <button type="button" onClick={() => (formStep === 0 ? backToRoomChoice() : goToFormStep(formStep - 1))} style={{ padding: 0, border: 0, background: 'transparent', color: ACCENT, fontSize: '12px', cursor: 'pointer', marginBottom: '14px' }}>
            ← {formStep === 0 ? 'Back to room choice' : 'Back to your details'}
          </button>
          <h1 style={{ fontSize: '24px', fontWeight: '700', color: '#111', marginBottom: '6px' }}>{['Your details', 'Review & pay'][formStep]}</h1>
          <p style={{ fontSize: '13px', color: '#9ca3af', marginBottom: '28px' }}>
            {[`Arrival time and extras for ${room.roomName || `Room ${room.roomNumber}`}, and how we can reach you`, 'Check the price, choose how much to pay, and agree to the terms'][formStep]}
          </p>

          <form onSubmit={handleSubmit}>
            {formStep === 0 && (
            <>
            {/* Stay Details */}
            <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e5e7eb', padding: '24px', marginBottom: '16px' }}>
              <div style={{ fontWeight: '600', fontSize: '14px', color: '#111', marginBottom: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ width: '24px', height: '24px', background: DARK, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#d4f550', fontWeight: '700' }}>1</span>
                Stay Details
              </div>
              <div className="responsive-grid-2" style={{ gap: '14px' }}>
                <div style={{ gridColumn: '1 / -1', background: resortAvailable ? LIGHT : '#fef2f2', padding: '14px', borderRadius: '8px', color: resortAvailable ? '#355a42' : '#991b1b', fontSize: '13px' }}>
                  {singleDay
                    ? <><strong>Date:</strong> {form.checkIn} <span style={{ margin: '0 12px' }}>·</span> Single-day booking (day tour)</>
                    : <><strong>Check-in:</strong> {form.checkIn} <span style={{ margin: '0 12px' }}>·</span> <strong>Check-out:</strong> {form.checkOut}</>}
                  {!showStayControls && (
                    <div style={{ marginTop: 6 }}>
                      <strong>{form.bookingType === 'daytour' ? (form.tourPeriod === 'night' ? 'Night tour' : 'Day tour') : 'Overnight stay'}</strong>
                      <span style={{ margin: '0 8px' }}>·</span>
                      {form.adults} adult{Number(form.adults) === 1 ? '' : 's'}{Number(form.children) ? `, ${form.children} child${Number(form.children) === 1 ? '' : 'ren'}` : ''}
                      <button type="button" onClick={() => setEditStay(true)} style={{ marginLeft: '14px', border: 0, background: 'transparent', color: DARK, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Change stay type or guests</button>
                    </div>
                  )}
                  {resortAvailable && !dateEditor.open && <button type="button" onClick={openDateEditor} style={{ marginLeft: '14px', border: 0, background: 'transparent', color: DARK, textDecoration: 'underline', cursor: 'pointer', font: "inherit" }}>Change dates</button>}
                  {resortAvailable && dateEditor.open && renderDateEditor()}
                  {!resortAvailable && <div style={{ marginTop: 5 }}>{availabilityError || unavailableReason || 'Reservations are temporarily closed.'}</div>}
                  {resortAvailable && (() => {
                    const closedPeriod = findClosedPeriod(closedDates, form.checkIn, singleDay ? form.checkIn : form.checkOut);
                    return closedPeriod ? <div role="alert" style={{ marginTop: 6, color: '#991b1b', fontWeight: 600 }}>{closedPeriodMessage(closedPeriod)}</div> : null;
                  })()}
                  {resortAvailable && !roomTaken && capacityProblem && (
                    <div role="alert" style={{ marginTop: 10, padding: '12px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', fontWeight: 600 }}>
                      {capacityProblem.message}
                      {!dateEditor.open && <div style={{ marginTop: 10 }}><button type="button" onClick={openDateEditor} style={{ border: '1px solid #991b1b', background: '#fff', color: '#991b1b', borderRadius: 8, padding: '8px 12px', cursor: 'pointer', font: 'inherit', fontWeight: 600 }}>Change dates</button></div>}
                    </div>
                  )}
                  {resortAvailable && roomTaken && (
                    <div role="alert" style={{ marginTop: 10, padding: '12px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', fontWeight: 600 }}>
                      {roomTakenMessage} {mainTaken ? 'Choose other dates, or pick another room for these dates.' : 'Choose other dates, or go back and pick other rooms.'}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
                        {!dateEditor.open && <button type="button" onClick={openDateEditor} style={{ border: '1px solid #991b1b', background: '#fff', color: '#991b1b', borderRadius: 8, padding: '8px 12px', cursor: 'pointer', font: 'inherit', fontWeight: 600 }}>Change dates</button>}
                        <button type="button" onClick={() => navigate(otherRoomsLink)} style={{ border: 0, background: '#991b1b', color: '#fff', borderRadius: 8, padding: '8px 12px', cursor: 'pointer', font: 'inherit', fontWeight: 600 }}>See rooms free on these dates</button>
                      </div>
                    </div>
                  )}
                </div>
                {showStayControls && (
                <div>
                  <label htmlFor="booking-type" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Booking Type</label>
                  <select id="booking-type"
                    value={form.bookingType === 'daytour' ? (form.tourPeriod === 'night' ? 'night' : 'day') : 'overnight'}
                    onChange={e => changeBookingType(e.target.value)}
                    style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }}>
                    <option value="overnight">Overnight stay{singleDay ? ' (check-out moves to the next day)' : ''}</option>
                    <option value="day" disabled={dayTourClosed}>Day tour (8:00 AM–5:00 PM){dayTourClosed ? ' — closed for today' : ''}</option>
                    <option value="night" disabled={nightTourClosed}>Night tour (5:00 PM–10:00 PM){nightTourClosed ? ' — closed for today' : ''}</option>
                  </select>
                </div>
                )}
                {showStayControls && (
                <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'flex-start', gap: '9px', padding: '10px 12px', border: '1px solid #d8e7db', borderRadius: '9px', color: '#355a42', fontSize: '12px', lineHeight: 1.5 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(form.stepFree)}
                    onChange={event => setForm(previous => ({ ...previous, stepFree: event.target.checked }))}
                    style={{ marginTop: '3px' }}
                  />
                  <span>We need step-free access or mobility assistance. Show rooms without stairs.</span>
                </label>
                )}
                {form.bookingType === 'overnight' ? (
                  <div>
                    <label htmlFor="overnight-time-slot" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Check-in / Check-out Time</label>
                    <select id="overnight-time-slot" value={form.overnightTimeSlot} onChange={e => setForm(previous => ({ ...previous, overnightTimeSlot: e.target.value }))}
                      style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }}>
                      {ONLINE_OVERNIGHT_TIME_SLOTS.map(slot => {
                        const passed = isCheckInPassed(form.checkIn, slot);
                        return <option key={slot.id} value={slot.id} disabled={passed}>{slot.label}{passed ? ' — passed for today' : ''}</option>;
                      })}
                    </select>
                    <div style={{ fontSize: '10px', color: lateArrivalChosen ? '#9a3412' : '#9ca3af', marginTop: '5px', lineHeight: 1.5 }}>
                      {lateArrivalChosen
                        ? `Arriving after 9:00 PM adds ${Math.round(LATE_ARRIVAL_SURCHARGE_RATE * 100)}% of the room rate${pricing?.lateArrivalSurcharge ? ` (₱${pricing.lateArrivalSurcharge.toLocaleString()})` : ''}. Late arrivals and midnight walk-ins are welcome.`
                        : 'Check-in times are flexible as long as the room is free. Arriving after 9:00 PM? Walk in at the front desk.'}
                    </div>
                  </div>
                ) : (
                  <div style={{ alignSelf: 'end', background: LIGHT, color: '#355a42', padding: '12px', borderRadius: '8px', fontSize: '12px' }}>
                    {form.tourPeriod === 'night' ? NIGHTTOUR_TIME_SLOT.label : DAYTOUR_TIME_SLOT.label}
                  </div>
                )}
                {tourCutoffError && (
                  <div role="alert" style={{ gridColumn: '1 / -1', background: '#fef2f2', color: '#991b1b', padding: '12px', borderRadius: '8px', fontSize: '12px' }}>
                    {tourCutoffError}
                  </div>
                )}
                {showStayControls && [
                  { key: 'adults', label: 'Adults', min: 1, rate: extraGuestRate },
                  { key: 'children', label: 'Children (under 10)', min: 0, rate: extraGuestRate },
                ].map(guestType => {
                  const count = Number(form[guestType.key]);
                  return (
                    <div key={guestType.key}>
                      <label htmlFor={`${guestType.key}-count`} style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{guestType.label}</label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button type="button" aria-label={`Remove one ${guestType.label.toLowerCase()}`} disabled={count <= guestType.min} onClick={() => changeGuestCount(guestType.key, count - 1)}
                          style={{ width: '38px', height: '40px', border: '1px solid #e5e7eb', borderRadius: '9px', background: '#fff', color: DARK, fontSize: '20px', cursor: count <= guestType.min ? 'not-allowed' : 'pointer' }}>−</button>
                        <input id={`${guestType.key}-count`} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={count} onFocus={event => event.target.select()} onChange={event => changeGuestCount(guestType.key, event.target.value.replace(/\D/g, '').slice(0, 3))}
                          style={{ minWidth: 0, flex: 1, border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 12px', fontSize: '13px', textAlign: 'center', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }} />
                        <button type="button" aria-label={`Add one ${guestType.label.toLowerCase()}`} onClick={() => changeGuestCount(guestType.key, count + 1)}
                          style={{ width: '38px', height: '40px', border: '1px solid #e5e7eb', borderRadius: '9px', background: '#fff', color: DARK, fontSize: '20px', cursor: 'pointer' }}>+</button>
                      </div>
                      <div style={{ color: '#6b7280', fontSize: '10px', lineHeight: 1.6, marginTop: '6px' }}>
                        Base capacity: {baseCapacity} guests · Extra {guestType.key === 'adults' ? 'adult' : 'child'}: ₱{guestType.rate.toLocaleString()} / person / {extraGuestRateUnit}
                        {roomCapacity && <span> · Maximum: {roomCapacity.maxAdults} adults, {roomCapacity.maxChildren} children, {roomCapacity.maxGuests} guests total</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
              {form.bookingType === 'overnight' && (
                <section aria-labelledby="day-visitors-title" style={{ marginTop: '16px', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '14px' }}>
                  <label style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                    <input type="checkbox" checked={form.hasDayVisitors}
                      onChange={e => setForm(previous => ({ ...previous, hasDayVisitors: e.target.checked }))}
                      style={{ marginTop: '3px', accentColor: ACCENT }} />
                    <span>
                      <strong id="day-visitors-title" style={{ fontSize: '13px', color: '#111' }}>Someone is visiting but not staying overnight</strong>
                      <span style={{ display: 'block', fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>
                        A friend or family member who joins you for a day or night tour, then goes home. They pay the swimming rate and don't use the room's guest count.
                      </span>
                    </span>
                  </label>
                  {form.hasDayVisitors && (
                    <div className="responsive-grid-2" style={{ gap: '12px', marginTop: '12px' }}>
                      <div style={{ gridColumn: '1 / -1' }}>
                        <label htmlFor="day-visitor-period" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>They will join for</label>
                        <select id="day-visitor-period" value={form.dayVisitorPeriod} onChange={e => setForm(previous => ({ ...previous, dayVisitorPeriod: e.target.value }))}
                          style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box', background: '#fff' }}>
                          <option value="day">Day tour (8:00 AM–5:00 PM) · ₱{getSwimmingRate('day').adult} adult, ₱{getSwimmingRate('day').child} child</option>
                          <option value="night">Night tour (5:00 PM–10:00 PM) · ₱{getSwimmingRate('night').adult} adult, ₱{getSwimmingRate('night').child} child</option>
                        </select>
                      </div>
                      {[
                        { key: 'dayVisitorAdults', label: 'Visiting adults', min: 0, rate: visitorRate.adult },
                        { key: 'dayVisitorChildren', label: 'Visiting children (under 10)', min: 0, rate: visitorRate.child },
                      ].map(visitor => {
                        const count = Number(form[visitor.key]);
                        const otherKey = visitor.key === 'dayVisitorAdults' ? 'dayVisitorChildren' : 'dayVisitorAdults';
                        const atMax = count + Number(form[otherKey]) >= MAX_DAY_VISITORS;
                        const setCount = value => setForm(previous => {
                          const other = Number(previous[otherKey]);
                          const next = Math.max(visitor.min, Math.min(MAX_DAY_VISITORS - other, Number(value) || 0));
                          return { ...previous, [visitor.key]: next };
                        });
                        return (
                          <div key={visitor.key}>
                            <label htmlFor={`${visitor.key}-count`} style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{visitor.label}</label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <button type="button" aria-label={`Remove one ${visitor.label.toLowerCase()}`} disabled={count <= visitor.min} onClick={() => setCount(count - 1)}
                                style={{ width: '38px', height: '40px', border: '1px solid #e5e7eb', borderRadius: '9px', background: '#fff', color: DARK, fontSize: '20px', cursor: count <= visitor.min ? 'not-allowed' : 'pointer' }}>−</button>
                              <input id={`${visitor.key}-count`} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={count} onFocus={event => event.target.select()} onChange={event => setCount(event.target.value.replace(/\D/g, '').slice(0, 2))}
                                style={{ minWidth: 0, flex: 1, border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 12px', fontSize: '13px', textAlign: 'center', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }} />
                              <button type="button" aria-label={`Add one ${visitor.label.toLowerCase()}`} disabled={atMax} onClick={() => setCount(count + 1)}
                                style={{ width: '38px', height: '40px', border: '1px solid #e5e7eb', borderRadius: '9px', background: '#fff', color: DARK, fontSize: '20px', cursor: atMax ? 'not-allowed' : 'pointer' }}>+</button>
                            </div>
                            <div style={{ color: '#6b7280', fontSize: '10px', marginTop: '6px' }}>₱{visitor.rate.toLocaleString()} each, one visit</div>
                          </div>
                        );
                      })}
                      <div style={{ gridColumn: '1 / -1', background: LIGHT, color: '#355a42', borderRadius: '8px', padding: '10px 12px', fontSize: '12px' }}>
                        {pricing?.dayVisitorCharge > 0
                          ? <>Day visitors: <strong>₱{pricing.dayVisitorCharge.toLocaleString()}</strong>, added to your total. Visitors leave by {form.dayVisitorPeriod === 'night' ? NIGHTTOUR_TIME_SLOT.checkOut : DAYTOUR_TIME_SLOT.checkOut}.</>
                          : 'Add at least one visitor, or untick the box.'}
                      </div>
                    </div>
                  )}
                </section>
              )}
              {guestCountViolation && (
                <div role="alert" style={{ marginTop: '14px', background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '8px', padding: '12px 14px', fontSize: '12px', lineHeight: 1.5, color: '#9a3412' }}>
                  <strong>This room is too small for {groupSize} guests.</strong> {roomCapacity?.label && roomCapacity.label !== 'Selected room' ? `${roomCapacity.label} rooms take` : 'It takes'} up to {roomCapacity?.maxGuests ?? baseCapacity} guest{(roomCapacity?.maxGuests ?? baseCapacity) === 1 ? '' : 's'}{maxExtraGuests > 0 ? ` (${maxExtraGuests} more than the base ${baseCapacity})` : ''}. Pick one of the rooms below that fits your group.
                </div>
              )}
              {/* The room was chosen in step 3, so other rooms only show here when
                  the guest count changed and this room no longer fits. */}
              {groupSize > 0 && guestCountViolation && (
                <section aria-labelledby="room-suggestions-title" style={{ marginTop: '16px', border: '1px solid #d8e7db', background: '#f7fbf7', borderRadius: '12px', padding: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <div>
                      <h3 id="room-suggestions-title" style={{ margin: 0, fontSize: '13px', color: DARK }}>Rooms that fit your group of {groupSize}</h3>
                      <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#4b6352' }}>
                        {guestCountViolation ? 'Choose a room below to continue with this group size.' : 'Compare rooms before you continue; your entered booking details will be kept.'}
                      </p>
                    </div>
                    {roomSuggestionsLoading && <span style={{ fontSize: '11px', color: '#4b6352' }}>Finding rooms...</span>}
                  </div>
                  {suggestedRooms.length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginTop: '12px' }}>
                      {suggestedRooms.map(suggestedRoom => {
                        const capacity = getRoomCapacityPolicy(suggestedRoom);
                        const details = getRoomComparisonDetails(suggestedRoom);
                        return (
                          <article key={suggestedRoom.id} style={{ background: '#fff', border: '1px solid #d8e7db', borderRadius: '10px', padding: '12px', minWidth: 0 }}>
                            <strong style={{ display: 'block', color: DARK, fontSize: '13px' }}>{suggestedRoom.roomNumber || suggestedRoom.name || suggestedRoom.type}</strong>
                            {suggestedRoom.suggestedKind && <span style={{ display: 'block', marginTop: '3px', color: DARK, fontSize: '11px', fontWeight: 600 }}>{suggestedRoom.suggestedKind}</span>}
                            <span style={{ display: 'block', marginTop: '3px', color: '#52725b', fontSize: '11px' }}>{describeRoomCapacity(capacity) || `Up to ${capacity?.maxGuests} guests`}{suggestedRoom.suggestedPrice < Number.MAX_SAFE_INTEGER ? ` · ₱${suggestedRoom.suggestedPrice.toLocaleString()} for your group` : ''}</span>
                            <div style={{ marginTop: '10px', fontSize: '11px', color: '#374151', lineHeight: 1.5 }}>
                              <div><strong>Layout:</strong> {details.layout}</div>
                              <div><strong>Comfort:</strong> {details.comfort}</div>
                              <div><strong>Amenities:</strong> {details.amenities.slice(0, 3).join(', ')}</div>
                            </div>
                            <button type="button" onClick={() => switchToRoom(suggestedRoom)} style={{ marginTop: '12px', width: '100%', border: 0, background: DARK, color: '#d4f550', borderRadius: '8px', padding: '9px', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}>
                              Switch to this room
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  ) : !roomSuggestionsLoading && (
                    <p style={{ margin: '12px 0 0', fontSize: '11px', color: '#4b6352' }}>No other currently available room matches this guest mix. Please contact the resort for help.</p>
                  )}
                  {otherRoomKinds.length > 0 && (
                    <div style={{ marginTop: '12px', fontSize: '11px', color: '#4b6352', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                      <span>Also fits your group:</span>
                      {otherRoomKinds.map(other => (
                        <button key={other.id} type="button" onClick={() => switchToRoom(other)}
                          style={{ border: '1px solid #d8e7db', background: '#fff', color: DARK, borderRadius: '999px', padding: '5px 10px', fontSize: '11px', cursor: 'pointer' }}>
                          {other.suggestedKind || 'Room'} · {other.roomNumber || other.name}{other.suggestedPrice < Number.MAX_SAFE_INTEGER ? ` · ₱${other.suggestedPrice.toLocaleString()}` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
              {form.checkIn && form.checkOut && nights > 0 && (
                <div style={{ marginTop: '14px' }}>
                  <OccupancyBadge startDate={form.checkIn} endDate={form.checkOut} />
                </div>
              )}

              {extraRoomIds.length > 0 && (
                <div style={{ marginTop: 14, border: '1px solid #dfe7da', borderRadius: 12, padding: 14, background: '#f7faf5' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13, color: DARK }}>Your {extraRoomIds.length + 1} rooms</strong>
                    <button type="button" onClick={backToRoomChoice} style={{ border: 0, background: 'transparent', color: DARK, textDecoration: 'underline', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit' }}>Change rooms</button>
                  </div>
                  {!roomsLoaded || !room ? (
                    <div style={{ fontSize: 12, color: '#6b7280', marginTop: 6 }}>Loading your rooms…</div>
                  ) : roomSplit ? (
                    <div style={{ display: 'grid', gap: 4, marginTop: 8, fontSize: 12.5, color: '#374151' }}>
                      {[{ roomNumber: room.roomNumber, adults: mainAdults, children: mainChildren, price: totalAmount }, ...extraRooms].map(item => (
                        <div key={item.roomNumber} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                          <span>Room {item.roomNumber} · {item.adults} adult{item.adults === 1 ? '' : 's'}{item.children ? `, ${item.children} child${item.children === 1 ? '' : 'ren'}` : ''}</span>
                          <span style={{ fontWeight: 600 }}>₱{Number(item.price || 0).toLocaleString()}</span>
                        </div>
                      ))}
                      <div style={{ fontSize: 11.5, color: '#6b7280', marginTop: 2 }}>We split your group between the rooms the cheapest way. The cottage stays with the first room.</div>
                    </div>
                  ) : (
                    <div role="alert" style={{ fontSize: 12.5, color: '#b91c1c', marginTop: 6 }}>{splitProblem}</div>
                  )}
                </div>
              )}
              {seniorPwdInGroup && (
              <fieldset id="senior-pwd-group" style={{ marginTop: '14px', border: `1px solid ${seniorPwdShownError ? '#fca5a5' : '#e5e7eb'}`, borderRadius: '10px', padding: '12px 14px' }}>
                <legend style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '0 4px' }}>Senior citizens or PWDs in your group</legend>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                  {[['senior', 'Senior citizens (60+)'], ['pwd', 'Persons with disability (PWD)']].map(([key, label]) => (
                    <div key={key} style={{ display: 'grid', alignContent: 'start', gap: '7px', fontSize: '12px', color: '#374151' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <input type="checkbox" checked={seniorPwdSelected[key]} onChange={e => {
                          const selected = e.target.checked;
                          setSeniorPwdSelected(current => ({ ...current, [key]: selected }));
                          if (selected) setSeniorPwd(current => ({ ...current, [key]: '1' }));
                          else setSeniorPwd(current => ({ ...current, [key]: '' }));
                        }} style={{ accentColor: ACCENT }} />
                        {label}
                      </label>
                      {seniorPwdSelected[key] && (
                        <input aria-label={`Number of ${key === 'senior' ? 'senior citizens' : 'PWDs'}`} type="number" min="1" max={seniorPwdGroup} step="1" inputMode="numeric" value={seniorPwd[key]}
                          onChange={e => setSeniorPwd(current => ({ ...current, [key]: e.target.value }))}
                          style={{ border: '1px solid #e5e7eb', borderRadius: '10px', padding: '9px 12px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none' }} />
                      )}
                    </div>
                  ))}
                </div>
                {seniorPwdShownError
                  ? <div role="alert" style={{ fontSize: '11.5px', color: '#b91c1c', marginTop: '8px' }}>{seniorPwdShownError}</div>
                  : seniorPwdCount === 0 ? <div style={{ fontSize: '11.5px', color: '#6b7280', marginTop: '8px' }}>Tick who is in your group and enter how many.</div>
                  : seniorPwdCount > 0 && <div style={{ fontSize: '11.5px', color: '#6b7280', marginTop: '8px', lineHeight: 1.6 }}>Bring their senior citizen or PWD ID. The 20% discount and VAT exemption on each qualified guest's share are applied at the front desk after the ID is checked.</div>}
                <button type="button" onClick={removeSeniorPwd} style={{ marginTop: '8px', padding: 0, border: 0, background: 'transparent', color: '#6b7280', fontSize: '11.5px', textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}>
                  No senior or PWD in our group
                </button>
              </fieldset>
              )}
              {needsStepFree && room && roomHasStairs(decorateRoom(room, 0)) && (
                <section role="note" aria-label="Rooms without stairs" style={{ marginTop: '12px', border: '1px solid #fcd34d', background: '#fffbeb', borderRadius: '12px', padding: '12px 14px' }}>
                  <div style={{ fontSize: '12.5px', color: '#78350f', lineHeight: 1.55 }}>
                    <strong>{room.roomNumber || 'This room'} is on the second floor (stairs).</strong> For senior citizens, PWDs or guests who find stairs hard, we recommend a ground-floor room{suggestedRooms.length ? ':' : '. Contact the resort and we will help you find one.'}
                  </div>
                  {suggestedRooms.length > 0 && (
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                      {suggestedRooms.map(option => (
                        <button key={option.id} type="button" onClick={() => switchToRoom(option)}
                          style={{ border: '1px solid #d8e7db', background: '#fff', color: DARK, borderRadius: '8px', padding: '8px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
                          Switch to {option.roomNumber || option.name}{option.suggestedPrice < Number.MAX_SAFE_INTEGER ? ` · ₱${option.suggestedPrice.toLocaleString()}` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  <div style={{ fontSize: '11px', color: '#92400e', marginTop: '8px' }}>You can still keep this room if the stairs are not a problem.</div>
                </section>
              )}
              <div style={{ marginTop: '14px' }}>
                <label style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Special Requests</label>
                <textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}
                  placeholder="Any special requests or notes..."
                  rows={3}
                  style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box', resize: 'vertical' }} />
              </div>
              <div style={{ marginTop: '14px' }}>
                <label htmlFor="referral-source" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>How did you hear about us?</label>
                <select id="referral-source" value={form.referralSource || ''} onChange={e => setForm(previous => ({ ...previous, referralSource: e.target.value }))}
                  style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box', background: '#fff' }}>
                  <option value="">Choose one (optional)</option>
                  {REFERRAL_SOURCES.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}
                </select>
              </div>
              <div style={{ marginTop: '14px' }}>
                <label htmlFor="cottage-selection" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Optional Cottage
                </label>
                <select id="cottage-selection" value={form.cottageId} onChange={e => {
                  // The option value is only the cottage id; the server looks up the price.
                  const cottageId = e.target.value;
                  setForm(previous => ({ ...previous, cottageId }));
                }}
                  style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }}>
                  {COTTAGE_OPTIONS.map(option => {
                    const entry = option.id ? cottageAvailability?.[option.id] : null;
                    const soldOut = Boolean(entry && entry.left !== null && entry.left <= 0);
                    return (
                      <option key={option.id || 'none'} value={option.id} disabled={soldOut}>
                        {option.id
                          ? `${option.label} · ₱${option.price.toLocaleString()}${soldOut ? ' — fully booked' : ''}`
                          : option.label}
                      </option>
                    );
                  })}
                </select>
                {(() => {
                  const chosen = COTTAGE_OPTIONS.find(option => option.id && option.id === form.cottageId);
                  return chosen?.image ? (
                    <img src={optimizeImage(chosen.image, IMAGE_WIDTHS.thumb)} alt={`${cottageName(chosen)} cottage`} loading="lazy"
                      onError={e => { e.currentTarget.style.display = 'none'; }}
                      style={{ display: 'block', width: '100%', maxWidth: 320, aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: 10, marginTop: 8 }} />
                  ) : null;
                })()}
                {isTourBooking && (
                  <div style={{ fontSize: '10px', color: '#6b7280', marginTop: '5px' }}>
                    Room not required? <a href="/book-cottage" style={{ color: DARK, fontWeight: 600 }}>Make a cottage-only booking</a> for your tour.
                  </div>
                )}
              </div>
            </div>

            {/* Guest Info */}
            <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e5e7eb', padding: '24px', marginBottom: '16px' }}>
              <div style={{ fontWeight: '600', fontSize: '14px', color: '#111', marginBottom: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ width: '24px', height: '24px', background: DARK, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#d4f550', fontWeight: '700' }}>2</span>
                Guest Information
              </div>
              <div className="responsive-grid-2" style={{ gap: '14px' }}>
                {[
                  { label: 'First Name', key: 'firstName', placeholder: 'Juan', type: 'text', required: true },
                  { label: 'Last Name', key: 'lastName', placeholder: 'dela Cruz', type: 'text', required: true },
                  { label: 'Phone Number', key: 'phone', placeholder: '09XX XXX XXXX', type: 'tel', required: form.preferredContactMethod === 'Phone' },
                  { label: 'Email Address', key: 'email', placeholder: 'juan@email.com', type: 'email', required: form.preferredContactMethod === 'Email' },
                  { label: 'Address', key: 'address', placeholder: 'City, Province', type: 'text', required: false },
                ].map(f => (
                  <div key={f.key}>
                    <label style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{f.label}{f.required && <RequiredMark />}</label>
                    <input id={f.key} name={f.key} required={f.required} type={f.type} value={form[f.key]}
                      maxLength={['firstName', 'lastName'].includes(f.key) ? 35 : f.key === 'phone' ? 11 : undefined}
                      inputMode={f.key === 'phone' ? 'numeric' : undefined}
                      autoComplete={f.key === 'firstName' ? 'given-name' : f.key === 'lastName' ? 'family-name' : f.key === 'phone' ? 'tel' : f.key === 'email' ? 'email' : f.key === 'address' ? 'street-address' : undefined}
                      pattern={f.key === 'phone' ? '09[0-9]{9}' : undefined}
                      aria-invalid={Boolean(fieldErrors[f.key])}
                      onChange={['firstName', 'lastName', 'phone'].includes(f.key) ? handleGuestFieldChange : f.key === 'email' ? handleEmailChange : e => setForm(previous => ({ ...previous, [f.key]: e.target.value }))}
                      onBlur={['firstName', 'lastName', 'phone', 'email'].includes(f.key) ? handleGuestFieldBlur : undefined}
                      placeholder={f.placeholder}
                      style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }} />
                    {['firstName', 'lastName'].includes(f.key) && (
                      <div role={fieldErrors[f.key] ? 'alert' : undefined} style={{ color: fieldErrors[f.key] ? '#b91c1c' : '#9ca3af', fontSize: '10px', marginTop: '5px' }}>
                        {fieldErrors[f.key] || 'Use 2-35 letters, spaces, hyphens, or apostrophes.'}
                      </div>
                    )}
                    {f.key !== 'firstName' && f.key !== 'lastName' && fieldErrors[f.key] && <div role="alert" style={{ color: '#b91c1c', fontSize: '11px', marginTop: '5px' }}>{fieldErrors[f.key]}</div>}
                  </div>
                ))}
                <div>
                  <label htmlFor="preferredContactMethod" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Preferred Contact Method<RequiredMark /></label>
                  <select id="preferredContactMethod" name="preferredContactMethod" required value={form.preferredContactMethod}
                    aria-invalid={Boolean(fieldErrors.preferredContactMethod)}
                    onChange={e => changeContactMethod(e.target.value)}
                    style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box', background: '#fff' }}>
                    <option value="">Select contact method</option>
                    {PREFERRED_CONTACT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
                  </select>
                  {fieldErrors.preferredContactMethod && <div role="alert" style={{ color: '#b91c1c', fontSize: '11px', marginTop: '5px' }}>{fieldErrors.preferredContactMethod}</div>}
                  {/* Email / Phone reuse what the guest typed above; Facebook needs a link. */}
                  {['Email', 'Phone'].includes(form.preferredContactMethod) && (() => {
                    const value = form.preferredContactMethod === 'Email' ? form.email.trim() : form.phone.trim();
                    return (
                      <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px', background: LIGHT, color: '#355a42', borderRadius: '8px', padding: '9px 12px', fontSize: '12px' }}>
                        <i className={`ti ${form.preferredContactMethod === 'Email' ? 'ti-mail' : 'ti-phone'}`} aria-hidden="true" style={{ fontSize: '15px' }} />
                        {value
                          ? <span>We'll contact you at <strong style={{ overflowWrap: 'anywhere' }}>{value}</strong></span>
                          : <span>Enter your {form.preferredContactMethod === 'Email' ? 'email address' : 'phone number'} above.</span>}
                      </div>
                    );
                  })()}
                  {form.preferredContactMethod === FACEBOOK_CONTACT_METHOD && (
                    <div style={{ marginTop: '8px' }}>
                      <label htmlFor="contactLink" style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px' }}>Facebook profile link<RequiredMark /></label>
                      <input id="contactLink" name="contactLink" type="url" required maxLength={200} value={form.contactLink}
                        onChange={e => setForm(previous => ({ ...previous, contactLink: e.target.value }))}
                        placeholder="https://www.facebook.com/your.name"
                        style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '11px 14px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", outline: 'none', boxSizing: 'border-box' }} />
                      <div style={{ color: form.contactLink && getContactLinkError(form.preferredContactMethod, form.contactLink) ? '#b91c1c' : '#9ca3af', fontSize: '10px', marginTop: '5px' }}>
                        {form.contactLink && getContactLinkError(form.preferredContactMethod, form.contactLink)
                          ? getContactLinkError(form.preferredContactMethod, form.contactLink)
                          : 'Open your Facebook profile, copy the link from the address bar and paste it here.'}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              {savedProfile && (
                <div style={{ marginTop: '16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', background: LIGHT, color: '#355a42', borderRadius: '999px', padding: '9px 13px', fontSize: '11px' }}>
                  <span>Welcome back, {savedProfile.guestName || 'guest'}!</span>
                  <button type="button" onClick={clearSavedProfile} style={{ border: 0, background: 'transparent', padding: 0, color: DARK, font: 'inherit', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>Not you? Forget my details</button>
                </div>
              )}

              {/* Honeypot field — invisible to real guests (off-screen, no
                  tab focus). Basic bots that auto-fill every input on a
                  form will populate this; the API rejects the submission
                  when it sees a value here. Real guests never notice it. */}
              <div style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px', overflow: 'hidden' }} aria-hidden="true">
                <label htmlFor="website">Leave this field blank</label>
                <input
                  type="text"
                  id="website"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={form.website}
                  onChange={e => setForm({ ...form, website: e.target.value })}
                />
              </div>

            </div>

            </>
            )}
            {formStep === 1 && (
            <>
            {/* Payment Method */}
            <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e5e7eb', padding: '24px', marginBottom: '20px' }}>
              <div style={{ fontWeight: '600', fontSize: '14px', color: '#111', marginBottom: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ width: '24px', height: '24px', background: DARK, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#d4f550', fontWeight: '700' }}>3</span>
                Payment Method
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
                <button type="button" onClick={() => setForm({ ...form, paymentMethod: 'online' })}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '14px 16px', borderRadius: '10px',
                    border: form.paymentMethod === 'online' ? `2px solid ${ACCENT}` : '1px solid #e5e7eb',
                    background: form.paymentMethod === 'online' ? LIGHT : '#fff',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                    fontFamily: "'Poppins', sans-serif", color: '#111', textAlign: 'left',
                  }}>
                  <span style={{ display: 'flex', alignItems: 'center' }}>
                    <IconCard />
                    Pay Online — Card, GCash, Maya, or GrabPay
                  </span>
                  {form.paymentMethod === 'online' && <IconCheck size={16} color={ACCENT} />}
                </button>

              </div>

              {canRequestDiscount && (
                <div style={{ border: `1px solid ${discountActive ? ACCENT : '#e5e7eb'}`, borderRadius: '12px', padding: '14px', marginBottom: '14px' }}>
                  <label style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={wantsDiscountReview} onChange={e => setWantsDiscountReview(e.target.checked)} style={{ marginTop: '3px', accentColor: ACCENT }} />
                    <span>Request the Senior / PWD discount
                      <span style={{ display: 'block', fontWeight: 400, fontSize: '12px', color: '#6b7280', lineHeight: 1.6 }}>Send your ID now. Nothing is charged yet: your room is held while staff check it, then you receive the result and a payment link for the discounted price, in full or the {depositPercentage}% deposit (you choose below).</span>
                    </span>
                  </label>
                  {discountActive && (
                    <div style={{ marginTop: '12px' }}>
                      {availableDiscountKinds.length > 1 && (
                        <label style={{ display: 'grid', gap: '5px', marginBottom: '10px', fontSize: '12px', fontWeight: 600, color: '#374151' }}>
                          Choose the ID for your one booking discount
                          <select value={effectiveDiscountKind} onChange={e => { setSelectedDiscountKind(e.target.value); setDiscountEntries([]); }}
                            style={{ border: '1px solid #e5e7eb', borderRadius: '10px', padding: '9px 12px', fontSize: '13px', fontFamily: "'Poppins', sans-serif" }}>
                            {availableDiscountKinds.map(kind => <option key={kind} value={kind}>{kind === 'senior' ? 'Senior citizen' : 'PWD'}</option>)}
                          </select>
                        </label>
                      )}
                      <DiscountIdForm kinds={discountKinds} entries={discountEntries} onChange={setDiscountEntries} today={today} showAll={showDiscountErrors} colors={{ line: '#e5e7eb' }} />
                      <p style={{ margin: '10px 0 0', fontSize: '11.5px', color: '#6b7280', lineHeight: 1.6 }}>Submit one ID for one qualified guest. Only one discount is applied per booking. Staff can view the ID photo to check it, and it is deleted after their decision. Please bring the same ID when you arrive.</p>
                    </div>
                  )}
                </div>
              )}

              {form.paymentMethod === 'online' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', marginBottom: '12px' }}>
                    {[
                      { value: 'full', label: 'Pay in full', amount: grandTotal },
                      { value: 'deposit', label: `${depositPercentage}% deposit`, amount: grandTotal > 0 ? getOnlinePaymentAmount(grandTotal, 'deposit') : 0 },
                    ].map(option => (
                      <button key={option.value} type="button" onClick={() => setSelectedPaymentChoice(option.value)}
                        style={{
                          display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px',
                          padding: '12px 14px', borderRadius: '10px', textAlign: 'left',
                          border: paymentChoice === option.value ? `2px solid ${ACCENT}` : '1px solid #e5e7eb',
                          background: paymentChoice === option.value ? LIGHT : '#fff',
                          color: '#111', cursor: 'pointer', fontFamily: "'Poppins', sans-serif",
                        }}>
                        <span style={{ fontSize: '12px', fontWeight: '600' }}>{option.label}</span>
                        {discountActive
                          ? <span style={{ fontSize: '11.5px', color: '#6b7280' }}>{option.value === 'full' ? 'Of the discounted price' : 'Rest paid at the resort'}</span>
                          : <span style={{ fontSize: '14px', fontWeight: '700' }}>₱{option.amount.toLocaleString()}</span>}
                      </button>
                    ))}
                  </div>
                  {discountActive ? (
                  <div style={{ background: LIGHT, borderRadius: '12px', padding: '16px', fontSize: '12px', color: '#374151', lineHeight: '1.6' }}>
                    Nothing is charged now. After staff check your ID, you get a link to pay {paymentChoice === 'deposit' ? <>the <strong>{depositPercentage}% deposit</strong> of the discounted price. The rest is paid at the resort.</> : <>the <strong>discounted price in full</strong>.</>}
                  </div>
                  ) : (
                  <div style={{ background: LIGHT, borderRadius: '12px', padding: '16px', fontSize: '12px', color: '#374151', lineHeight: '1.6' }}>
                    You'll be redirected to PayMongo to pay <strong>₱{onlinePaymentAmount.toLocaleString()}</strong> now.
                    {' '}Reservation total: <strong>₱{grandTotal.toLocaleString()}</strong>{extraRooms.length ? ` for ${extraRooms.length + 1} rooms` : ''}.
                    {paymentChoice === 'deposit' && <> The remaining balance must be paid before checkout, in cash or by QR at the resort.</>}
                    {' '}Card, GCash, Maya, and GrabPay payments are processed securely by PayMongo.
                  </div>
                  )}
                </>
              )}

              <div role="note" style={{ marginTop: '12px', display: 'flex', gap: '10px', alignItems: 'flex-start', background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412', borderRadius: '10px', padding: '12px 14px', fontSize: '12px', lineHeight: 1.6 }}>
                <i className="ti ti-info-circle" aria-hidden="true" style={{ fontSize: '17px', marginTop: '1px' }} />
                <span>
                  <strong>Paying at the resort?</strong> Only cash or QR (GCash / QR Ph) is accepted.
                </span>
              </div>

              <p style={{ margin: '12px 0 0', color: '#355a42', fontSize: '12px', lineHeight: 1.6 }}>{RECEIPT_NOTICE}</p>

              {previewMode && (
                <div style={{ marginTop: '14px', border: '1px dashed #d1d5db', borderRadius: '12px', padding: '18px', background: '#fafafa' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                    <span style={{ background: '#fef3c7', color: '#92400e', fontSize: '10px', fontWeight: '700', padding: '3px 8px', borderRadius: '999px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Preview Mode
                    </span>
                    <span style={{ fontSize: '11px', color: '#6b7280' }}>
                      /api/create-checkout-session isn't reachable — this is a visual mockup only, nothing here is submitted anywhere.
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
                    {WALLETS.map(w => (
                      <button key={w.id} type="button" onClick={() => setPreviewMethod(w.id)}
                        style={{
                          padding: '8px 14px', borderRadius: '8px',
                          border: previewMethod === w.id ? `2px solid ${ACCENT}` : '1px solid #e5e7eb',
                          background: previewMethod === w.id ? '#fff' : '#f3f4f6',
                          fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: "'Poppins', sans-serif", color: '#111',
                        }}>
                        {w.label}
                      </button>
                    ))}
                    <button type="button" onClick={() => setPreviewMethod('card')}
                      style={{
                        padding: '8px 14px', borderRadius: '8px',
                        border: previewMethod === 'card' ? `2px solid ${ACCENT}` : '1px solid #e5e7eb',
                        background: previewMethod === 'card' ? '#fff' : '#f3f4f6',
                        fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: "'Poppins', sans-serif", color: '#111',
                      }}>
                      Card
                    </button>
                  </div>

                  {previewMethod !== 'card' ? (
                    <div style={{ textAlign: 'center' }}>
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=PREVIEW-${previewMethod.toUpperCase()}-${previewReservationRef}`}
                        alt={`${previewMethod} QR placeholder`}
                        style={{ borderRadius: '10px', border: '4px solid #fff', boxShadow: '0 4px 14px rgba(0,0,0,0.08)', marginBottom: '10px' }}
                      />
                      <div style={{ fontSize: '12px', color: '#6b7280' }}>
                        Placeholder {WALLETS.find(w => w.id === previewMethod)?.label} QR — the real checkout
                        page generates this live with your actual PayMongo account details.
                      </div>
                    </div>
                  ) : (
                    <div style={{ maxWidth: '320px', margin: '0 auto' }}>
                      <label style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px' }}>Card Number</label>
                      <input disabled placeholder="4242 4242 4242 4242"
                        style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '10px 12px', fontSize: '13px', marginBottom: '10px', fontFamily: "'Poppins', sans-serif", background: '#f9fafb', boxSizing: 'border-box' }} />
                      <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
                        <div style={{ flex: 1 }}>
                          <label style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px' }}>Expiry</label>
                          <input disabled placeholder="MM/YY"
                            style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '10px 12px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", background: '#f9fafb', boxSizing: 'border-box' }} />
                        </div>
                        <div style={{ flex: 1 }}>
                          <label style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px' }}>CVV</label>
                          <input disabled placeholder="123"
                            style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '10px 12px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", background: '#f9fafb', boxSizing: 'border-box' }} />
                        </div>
                      </div>
                      <label style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', display: 'block', marginBottom: '6px' }}>Cardholder Name</label>
                      <input disabled placeholder={guestName || 'Juan dela Cruz'}
                        style={{ width: '100%', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '10px 12px', fontSize: '13px', fontFamily: "'Poppins', sans-serif", background: '#f9fafb', boxSizing: 'border-box' }} />
                      <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '8px' }}>
                        Fields are disabled — real card entry happens on PayMongo's hosted page, never on your own site.
                      </div>
                    </div>
                  )}

                  <button type="button" onClick={handleSimulatePreviewPayment}
                    style={{ width: '100%', marginTop: '18px', background: DARK, color: '#d4f550', border: 'none', borderRadius: '10px', padding: '12px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
                    Simulate Successful Payment (preview only)
                  </button>
                </div>
              )}

              {errorMsg && (
                <div style={{ marginTop: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '12px 14px', fontSize: '12px', color: '#b91c1c' }}>
                  {errorMsg}
                </div>
              )}
            </div>

            {/* Terms gate: the guest must scroll through the agreement before accepting it. */}
            <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e5e7eb', padding: '24px', marginBottom: '20px' }}>
              <div style={{ fontWeight: '600', fontSize: '14px', color: '#111', marginBottom: '12px' }}>Terms and Agreement</div>
              <div
                onScroll={event => {
                  const element = event.currentTarget;
                  if (element.scrollTop + element.clientHeight >= element.scrollHeight - 8) setTermsRead(true);
                }}
                style={{ height: '170px', overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '14px', color: '#4b5563', fontSize: '12px', lineHeight: '1.7', background: '#fafafa' }}
              >
                <p style={{ marginTop: 0 }}><strong>1. Reservation details.</strong> The guest confirms that the information supplied in this booking is accurate and complete. The reservation is subject to room availability and resort confirmation.</p>
                <p><strong>2. Check-in and check-out.</strong> Your check-in and check-out times are the ones chosen above (day tour 8:00 AM–5:00 PM, night tour 5:00 PM–10:00 PM, or your selected overnight time). Valid identification may be requested at check-in, and staying past check-out may incur a late check-out charge.</p>
                <p><strong>3. Payment.</strong> Online payments are processed securely by our payment provider. Pay the selected full amount or deposit through the hosted checkout.</p>
                <p><strong>4. Cancellation.</strong> Cancellation fees, date changes and refunds follow the resort&apos;s <a href="/cancellation-policy" target="_blank" rel="noreferrer" style={{ color: ACCENT, fontWeight: 600 }}>Cancellation &amp; Refund Policy</a>: no penalty 30 days or more before arrival, 50% of the total less than 30 days before, and the full charge less than 7 days before or on arrival.</p>
                <p><strong>5. Guest conduct.</strong> Guests agree to follow resort rules, respect other guests, and accept responsibility for damage or loss caused by their party.</p>
                <p><strong>6. Privacy and information use.</strong> The resort collects the information provided in this form, including your name, contact details, address, stay dates, guest count, and requests, to process your reservation, communicate about your stay, provide support, and meet operational or legal requirements. We do not sell this information.</p>
                <p><strong>7. Payment privacy.</strong> Card and e-wallet payment details are entered and processed through the secure payment provider&apos;s hosted checkout. The resort does not store your full card number, security code, or e-wallet credentials. We may receive payment status, transaction references, and limited payment details needed to confirm and reconcile your booking.</p>
                <p style={{ marginBottom: 0 }}><strong>8. Agreement.</strong> By checking the box below, the guest confirms they have read and agree to these terms, the full <a href="/terms-of-service" target="_blank" rel="noreferrer" style={{ color: ACCENT, fontWeight: 600 }}>Terms of Service</a>, the <a href="/privacy-policy" target="_blank" rel="noreferrer" style={{ color: ACCENT, fontWeight: 600 }}>Privacy Policy</a>, and the resort&apos;s applicable policies.</p>
              </div>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', marginTop: '14px', color: termsRead ? '#374151' : '#9ca3af', fontSize: '12px', lineHeight: '1.5', cursor: termsRead ? 'pointer' : 'not-allowed' }}>
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  disabled={!termsRead}
                  onChange={event => setTermsAccepted(event.target.checked)}
                  style={{ marginTop: '2px', accentColor: ACCENT }}
                />
                <span>{termsRead ? 'I have read and agree to the Terms and Agreement.' : 'Scroll to the end of the agreement to enable acceptance.'}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', marginTop: '10px', color: '#374151', fontSize: '12px', lineHeight: '1.5', cursor: 'pointer' }}>
                <input type="checkbox" checked={rememberDetails} onChange={event => setRememberDetails(event.target.checked)} style={{ marginTop: '2px', accentColor: ACCENT }} />
                <span>Remember my details on this device so the form fills in next time. <span style={{ color: '#9ca3af' }}>Leave this off on shared or public computers.</span></span>
              </label>
            </div>

            {errorMsg && (
              <div role="alert" style={{ marginBottom: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '12px 14px', fontSize: '12px', color: '#b91c1c' }}>
                {errorMsg}
              </div>
            )}
            <button type="submit" disabled={submitting || bookingBlocked || !termsAccepted || !resortAvailable || availabilityLoading || Boolean(availabilityError) || Boolean(guestCountViolation)}
              style={{ width: '100%', background: DARK, color: '#d4f550', border: 'none', borderRadius: '14px', padding: '16px', fontSize: '15px', fontWeight: '700', cursor: submitting || bookingBlocked || !termsAccepted || !resortAvailable || availabilityLoading || availabilityError || guestCountViolation ? 'not-allowed' : 'pointer', fontFamily: "'Poppins', sans-serif", opacity: submitting || bookingBlocked || !termsAccepted || !resortAvailable || availabilityLoading || availabilityError || guestCountViolation ? 0.7 : 1 }}>
              {availabilityLoading ? 'Checking resort status…' : availabilityError ? 'Booking status unavailable' : roomTaken ? 'Room not free on these dates' : capacityProblem ? 'Resort full on these dates' : !resortAvailable ? 'Reservations temporarily closed' : submitting ? (discountActive ? 'Sending your ID…' : 'Redirecting to payment...') : guestCountViolation ? 'Choose a room that fits your group' : !termsAccepted ? 'Accept terms to continue' : discountActive ? 'Submit ID for review' : 'Continue to Payment →'}
            </button>
            </>
            )}
            {formStep < 1 && (
              <>
                {formStep === 0 && !errorMsg && (!datesValid || tourCutoffError || guestCountViolation) && (
                  <div role="alert" style={{ marginBottom: '12px', color: '#b91c1c', fontSize: '12px' }}>{!datesValid ? 'Choose valid dates for your stay.' : tourCutoffError || guestCountViolation}</div>
                )}
                {errorMsg && (
                  <div role="alert" style={{ marginBottom: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '12px 14px', fontSize: '12px', color: '#b91c1c' }}>
                    {errorMsg}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => (formStep === 0 ? backToRoomChoice() : goToFormStep(formStep - 1))}
                    style={{ background: '#fff', color: DARK, border: '1px solid #d1d5db', borderRadius: '14px', padding: '14px 20px', fontSize: '14px', fontWeight: '600', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
                    ← Back
                  </button>
                  <button type="button" onClick={nextFormStep}
                    style={{ flex: '1 1 220px', background: DARK, color: '#d4f550', border: 'none', borderRadius: '14px', padding: '16px', fontSize: '15px', fontWeight: '700', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>
                    Next: review & pay →
                  </button>
                </div>
              </>
            )}
          </form>
        </div>

        {/* Room Summary */}
        <aside>
          <div className="sticky-summary" style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e5e7eb', overflow: 'hidden', position: 'sticky', top: '24px' }}>
            {extraRoomDocs.length > 0 ? (
              // Several rooms: a picture of each one, with its name.
              <div style={{ height: '180px', display: 'grid', gridTemplateColumns: `repeat(${Math.min(extraRoomDocs.length + 1, 2)}, 1fr)`, gap: '2px', background: DARK }}>
                {[room, ...extraRoomDocs].slice(0, 4).map((item, i, list) => (
                  <div key={item.id || item.roomNumber} style={{ position: 'relative', overflow: 'hidden', gridColumn: list.length === 3 && i === 0 ? '1 / -1' : undefined }}>
                    <img src={resolveRoomImage(item) || FALLBACK_ROOM_IMAGES[i % FALLBACK_ROOM_IMAGES.length]} alt={`Room ${item.roomNumber}`}
                      onError={event => { event.currentTarget.src = FALLBACK_ROOM_IMAGES[i % FALLBACK_ROOM_IMAGES.length]; }}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    <span style={{ position: 'absolute', left: 6, bottom: 6, background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: '10px', fontWeight: 600, borderRadius: '6px', padding: '2px 7px' }}>Room {item.roomNumber}</span>
                  </div>
                ))}
              </div>
            ) : (
            <div style={{ height: '180px', background: `linear-gradient(135deg, ${DARK}, #2d5a2d)`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <img
                src={resolveRoomImage(room) || FALLBACK_ROOM_IMAGES[0]}
                alt={`Room ${room.roomNumber}`}
                onError={(event) => {
                  event.currentTarget.style.display = 'none';
                  event.currentTarget.nextElementSibling.style.display = 'block';
                }}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <span style={{ display: 'none' }}><IconBed size={56} /></span>
            </div>
            )}
            <div style={{ padding: '20px' }}>
              <div style={{ fontSize: '11px', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>{room.type}</div>
              <div style={{ fontWeight: '700', fontSize: '18px', color: '#111', marginBottom: '8px' }}>
                {extraRoomDocs.length ? [room, ...extraRoomDocs].map(item => `Room ${item.roomNumber}`).join(' + ') : `Room ${room.roomNumber}`}
              </div>
              {(() => {
                const details = decorateRoom(room, 0);
                return (
                  <div style={{ marginBottom: '14px' }}>
                    {details.location && <div style={{ fontSize: '11px', color: ACCENT, fontWeight: 600, marginBottom: '6px' }}>{details.location}</div>}
                    {details.tagline && <p style={{ margin: '0 0 4px', fontSize: '12px', fontStyle: 'italic', color: ACCENT }}>{details.tagline}</p>}
                    <p style={{ margin: 0, fontSize: '12px', lineHeight: 1.65, color: '#4b5563' }}>{details.description}</p>
                    {details.bedNote && <p style={{ margin: '6px 0 0', fontSize: '11px', color: '#6b7280' }}>{details.bedNote}</p>}
                  </div>
                );
              })()}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '16px' }}>
                {(room.amenities || 'AC, TV, WiFi').split(',').map(a => (
                  <span key={a} style={{ background: LIGHT, color: ACCENT, borderRadius: '6px', padding: '3px 8px', fontSize: '10px', fontWeight: '500' }}>
                    {a.trim()}
                  </span>
                ))}
              </div>

              <div style={{ borderTop: '1px solid #f3f4f6', paddingTop: '16px' }}>
                <div style={{ marginBottom: '14px' }}>
                  <label htmlFor="booking-promo-code" style={{ display: 'block', color: '#374151', fontSize: '12px', fontWeight: '600', marginBottom: '7px' }}>Promo Code</label>
                  <div style={{ display: 'flex', gap: '7px' }}>
                    <input id="booking-promo-code" value={promoInput} disabled={Boolean(activePromo)} onChange={event => { setPromoInput(event.target.value.toUpperCase()); setPromoFeedback(null); }}
                      placeholder="Enter code" maxLength={32} style={{ minWidth: 0, flex: 1, border: '1px solid #d1d5db', borderRadius: '7px', padding: '9px 10px', fontSize: '12px', textTransform: 'uppercase' }} />
                    {activePromo ? (
                      <button type="button" onClick={removePromo} style={{ border: '1px solid #d1d5db', background: '#fff', color: '#374151', borderRadius: '7px', padding: '0 11px', fontSize: '11px', cursor: 'pointer' }}>Remove</button>
                    ) : (
                      <button type="button" onClick={applyPromo} disabled={promoChecking || !promoInput.trim() || totalAmount <= 0}
                        style={{ border: 0, background: ACCENT, color: '#fff', borderRadius: '7px', padding: '0 13px', fontSize: '11px', fontWeight: 700, cursor: promoChecking || !promoInput.trim() || totalAmount <= 0 ? 'not-allowed' : 'pointer', opacity: promoChecking || !promoInput.trim() || totalAmount <= 0 ? 0.6 : 1 }}>
                        {promoChecking ? 'Checking…' : 'Apply'}
                      </button>
                    )}
                  </div>
                  {promoFeedback && <div role={promoFeedback.type === 'error' ? 'alert' : 'status'} style={{ marginTop: '7px', color: promoFeedback.type === 'success' ? '#15803d' : '#b91c1c', fontSize: '11px' }}>{promoFeedback.text}</div>}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>Base · ₱{pricing?.baseRate.toLocaleString() || 0} × {nights} {stayUnit}{nights !== 1 ? 's' : ''}</span>
                  <span>₱{((pricing?.baseRate || 0) * nights).toLocaleString()}</span>
                </div>
                {pricing?.extraAdults > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>{pricing.extraAdults} extra adult{pricing.extraAdults !== 1 ? 's' : ''} × ₱{pricing.extraAdultRate.toLocaleString()} × {nights} {stayUnit}{nights !== 1 ? 's' : ''}</span>
                  <span>₱{(pricing.extraAdults * pricing.extraAdultRate * nights).toLocaleString()}</span>
                </div>}
                {pricing?.extraChildren > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>{pricing.extraChildren} extra child{pricing.extraChildren !== 1 ? 'ren' : ''} × ₱{pricing.extraChildRate.toLocaleString()} × {nights} {stayUnit}{nights !== 1 ? 's' : ''}</span>
                  <span>₱{(pricing.extraChildren * pricing.extraChildRate * nights).toLocaleString()}</span>
                </div>}
                {tourExtraGuests > 0 && (
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#374151', margin: '2px 0 10px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={extraGuestMeal} onChange={event => setExtraGuestMeal(event.target.checked)} style={{ marginTop: '2px', accentColor: ACCENT }} />
                    <span>Add a meal for the extra guest{tourExtraGuests !== 1 ? 's' : ''} (₱{EXTRA_GUEST_MEAL_RATE.toLocaleString()} each)</span>
                  </label>
                )}
                {pricing?.extraMealCharge > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>Meal · {pricing.extraMealGuests} extra guest{pricing.extraMealGuests !== 1 ? 's' : ''} × ₱{EXTRA_GUEST_MEAL_RATE.toLocaleString()}</span>
                  <span>₱{pricing.extraMealCharge.toLocaleString()}</span>
                </div>}
                {pricing?.lateArrivalSurcharge > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#9a3412', marginBottom: '8px' }}>
                  <span>Late arrival after 9 PM (10% of room rate)</span>
                  <span>₱{pricing.lateArrivalSurcharge.toLocaleString()}</span>
                </div>}
                {pricing?.seasonalSurcharge ? <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: pricing.seasonalSurcharge > 0 ? '#9a3412' : '#15803d', marginBottom: '8px' }}>
                  <span>{pricing.seasonalSurcharge > 0 ? 'Peak-season rate' : 'Season discount'} · {pricing.seasonalLabel}</span>
                  <span>{pricing.seasonalSurcharge > 0 ? '' : '−'}₱{Math.abs(pricing.seasonalSurcharge).toLocaleString()}</span>
                </div> : null}
                {pricing?.dayVisitorCharge > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>Day visitors</span>
                  <span>₱{pricing.dayVisitorCharge.toLocaleString()}</span>
                </div>}
                {pricing?.cottageFee > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>{getCottageLabel(pricing.cottageId)}</span>
                  <span>₱{pricing.cottageFee.toLocaleString()}</span>
                </div>}
                {activePromo && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#15803d', marginBottom: '8px' }}><span>Discount · {activePromo.code}</span><span>−₱{discountAmount.toLocaleString()}</span></div>}
                {extraRooms.map(item => (
                  <div key={item.roomId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                    <span>Room {item.roomNumber} · {item.adults} adult{item.adults === 1 ? '' : 's'}{item.children ? `, ${item.children} child${item.children === 1 ? '' : 'ren'}` : ''}</span>
                    <span>₱{Number(item.price || 0).toLocaleString()}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                  <span>Subtotal</span><span>₱{totalAmount.toLocaleString()}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', fontWeight: '700', color: '#111', borderTop: '1px solid #f3f4f6', paddingTop: '14px' }}>
                  <span>Total</span>
                  <span style={{ color: ACCENT }}>₱{grandTotal.toLocaleString()}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#6b7280', marginTop: '10px' }}><span>Due today ({depositPercentage}% deposit)</span><span>₱{depositAmount.toLocaleString()}</span></div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '12px', color: '#6b7280', marginTop: '7px' }}><span>Balance due on arrival</span><span>₱{balanceAmount.toLocaleString()}</span></div>
                <div style={{ fontSize: '11px', color: ACCENT, marginTop: '10px', lineHeight: 1.5 }}>
                  ✓ {form.bookingType === 'daytour' ? ROOM_RATE_INCLUDES.daytour : ROOM_RATE_INCLUDES.overnight}.{form.bookingType === 'daytour' ? '' : ` ${EXTRA_PERSON_NOTE}.`}
                </div>
              </div>

              {nights > 0 && (
                <div style={{ background: LIGHT, borderRadius: '10px', padding: '12px', marginTop: '14px', fontSize: '12px', color: ACCENT, textAlign: 'center', fontWeight: '600' }}>
                  {nights} {stayUnit}{nights !== 1 ? 's' : ''} · {singleDay ? form.checkIn : `${form.checkIn} → ${form.checkOut}`}
                </div>
              )}

              <div style={{ marginTop: '16px', fontSize: '11px', color: '#9ca3af', textAlign: 'center', lineHeight: '1.7' }}>
                <IconLock />Secure booking · Free cancellation applies based on policy
              </div>
            </div>
          </div>
        </aside>
        </div>
        )}
      </div>
      <style>{`
        .booking-layout{display:grid;grid-template-columns:minmax(0,8fr) minmax(300px,5fr);gap:24px;align-items:start}
        .booking-layout>*{min-width:0}
        .booking-history-details{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
        .booking-history-details>div{display:grid;gap:4px}
        .booking-history-details span{color:#9ca3af;font-size:10px}
        .booking-history-details strong{color:#374151;font-size:12px;overflow-wrap:anywhere}
        @media(max-width:900px){.booking-layout{grid-template-columns:minmax(0,1fr)}.sticky-summary{position:static!important}}
        @media(max-width:600px){.booking-history-details{grid-template-columns:repeat(2,minmax(0,1fr))}}
      `}</style>
    </div>
  );
}
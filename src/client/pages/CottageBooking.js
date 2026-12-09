import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BRASS, CREAM, FOREST, FOREST_DEEP, LINE, PAPER, SERIF, SANS } from '../components/clientTheme';
import { useResortAvailability } from '../components/ResortAvailabilityContext';
import {
  COTTAGE_OPTIONS, DAYTOUR_TIME_SLOT, NIGHTTOUR_TIME_SLOT, calculateCottageTourPrice, cottageName,
  getResortNow, getSwimmingRate, getTourCutoffError,
} from '../../lib/bookingPricing';
import { NAME_PATTERN } from '../../lib/nameValidation';
import { phoneTypingError } from '../../lib/liveFieldErrors';
import { FACEBOOK_CONTACT_METHOD, PREFERRED_CONTACT_METHODS, getContactDetailsError, getContactFieldErrors } from '../../lib/preferredContactMethods';
import { RESERVATION_DEPOSIT_PERCENTAGE, getOnlinePaymentAmount } from '../../lib/paymentPolicy';
import { createPayMongoCheckout } from '../../lib/paymongo';
import { useCottageCatalog } from '../../lib/useCottageCatalog';
import { IMAGE_WIDTHS, optimizeImage } from '../../lib/imageUrl';
import { Trees } from 'lucide-react';
import NumberField from '../../components/ui/number-field';
import RequiredMark from '../components/RequiredMark';
import { DateField } from '../../components/ui/date-field';
import { closedPeriodMessage, findClosedPeriod } from '../../lib/closedDates';
import { REFERRAL_SOURCES } from '../../lib/referralSources';

// Day tour or night tour with just a cottage — no room needed. Guests pay
// the swimming entrance per person plus the cottage.

const peso = value => `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const addMonthsKey = (dateKey, months) => {
  const [y, m, d] = dateKey.split('-').map(Number);
  const result = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(d, lastDay));
  return result.toISOString().slice(0, 10);
};
// The cottage's photo, or a plain leaf tile when it has none yet.
function CottagePhoto({ cottage }) {
  const [failed, setFailed] = useState(false);
  const box = { width: 104, height: 78, flex: '0 0 auto', borderRadius: 10, overflow: 'hidden', background: '#e7ecdf', display: 'grid', placeItems: 'center' };
  if (!cottage.image || failed) {
    return <span style={box} aria-hidden="true"><Trees size={28} color={FOREST} strokeWidth={1.5} /></span>;
  }
  return (
    <span style={box}>
      <img src={optimizeImage(cottage.image, IMAGE_WIDTHS.thumb)} alt={`${cottageName(cottage)} cottage`} loading="lazy" onError={() => setFailed(true)}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </span>
  );
}

const readLocal = (key, fallback) => { try { const v = window.localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };


export default function CottageBooking() {
  // The admin's current cottage list (Settings → Resort Status → Cottages).
  useCottageCatalog();
  const COTTAGES = COTTAGE_OPTIONS.filter(option => option.id);
  const navigate = useNavigate();
  // Filled in from the booking steps (/book): date, tour time and guests.
  const [query] = useSearchParams();
  const { available: resortOpen, loading: resortLoading, closedDates = [] } = useResortAvailability();
  const today = getResortNow().dateKey;
  const maxDate = addMonthsKey(today, 2);
  const [form, setForm] = useState(() => {
    const profile = readLocal('guest_profile', {}) || {};
    return {
      date: /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') && query.get('date') >= today ? query.get('date') : today,
      tourPeriod: query.get('tour') === 'night' ? 'night' : 'day',
      adults: Math.max(1, Math.min(20, Number(query.get('adults')) || 2)),
      children: Math.max(0, Math.min(20, Number(query.get('children')) || 0)),
      cottageId: '',
      firstName: profile.firstName || '', lastName: profile.lastName || '', phone: profile.phone || '', email: profile.email || '',
      preferredContactMethod: PREFERRED_CONTACT_METHODS.includes(profile.preferredContactMethod) ? profile.preferredContactMethod : '',
      contactLink: profile.contactLink || '', notes: '', referralSource: '', website: '',
    };
  });
  const [paymentChoice, setPaymentChoice] = useState('deposit');
  const [agreed, setAgreed] = useState(false);
  const [availability, setAvailability] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const set = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  // Errors appear beside a field once it has been left (or on Submit).
  const [touched, setTouched] = useState({});
  const touch = key => setTouched(previous => ({ ...previous, [key]: true }));
  const contactErrors = getContactFieldErrors(form);
  const detailErrors = {
    firstName: NAME_PATTERN.test(form.firstName.trim()) ? '' : 'Enter your first name (2-35 letters).',
    lastName: NAME_PATTERN.test(form.lastName.trim()) ? '' : 'Enter your last name (2-35 letters).',
    ...contactErrors,
  };
  const fieldError = key => (touched[key] && detailErrors[key]
    ? <span role="alert" style={{ color: '#b42318', font: `500 11px/1.4 ${SANS}`, textTransform: 'none', letterSpacing: 0 }}>{detailErrors[key]}</span>
    : null);
  const dayClosed = Boolean(getTourCutoffError(form.date, 'day'));
  const nightClosed = Boolean(getTourCutoffError(form.date, 'night'));
  const cutoffError = getTourCutoffError(form.date, form.tourPeriod);
  const guests = Number(form.adults) + Number(form.children);

  // Today's day tour closes at 8 AM: switch to the night tour if it's still open.
  useEffect(() => {
    if (form.tourPeriod === 'day' && dayClosed && !nightClosed) set('tourPeriod', 'night');
  }, [form.tourPeriod, dayClosed, nightClosed]);

  useEffect(() => {
    if (!form.date) return undefined;
    let active = true;
    setAvailability(null);
    fetch(`/api/cottage-availability?date=${encodeURIComponent(form.date)}&tourPeriod=${form.tourPeriod}`)
      .then(response => (response.ok ? response.json() : null))
      .then(result => { if (active) setAvailability(result?.availability || {}); })
      .catch(() => { if (active) setAvailability({}); });
    return () => { active = false; };
  }, [form.date, form.tourPeriod]);

  // Closed dates (set by the resort) and the resort's guest limit, shown
  // here instead of after the guest has filled in everything.
  const closedPeriod = form.date ? findClosedPeriod(closedDates, form.date, form.date) : null;
  const [capacityProblem, setCapacityProblem] = useState(null);
  useEffect(() => {
    setCapacityProblem(null);
    if (!form.date || !guests || closedPeriod) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      fetch(`/api/room-availability?${new URLSearchParams({ startDate: form.date, endDate: form.date, guests: String(guests), stay: form.tourPeriod })}`)
        .then(response => (response.ok ? response.json() : null))
        .then(data => { if (active && data) setCapacityProblem(data.resortFull || data.capacityProblem || null); })
        .catch(() => {});
    }, 400);
    return () => { active = false; clearTimeout(timer); };
  }, [form.date, form.tourPeriod, guests, Boolean(closedPeriod)]); // eslint-disable-line react-hooks/exhaustive-deps

  // The picked cottage can stop fitting when the date, tour or group changes:
  // let go of it so the guest picks again, instead of failing at payment.
  useEffect(() => {
    if (!form.cottageId) return;
    const entry = availability?.[form.cottageId];
    const soldOut = entry && entry.left !== null && entry.left <= 0;
    const cottage = COTTAGES.find(item => item.id === form.cottageId);
    if (soldOut || (cottage && guests > cottage.maxGuests)) set('cottageId', '');
  }, [availability, form.cottageId, guests]); // eslint-disable-line react-hooks/exhaustive-deps
  const dateProblem = closedPeriod ? closedPeriodMessage(closedPeriod) : capacityProblem?.message || '';

  const pricing = useMemo(() => {
    if (!form.cottageId) return null;
    try {
      return calculateCottageTourPrice({ adults: Number(form.adults), children: Number(form.children), tourPeriod: form.tourPeriod, cottageId: form.cottageId });
    } catch (priceError) {
      return { error: priceError.message };
    }
  }, [form.adults, form.children, form.tourPeriod, form.cottageId]);
  const total = pricing && !pricing.error ? pricing.subtotalAmount : 0;
  const dueNow = total > 0 ? getOnlinePaymentAmount(total, paymentChoice) : 0;
  const rate = getSwimmingRate(form.tourPeriod);
  const slot = form.tourPeriod === 'night' ? NIGHTTOUR_TIME_SLOT : DAYTOUR_TIME_SLOT;

  const submit = async event => {
    event.preventDefault();
    setError('');
    if (!resortOpen) return setError('Reservations are temporarily closed.');
    if (cutoffError) return setError(cutoffError);
    if (dateProblem) return setError(dateProblem);
    if (!form.cottageId) return setError('Choose a cottage for your tour.');
    if (pricing?.error) return setError(pricing.error);
    setTouched({ firstName: true, lastName: true, email: true, phone: true, preferredContactMethod: true, contactLink: true });
    if (detailErrors.firstName || detailErrors.lastName) return setError(detailErrors.firstName || detailErrors.lastName);
    const contactError = getContactDetailsError(form);
    if (contactError) return setError(contactError);
    if (!agreed) return setError('Please agree to the Terms of Service and the Cancellation Policy.');
    setSubmitting(true);
    try {
      const response = await fetch('/api/create-cottage-reservation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          adults: Number(form.adults),
          children: Number(form.children),
          contactLink: form.preferredContactMethod === FACEBOOK_CONTACT_METHOD ? form.contactLink.trim() : '',
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Your booking could not be saved.');
      try {
        const history = readLocal('booking_history', []);
        window.localStorage.setItem('booking_history', JSON.stringify([{
          bookingId: result.reservationId,
          roomName: `${cottageName(COTTAGES.find(c => c.id === form.cottageId))} cottage · ${form.tourPeriod === 'night' ? 'night' : 'day'} tour`,
          checkIn: form.date, checkOut: form.date, totalAmount: result.totalAmount, status: 'Pending', createdAt: new Date().toISOString(),
        }, ...(Array.isArray(history) ? history : [])]));
      } catch { /* storage unavailable */ }
      const { checkoutUrl } = await createPayMongoCheckout({ reservationId: result.reservationId, paymentType: 'booking', paymentChoice });
      window.location.href = checkoutUrl;
    } catch (submitError) {
      setError(submitError.message || 'Your booking could not be saved. Please try again.');
      setSubmitting(false);
    }
  };

  const card = { background: '#fff', border: `1px solid ${LINE}`, padding: 24, minWidth: 0 };
  const label = { display: 'grid', gap: 6, color: FOREST_DEEP, font: `600 11px/1.4 ${SANS}`, letterSpacing: '.06em', textTransform: 'uppercase' };
  const input = { border: `1px solid ${LINE}`, padding: '11px 12px', font: `14px ${SANS}`, color: '#22261B', background: '#fff', borderRadius: 0, minWidth: 0, textTransform: 'none', letterSpacing: 0 };
  const choice = activeChoice => ({ textAlign: 'left', border: `1.5px solid ${activeChoice ? FOREST : LINE}`, background: activeChoice ? CREAM : '#fff', padding: '12px 14px', cursor: 'pointer', fontFamily: SANS, color: FOREST_DEEP });

  return (
    <main style={{ background: PAPER, padding: 'clamp(28px, 6vw, 64px) 16px', fontFamily: SANS }}>
      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        <button type="button" onClick={() => navigate(`/book?${new URLSearchParams({ type: 'personal', stay: form.tourPeriod, checkIn: form.date, adults: String(form.adults), children: String(form.children), step: 'room' })}`)} style={{ border: 0, background: 'none', color: FOREST, cursor: 'pointer', padding: 0, font: `600 12px ${SANS}`, marginBottom: 14 }}>← Back to room choice</button>
        <div style={{ color: BRASS, font: `600 11px ${SANS}`, letterSpacing: '.16em', textTransform: 'uppercase', marginBottom: 10 }}>Day tour · Night tour</div>
        <h1 style={{ color: FOREST_DEEP, font: `500 clamp(30px, 5vw, 44px)/1.1 ${SERIF}`, margin: '0 0 10px' }}>Cottage-only booking</h1>
        <p style={{ color: '#6b6a5c', font: `14px/1.7 ${SANS}`, margin: '0 0 26px', maxWidth: 640 }}>
          Day or night tour access with a private cottage. Room accommodation not included. To add a room to your tour or to stay overnight, <Link to="/rooms" style={{ color: FOREST }}>book a room</Link>.
        </p>

        <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18, alignItems: 'start' }}>
          <div style={{ display: 'grid', gap: 18, minWidth: 0 }}>
            <section style={card}>
              <h2 style={{ font: `500 22px ${SERIF}`, color: FOREST_DEEP, margin: '0 0 14px' }}>When</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
                {[['day', 'Day tour', '8:00 AM – 5:00 PM', dayClosed], ['night', 'Night tour', '5:00 PM – 10:00 PM', nightClosed]].map(([id, name, hours, closed]) => (
                  <button key={id} type="button" disabled={closed} onClick={() => set('tourPeriod', id)} aria-pressed={form.tourPeriod === id}
                    style={{ ...choice(form.tourPeriod === id), opacity: closed ? 0.5 : 1, cursor: closed ? 'not-allowed' : 'pointer' }}>
                    <strong style={{ display: 'block', font: `600 14px ${SANS}` }}>{name}</strong>
                    <span style={{ font: `12px ${SANS}`, color: '#6b6a5c' }}>{closed ? 'Closed for today' : hours}</span>
                  </button>
                ))}
              </div>
              <label style={label}><span>Date<RequiredMark /></span>
                <DateField required min={today} max={maxDate} value={form.date} onChange={e => set('date', e.target.value)} style={input} />
              </label>
              {cutoffError && <p role="alert" style={{ color: '#b42318', font: `12px ${SANS}`, margin: '10px 0 0' }}>{cutoffError}</p>}
              {!cutoffError && dateProblem && <p role="alert" style={{ color: '#b42318', font: `12px ${SANS}`, margin: '10px 0 0' }}>{dateProblem}</p>}
            </section>

            <section style={card}>
              <h2 style={{ font: `500 22px ${SERIF}`, color: FOREST_DEEP, margin: '0 0 14px' }}>Guests</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div style={label}>Adults (₱{rate.adult} each)
                  <NumberField value={form.adults} label="Adults" min={1} max={20} onChange={v => set('adults', v === '' ? '' : Number(v))}
                    buttonStyle={{ borderRadius: 0 }} inputStyle={{ borderRadius: 0 }} />
                </div>
                <div style={label}>Children under 10 (₱{rate.child} each)
                  <NumberField value={form.children} label="Children" min={0} max={20} onChange={v => set('children', v === '' ? '' : Number(v))}
                    buttonStyle={{ borderRadius: 0 }} inputStyle={{ borderRadius: 0 }} />
                </div>
              </div>
              <p style={{ color: '#6b6a5c', font: `12px/1.6 ${SANS}`, margin: '10px 0 0' }}>The swimming entrance is per person for the {form.tourPeriod === 'night' ? 'night' : 'day'} tour.</p>
            </section>

            <section style={card}>
              <h2 style={{ font: `500 22px ${SERIF}`, color: FOREST_DEEP, margin: '0 0 4px' }}>Choose your cottage</h2>
              <p style={{ color: '#6b6a5c', font: `12px ${SANS}`, margin: '0 0 14px' }}>Required for day and night tours.</p>
              <div style={{ display: 'grid', gap: 10 }}>
                {COTTAGES.map(cottage => {
                  const entry = availability?.[cottage.id];
                  const soldOut = entry && entry.left !== null && entry.left <= 0;
                  const tooSmall = guests > cottage.maxGuests;
                  const disabled = soldOut || tooSmall;
                  return (
                    <button key={cottage.id} type="button" disabled={disabled} onClick={() => set('cottageId', cottage.id)} aria-pressed={form.cottageId === cottage.id}
                      style={{ ...choice(form.cottageId === cottage.id), display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', opacity: disabled ? 0.5 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}>
                      <CottagePhoto cottage={cottage} />
                      <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                        <strong style={{ display: 'block', font: `600 14px ${SANS}` }}>{cottageName(cottage)}</strong>
                        <span style={{ font: `12px ${SANS}`, color: '#6b6a5c' }}>
                          Up to {cottage.maxGuests} guests
                          {availability === null ? ' · checking…' : soldOut ? ' · fully booked' : ''}
                          {tooSmall && !soldOut ? ' · too small for your group' : ''}
                        </span>
                      </span>
                      <strong style={{ font: `600 16px ${SERIF}`, color: FOREST }}>{peso(cottage.price)}</strong>
                    </button>
                  );
                })}
              </div>
            </section>

            <section style={card}>
              <h2 style={{ font: `500 22px ${SERIF}`, color: FOREST_DEEP, margin: '0 0 8px' }}>Your details</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <label style={label}><span>First name<RequiredMark /></span><input required maxLength={35} value={form.firstName} onBlur={() => touch('firstName')} onChange={e => set('firstName', e.target.value)} style={input} autoComplete="given-name" />{fieldError('firstName')}</label>
                <label style={label}><span>Last name<RequiredMark /></span><input required maxLength={35} value={form.lastName} onBlur={() => touch('lastName')} onChange={e => set('lastName', e.target.value)} style={input} autoComplete="family-name" />{fieldError('lastName')}</label>
                <label style={label}><span>Mobile number{form.preferredContactMethod === 'Phone' && <RequiredMark />}</span><input onBlur={() => touch('phone')} inputMode="numeric" maxLength={11} placeholder="09XXXXXXXXX" value={form.phone} onChange={e => { const phone = e.target.value.replace(/\D/g, '').slice(0, 11); set('phone', phone); if (phoneTypingError(phone)) touch('phone'); }} style={input} autoComplete="tel" />{fieldError('phone')}</label>
                <label style={label}><span>Email{form.preferredContactMethod === 'Email' && <RequiredMark />}</span><input type="email" maxLength={254} value={form.email} onBlur={() => touch('email')} onChange={e => set('email', e.target.value)} style={input} autoComplete="email" />{fieldError('email')}</label>
                <label style={label}><span>Preferred contact method<RequiredMark /></span>
                  <select required value={form.preferredContactMethod} onChange={e => { set('preferredContactMethod', e.target.value); setTouched(previous => ({ ...previous, preferredContactMethod: true, email: true, phone: true })); }} style={input}>
                    <option value="">Select a method</option>
                    {PREFERRED_CONTACT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
                  </select>
                  {fieldError('preferredContactMethod')}
                  {['Email', 'Phone'].includes(form.preferredContactMethod) && (form.preferredContactMethod === 'Email' ? form.email : form.phone).trim() && (
                    <span style={{ font: `500 12px ${SANS}`, textTransform: 'none', letterSpacing: 0, color: FOREST }}>We'll contact you at {(form.preferredContactMethod === 'Email' ? form.email : form.phone).trim()}</span>
                  )}
                </label>
                {form.preferredContactMethod === FACEBOOK_CONTACT_METHOD && (
                  <label style={label}><span>Facebook profile link<RequiredMark /></span>
                    <input required type="url" maxLength={200} placeholder="https://www.facebook.com/your.name" value={form.contactLink} onBlur={() => touch('contactLink')} onChange={e => set('contactLink', e.target.value)} style={input} />{fieldError('contactLink')}
                  </label>
                )}
              </div>
              <label style={{ ...label, marginTop: 12 }}>Special requests
                <textarea rows={3} maxLength={1000} value={form.notes} onChange={e => set('notes', e.target.value)} style={{ ...input, resize: 'vertical' }} />
              </label>
              <label style={{ ...label, marginTop: 12 }}>How did you hear about us?
                <select value={form.referralSource} onChange={e => set('referralSource', e.target.value)} style={input}>
                  <option value="">Choose one (optional)</option>
                  {REFERRAL_SOURCES.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}
                </select>
              </label>
              <div aria-hidden="true" style={{ position: 'absolute', left: -9999, width: 1, height: 1, overflow: 'hidden' }}>
                <input tabIndex={-1} autoComplete="off" value={form.website} onChange={e => set('website', e.target.value)} />
              </div>
            </section>
          </div>

          <aside style={{ ...card, position: 'sticky', top: 90 }}>
            <h2 style={{ font: `500 22px ${SERIF}`, color: FOREST_DEEP, margin: '0 0 14px' }}>Summary</h2>
            {(() => {
              const row = (left, right, style = {}) => (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, alignItems: 'baseline', ...style }}>
                  <span>{left}</span><span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{right}</span>
                </div>
              );
              return (
                <div style={{ display: 'grid', gap: 8, font: `13px ${SANS}`, color: '#44463b' }}>
                  {row(form.tourPeriod === 'night' ? 'Night tour' : 'Day tour', `${form.date} · ${slot.checkIn}–${slot.checkOut}`)}
                  {row(`Entrance · ${form.adults} adult${Number(form.adults) === 1 ? '' : 's'}${Number(form.children) ? `, ${form.children} child${Number(form.children) === 1 ? '' : 'ren'}` : ''}`,
                    peso(Number(form.adults) * rate.adult + Number(form.children) * rate.child))}
                  {row(`Cottage${form.cottageId ? `: ${cottageName(COTTAGES.find(c => c.id === form.cottageId))}` : ''}`,
                    form.cottageId ? peso(COTTAGES.find(c => c.id === form.cottageId)?.price) : 'Choose one')}
                  {row('Total', total ? peso(total) : '—', { fontWeight: 700, color: FOREST_DEEP, borderTop: `1px solid ${LINE}`, paddingTop: 8 })}
                </div>
              );
            })()}
            {pricing?.error && <p role="alert" style={{ color: '#b42318', font: `12px ${SANS}`, margin: '12px 0 0' }}>{pricing.error}</p>}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: '16px 0 10px' }}>
              {[['deposit', `${RESERVATION_DEPOSIT_PERCENTAGE}% deposit`], ['full', 'Pay in full']].map(([id, name]) => (
                <button key={id} type="button" onClick={() => setPaymentChoice(id)} aria-pressed={paymentChoice === id} style={choice(paymentChoice === id)}>
                  <strong style={{ display: 'block', font: `600 12px ${SANS}` }}>{name}</strong>
                  <span style={{ font: `600 14px ${SANS}` }}>{total ? peso(getOnlinePaymentAmount(total, id)) : '—'}</span>
                </button>
              ))}
            </div>
            <p style={{ color: '#9a3412', background: '#fff7ed', border: '1px solid #fed7aa', padding: '10px 12px', font: `12px/1.6 ${SANS}`, margin: '0 0 12px' }}>
              Pay online now by GCash, Maya, QR or card. At the resort, only cash or QR is accepted.
            </p>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', font: `12px/1.6 ${SANS}`, color: '#44463b', marginBottom: 12 }}>
              <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} style={{ marginTop: 3, accentColor: FOREST }} />
              <span>I agree to the <Link to="/terms-of-service" target="_blank" style={{ color: FOREST }}>Terms of Service</Link> and the <Link to="/cancellation-policy" target="_blank" style={{ color: FOREST }}>Cancellation Policy</Link>.</span>
            </label>
            {error && <p role="alert" style={{ color: '#b42318', font: `13px/1.5 ${SANS}`, margin: '0 0 12px' }}>{error}</p>}
            <button type="submit" disabled={submitting || resortLoading || !resortOpen || Boolean(dateProblem)}
              style={{ width: '100%', border: 0, background: FOREST, color: '#fff', padding: 15, font: `600 13px ${SANS}`, letterSpacing: '.05em', cursor: submitting ? 'wait' : 'pointer', opacity: submitting || !resortOpen ? 0.7 : 1 }}>
              {submitting ? 'Starting payment…' : !resortOpen && !resortLoading ? 'Reservations closed' : `PAY ${dueNow ? peso(dueNow) : ''} AND BOOK`}
            </button>
          </aside>
        </form>
      </div>
    </main>
  );
}

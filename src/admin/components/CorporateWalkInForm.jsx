import React, { useState } from 'react';
import { staffApi } from '../lib/staffApi';
import {
  CORPORATE_FEATURE_ROWS, CORPORATE_OVERNIGHT_TIME_SLOTS, MAX_GROUP_GUESTS, MIN_GROUP_GUESTS,
  getAllowedCorporatePackages, getCorporateNights, getCorporatePackage, getGroupEntrance, getGroupGuestError, isCorporateFeatureIncluded,
} from '../../lib/corporatePackages';
import { PREFERRED_CONTACT_METHODS, getContactDetailsError } from '../../lib/preferredContactMethods';
import { NAME_PATTERN } from '../../lib/nameValidation';
import { guestFieldError, phoneTypingError } from '../../lib/liveFieldErrors';

const empty = {
  companyName: '', firstName: '', lastName: '', email: '', phone: '', preferredContactMethod: '', contactLink: '',
  totalGuests: MIN_GROUP_GUESTS, packageId: '', bookingType: 'overnight', checkIn: '', checkOut: '', notes: '',
  scheduleOption: 'morning', tourPeriod: 'day', customCheckIn: '', customCheckOut: '',
};

// Walk-in → Corporate / group. A group representative books at the desk.
// No 7-day notice: if the resort is free, the group can be booked right away.
export default function CorporateWalkInForm({ colors, inp, label, today, maxDate, onCreated }) {
  const { CARD, BORDER, TEXT, MUTED, ACCENT, ACCENT_TEXT, CARD2 } = colors;
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Per-field warnings, shown once a field is left (or straight away for an
  // impossible mobile number), and cleared as soon as it is fixed.
  const [fieldErrors, setFieldErrors] = useState({});
  const checkField = (key, values) => {
    if (key === 'totalGuests') return getGroupGuestError(Math.floor(Number(values.totalGuests) || 0)) || '';
    return guestFieldError(key, values);
  };
  const set = (key, value) => {
    const next = { ...form, [key]: value };
    setForm(next);
    setError('');
    setFieldErrors(previous => {
      if (key === 'phone') return { ...previous, phone: phoneTypingError(value) };
      if (key === 'preferredContactMethod') {
        return { ...previous, preferredContactMethod: '', ...['email', 'phone', 'contactLink'].reduce((all, k) => ({ ...all, [k]: next[k] || k === 'contactLink' ? checkField(k, next) : '' }), {}) };
      }
      return previous[key] ? { ...previous, [key]: checkField(key, next) } : previous;
    });
  };
  const touch = key => setFieldErrors(previous => ({ ...previous, [key]: checkField(key, form) }));
  const isTour = form.bookingType === 'daytour';
  const checkOut = isTour ? form.checkIn : form.checkOut;
  const guests = Math.floor(Number(form.totalGuests) || 0);
  const nights = form.checkIn && checkOut ? getCorporateNights(form.bookingType, form.checkIn, checkOut) : 0;
  // Staff can give the group a bigger package if they ask ('' = the fitting one).
  const allowedPackages = getAllowedCorporatePackages(guests);
  const pkg = getCorporatePackage(guests, Math.max(1, nights), form.packageId || '');
  // Saved without rooms: every guest pays the entrance until rooms are assigned.
  const entrance = getGroupEntrance({ totalGuests: guests, roomCapacity: 0, bookingType: form.bookingType, tourPeriod: form.tourPeriod });
  const inclusions = pkg ? CORPORATE_FEATURE_ROWS.filter(row => isCorporateFeatureIncluded(pkg.id, Math.max(1, nights), row.id)) : [];
  // Saved without rooms; the stay bundle is added once staff assign rooms.
  const bundleWithRooms = pkg ? CORPORATE_FEATURE_ROWS.find(row => isCorporateFeatureIncluded(pkg.id, Math.max(1, nights), row.id, { hasRooms: true }) && row.id.startsWith('bundle-')) : null;

  const submit = async event => {
    event.preventDefault();
    const guestError = getGroupGuestError(guests);
    if (guestError) { setError(guestError); return; }
    const contactError = getContactDetailsError(form);
    if (contactError) { setError(contactError); return; }
    if (!NAME_PATTERN.test(form.firstName.trim()) || !NAME_PATTERN.test(form.lastName.trim())) { setError('Enter the contact person’s first and last name.'); return; }
    if (!form.checkIn || (!isTour && !form.checkOut) || nights < 1) { setError(isTour ? 'Choose the event date.' : 'Choose a check-out date after check-in.'); return; }
    if (form.checkIn > maxDate || (!isTour && form.checkOut > maxDate)) { setError(`Choose dates through ${maxDate}.`); return; }
    const custom = !isTour && form.scheduleOption === 'custom';
    if (custom && (!form.customCheckIn || !form.customCheckOut)) { setError('Enter the agreed check-in and check-out times.'); return; }
    setBusy(true);
    try {
      const result = await staffApi('staff-billing', {
        action: 'create-corporate-walk-in',
        booking: {
          companyName: form.companyName.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim(),
          email: form.email.trim(), phone: form.phone.trim(), preferredContactMethod: form.preferredContactMethod,
          contactLink: form.contactLink.trim(), totalGuests: guests, packageId: pkg?.upgraded ? pkg.id : '', bookingType: form.bookingType,
          checkIn: form.checkIn, checkOut, notes: form.notes,
          ...(isTour
            ? { tourPeriod: form.tourPeriod, scheduleOption: form.tourPeriod }
            : custom
              ? { scheduleOption: 'custom', preferredCheckInTime: form.customCheckIn, preferredCheckOutTime: form.customCheckOut }
              : { scheduleOption: form.scheduleOption }),
        },
      });
      onCreated({ ...result, form: { ...form, checkOut, totalGuests: guests }, nights: Math.max(1, nights), packageId: pkg?.id });
      setForm(empty);
    } catch (submitError) {
      setError(submitError.message || 'The group booking could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const field = (key, text, props = {}) => (
    <div>
      <label style={label}>{text}</label>
      <input value={form[key]} onChange={e => set(key, key === 'phone' ? e.target.value.replace(/\D/g, '').slice(0, 11) : e.target.value)}
        onBlur={() => touch(key)} aria-invalid={Boolean(fieldErrors[key])}
        style={{ ...inp, ...(fieldErrors[key] ? { borderColor: '#dc2626' } : {}) }} {...props} />
      {fieldErrors[key] && <div role="alert" style={{ color: '#b91c1c', fontSize: 10, marginTop: 4 }}>{fieldErrors[key]}</div>}
    </div>
  );

  return (
    <form onSubmit={submit} style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <div style={{ flex: '1 1 460px', minWidth: 0, background: CARD, border: `1px solid ${BORDER}`, borderRadius: 16, padding: 18 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: TEXT }}>Corporate / group booking</div>
        <div style={{ fontSize: 11.5, color: MUTED, margin: '2px 0 14px' }}>
          For {MIN_GROUP_GUESTS} pax or more, including family reunions. Company / group name is optional. Dates are available from today through {maxDate}. After saving, take the payment and assign rooms.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          {field('companyName', 'Company / group (optional)', { maxLength: 120 })}
          {field('totalGuests', 'Number of guests', { type: 'number', min: MIN_GROUP_GUESTS, max: MAX_GROUP_GUESTS, required: true })}
          <div>
            <label style={label}>Package</label>
            <select value={pkg?.id || ''} disabled={!allowedPackages.length}
              onChange={e => set('packageId', e.target.value === allowedPackages[0]?.id ? '' : e.target.value)} style={inp}>
              {!allowedPackages.length && <option value="">Enter the guests first</option>}
              {allowedPackages.map((tier, index) => (
                <option key={tier.id} value={tier.id}>{tier.name} · ₱{tier.bundleFee.toLocaleString()}{index === 0 ? ' (fits the group)' : ' (upgrade)'}</option>
              ))}
            </select>
          </div>
          {field('firstName', 'Contact first name', { maxLength: 35, required: true })}
          {field('lastName', 'Contact last name', { maxLength: 35, required: true })}
          {field('phone', form.preferredContactMethod === 'Phone' ? 'Mobile number' : 'Mobile number (optional)', { inputMode: 'numeric', maxLength: 11, placeholder: '09XXXXXXXXX' })}
          {field('email', form.preferredContactMethod === 'Email' ? 'Email' : 'Email (optional)', { type: 'email', maxLength: 254 })}
          <div>
            <label style={label}>Preferred contact</label>
            <select value={form.preferredContactMethod} onChange={e => set('preferredContactMethod', e.target.value)} onBlur={() => touch('preferredContactMethod')} style={{ ...inp, ...(fieldErrors.preferredContactMethod ? { borderColor: '#dc2626' } : {}) }} required>
              <option value="">Choose…</option>
              {PREFERRED_CONTACT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
            </select>
            {fieldErrors.preferredContactMethod && <div role="alert" style={{ color: '#b91c1c', fontSize: 10, marginTop: 4 }}>{fieldErrors.preferredContactMethod}</div>}
          </div>
          {form.preferredContactMethod === 'Facebook Messenger' && field('contactLink', 'Facebook profile link', { required: true })}
          <div>
            <label style={label}>Booking type</label>
            <select value={form.bookingType} onChange={e => set('bookingType', e.target.value)} style={inp}>
              <option value="overnight">Overnight stay</option>
              <option value="daytour">Day event (one day)</option>
            </select>
          </div>
          {field('checkIn', isTour ? 'Event date' : 'Check-in', { type: 'date', min: today, max: maxDate, required: true })}
          {!isTour && field('checkOut', 'Check-out', { type: 'date', min: form.checkIn || today, max: maxDate, required: true })}
          <div>
            <label style={label}>Time</label>
            {isTour ? (
              <select value={form.tourPeriod} onChange={e => set('tourPeriod', e.target.value)} style={inp}>
                <option value="day">Day tour · 8:00 AM – 5:00 PM</option>
                <option value="night">Night tour · 5:00 PM – 10:00 PM</option>
              </select>
            ) : (
              <select value={form.scheduleOption} onChange={e => set('scheduleOption', e.target.value)} style={inp}>
                {CORPORATE_OVERNIGHT_TIME_SLOTS.map(slot => <option key={slot.id} value={slot.id}>{slot.label}</option>)}
                <option value="custom">Agreed times (earlier arrival / later departure)</option>
              </select>
            )}
          </div>
          {!isTour && form.scheduleOption === 'custom' && (
            <>
              {field('customCheckIn', 'Agreed check-in time', { type: 'time', required: true })}
              {field('customCheckOut', 'Agreed check-out time', { type: 'time', required: true })}
            </>
          )}
        </div>
        {!isTour && form.scheduleOption === 'custom' && (
          <p style={{ margin: '8px 0 0', fontSize: 11.5, color: MUTED }}>
            Only for times agreed with the group. Each hour beyond the usual stay (21 hours for the first night, 24 for each extra night) costs 10% of the package per hour, plus 10% of the room charges per hour if rooms are assigned.
          </p>
        )}
        <div style={{ marginTop: 12 }}>
          <label style={label}>Notes (optional)</label>
          <textarea value={form.notes} onChange={e => set('notes', e.target.value)} maxLength={1000} rows={3} style={{ ...inp, resize: 'vertical' }} />
        </div>
        {error && <div role="alert" style={{ color: '#dc2626', fontSize: 12, marginTop: 10 }}>{error}</div>}
      </div>

      <aside style={{ flex: '0 0 300px', maxWidth: '100%', background: CARD, border: `1px solid ${BORDER}`, borderRadius: 16, padding: 18 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: TEXT }}>Package</div>
        {pkg ? (
          <>
            <div style={{ fontSize: 15, fontWeight: 800, color: TEXT, marginTop: 6 }}>{pkg.name}</div>
            <div style={{ fontSize: 12, color: MUTED }}>{guests} guests · ₱{pkg.bundleFee.toLocaleString()} flat group bundle</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: ACCENT, margin: '8px 0' }}>₱{(pkg.totalAmount + entrance.amount).toLocaleString()}</div>
            {entrance.amount > 0 && (
              <div style={{ fontSize: 12, color: MUTED, margin: '-2px 0 10px', lineHeight: 1.5 }}>
                Package ₱{pkg.totalAmount.toLocaleString()} + entrance ₱{entrance.amount.toLocaleString()} ({entrance.guests} guests × ₱{entrance.rate.toLocaleString()}).
                Assigning rooms removes the entrance for the guests they sleep.
              </div>
            )}
            <div style={{ background: CARD2, borderRadius: 10, padding: 10, fontSize: 11.5, color: TEXT }}>
              {inclusions.map(row => <div key={row.id}>✓ {row.label}</div>)}
              {bundleWithRooms && <div style={{ color: MUTED, marginTop: 4 }}>With rooms: {bundleWithRooms.label} (added when rooms are assigned)</div>}
            </div>
          </>
        ) : (
          <div style={{ fontSize: 12, color: MUTED, marginTop: 6 }}>Enter {MIN_GROUP_GUESTS} pax or more to see the package.</div>
        )}
        <button type="submit" disabled={busy || !pkg}
          style={{ width: '100%', marginTop: 14, background: ACCENT, color: ACCENT_TEXT, border: 0, borderRadius: 12, padding: 13, fontSize: 13, fontWeight: 700, cursor: busy ? 'wait' : 'pointer', opacity: busy || !pkg ? 0.6 : 1, fontFamily: 'inherit' }}>
          {busy ? 'Saving…' : 'Create group booking →'}
        </button>
      </aside>
    </form>
  );
}

import React, { useEffect, useState } from 'react';
import DateOccupancy from '../../components/ui/date-occupancy';
import { BOOKING_OPTIONS, getBookingOptionId } from '../../lib/bookingDetails';
import { EXTRA_GUEST_MEAL_RATE, OVERNIGHT_TIME_SLOTS, isCheckInPassed, isTourStartPassed } from '../../lib/bookingPricing';
import { getDaysBeforeArrival } from '../../lib/cancellationPolicy';
import { useCancellationPolicy } from '../lib/useCancellationPolicy';
import { staffApi } from '../lib/staffApi';
import { money } from '../lib/money';
import { getRoomMaximumGuests } from '../../lib/bookingPricing';
import { canMoveToRoom } from '../../lib/roomChange';
import { MAX_ROOMS_PER_BOOKING } from '../../lib/groupBooking';
import { bookingsOnRoom, isRoomOutOfService, loadRooms } from '../lib/roomOccupancy';
import { appConfirm } from '../../components/ui/app-dialog';
import NumberField from '../../components/ui/number-field';
import { DateField } from '../../components/ui/date-field';

const peso = value => money(value);

// Staff edit of a booking: switch overnight / day tour / night tour, move
// dates, or change guest counts. Every change is priced by the server
// (/api/staff-billing edit-booking, preview first), so the total shown is
// the total that gets saved.
// Rooms: move to another free room of the same size or bigger (never a
// smaller one), or add a room for more guests (a linked booking).
export default function EditBookingDialog({ reservation, reservations = [], onClose, onSaved, onRoomAdded, colors, isAdmin = false }) {
  const c = colors;
  const [form, setForm] = useState(() => ({
    bookingOption: getBookingOptionId(reservation),
    checkIn: reservation.checkIn || '',
    checkOut: reservation.checkOut || '',
    overnightTimeSlot: OVERNIGHT_TIME_SLOTS.find(slot => slot.checkIn === reservation.checkInTime)?.id || 'morning',
    adults: Number(reservation.adults) || 1,
    children: Number(reservation.children) || 0,
    roomId: reservation.roomId || '',
    extraGuestMeal: reservation.extraGuestMeal === true,
  }));
  const [rooms, setRooms] = useState([]);
  const [extra, setExtra] = useState({ roomId: '', adults: 1, children: 0, quote: null, error: '', busy: false });
  useEffect(() => {
    let active = true;
    loadRooms().then(list => { if (active) setRooms(list); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [saving, setSaving] = useState(false);
  const isTour = form.bookingOption !== 'overnight';
  // Policy: the arrival date can only move the set number of days ahead of it.
  const noticeDays = useCancellationPolicy().dateChangeDays;
  const daysToArrival = getDaysBeforeArrival(reservation.checkIn);
  const ruleApplies = daysToArrival !== null && daysToArrival < noticeDays;
  // Admins can waive the rule with a reason (typhoon, resort closure, emergency).
  const [waive, setWaive] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const arrivalLocked = ruleApplies && !waive;

  const changes = {
    ...form,
    roomId: form.roomId !== reservation.roomId ? form.roomId : undefined,
    checkOut: isTour ? form.checkIn : form.checkOut,
    adults: Number(form.adults),
    children: Number(form.children),
  };
  const changesKey = JSON.stringify(changes);

  // Ask the server for the new price whenever the form changes.
  useEffect(() => {
    let active = true;
    setQuoting(true);
    const timer = setTimeout(() => {
      staffApi('staff-billing', { action: 'edit-booking', reservationId: reservation.id, changes: JSON.parse(changesKey), preview: true, waivePolicy: waive })
        .then(result => { if (active) { setQuote(result); setQuoteError(''); } })
        .catch(error => { if (active) { setQuote(null); setQuoteError(error.message); } })
        .finally(() => { if (active) setQuoting(false); });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [changesKey, reservation.id, waive]);

  const save = async () => {
    if (!quote || saving) return;
    setSaving(true);
    try {
      if (waive && waiveReason.trim().length < 5) {
        setQuoteError('Write why the date-change rule is waived (for example "Typhoon, resort closed").');
        return;
      }
      const result = await staffApi('staff-billing', { action: 'edit-booking', reservationId: reservation.id, changes, waivePolicy: waive, waiveReason: waiveReason.trim() });
      onSaved(result);
    } catch (error) {
      setQuoteError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const field = { display: 'grid', gap: 5, fontSize: 11, fontWeight: 600, color: c.MUTED };
  const input = {
    background: c.CARD2, border: `1px solid ${c.BORDER2}`, borderRadius: 10, padding: '9px 12px',
    fontSize: 12, fontFamily: 'inherit', color: c.TEXT, outline: 'none',
  };
  // Fills its column without pushing past the dialog's edge.
  const fit = { ...input, width: '100%', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box' };
  // Rooms in this booking, and which other rooms are free on the chosen dates.
  const groupIds = Array.isArray(reservation.groupReservationIds) && reservation.groupReservationIds.length ? reservation.groupReservationIds : [reservation.id];
  const groupRooms = groupIds.map(id => (id === reservation.id ? reservation : reservations.find(r => r.id === id))).filter(Boolean);
  const stayOut = isTour ? form.checkIn : form.checkOut;
  const currentRoom = rooms.find(room => room.id === reservation.roomId) || { id: reservation.roomId, roomNumber: reservation.roomNumber };
  const freeRooms = form.checkIn && stayOut
    ? rooms.filter(room => room.id !== reservation.roomId && !isRoomOutOfService(room.status)
      && !bookingsOnRoom(reservations, room, form.checkIn, stayOut, [reservation.id]).length)
    : [];
  const moveChoices = freeRooms.filter(room => canMoveToRoom(currentRoom, room));
  const addChoices = freeRooms.filter(room => !groupRooms.some(item => item.roomId === room.id));
  const canAddRoom = reservation.roomId && reservation.type !== 'corporate' && groupIds.length < MAX_ROOMS_PER_BOOKING
    && ['pending', 'confirmed', 'checked-in'].includes(reservation.status);
  const roomLabel = room => `Room ${room.roomNumber} · ${room.type || 'room'} · up to ${getRoomMaximumGuests(room) || '?'} guests`;

  const extraKey = `${extra.roomId}|${extra.adults}|${extra.children}`;
  useEffect(() => {
    if (!extra.roomId) { setExtra(x => ({ ...x, quote: null, error: '' })); return undefined; }
    let active = true;
    const timer = setTimeout(() => {
      staffApi('staff-billing', { action: 'add-room-to-booking', reservationId: reservation.id, roomId: extra.roomId, adults: Number(extra.adults), children: Number(extra.children), preview: true })
        .then(result => { if (active) setExtra(x => ({ ...x, quote: result, error: '' })); })
        .catch(error => { if (active) setExtra(x => ({ ...x, quote: null, error: error.message })); });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [extraKey, reservation.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const addRoom = async () => {
    if (!extra.quote || extra.busy) return;
    const ok = await appConfirm(`Add ${extra.quote.roomNumber ? `Room ${extra.quote.roomNumber}` : 'this room'} to the booking for ${peso(extra.quote.totalAmount)}? It is charged on top of the current booking and can be paid in Billing.`, {
      title: 'Add a room?', confirmLabel: 'Add room',
    });
    if (!ok) return;
    setExtra(x => ({ ...x, busy: true, error: '' }));
    try {
      const result = await staffApi('staff-billing', { action: 'add-room-to-booking', reservationId: reservation.id, roomId: extra.roomId, adults: Number(extra.adults), children: Number(extra.children) });
      onRoomAdded?.(result);
    } catch (error) {
      setExtra(x => ({ ...x, busy: false, error: error.message }));
    }
  };

  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  return (
    <div role="presentation" onClick={event => { if (event.target === event.currentTarget && !saving) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.5)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <form role="dialog" aria-modal="true" aria-labelledby="edit-booking-title"
        onSubmit={event => { event.preventDefault(); save(); }}
        style={{ width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto', overflowX: 'hidden', boxSizing: 'border-box', gridTemplateColumns: 'minmax(0, 1fr)', background: c.CARD, border: `1px solid ${c.BORDER}`, borderRadius: 14, padding: 20, display: 'grid', gap: 12, fontFamily: "'Poppins', sans-serif" }}>
        <div>
          <div id="edit-booking-title" style={{ fontWeight: 700, fontSize: 15, color: c.TEXT }}>Edit booking</div>
          <div style={{ fontSize: 12, color: c.MUTED }}>{reservation.guestName || 'Guest'} · Room {groupRooms.map(item => item.roomNumber).join(', ') || reservation.roomNumber || '—'}</div>
        </div>

        {reservation.roomId && (
          <label style={field}>Room
            <select value={form.roomId} onChange={e => setForm(f => ({ ...f, roomId: e.target.value }))} style={input}>
              <option value={reservation.roomId}>{roomLabel(currentRoom)} (booked)</option>
              {moveChoices.map(room => <option key={room.id} value={room.id}>{roomLabel(room)}</option>)}
            </select>
            <span style={{ fontWeight: 400, color: c.MUTED, lineHeight: 1.5 }}>
              Only free rooms of the same size or bigger are listed. A smaller room isn’t allowed, since the booking was paid for this room size; for more guests, add a room below.
            </span>
          </label>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
          <label style={{ ...field, gridColumn: '1 / -1' }}>Booking type
            <select value={form.bookingOption} onChange={e => setForm(f => ({ ...f, bookingOption: e.target.value }))} style={input}>
              {BOOKING_OPTIONS.map(option => {
                const closed = option.bookingType === 'daytour' && form.checkIn !== reservation.checkIn && isTourStartPassed(form.checkIn, option.tourPeriod);
                return <option key={option.id} value={option.id} disabled={closed}>{option.label}{closed ? ' — closed for today' : ''}</option>;
              })}
            </select>
          </label>
          <label style={field}>{isTour ? 'Date' : 'Check-in'}
            <DateField required disabled={arrivalLocked} min={reservation.checkIn < todayKey ? reservation.checkIn : todayKey} value={form.checkIn}
              onChange={e => setForm(f => ({ ...f, checkIn: e.target.value }))} style={input} />
          </label>
          {!isTour && (
            <>
              <label style={field}>Check-out
                <DateField required min={form.checkIn} value={form.checkOut}
                  onChange={e => setForm(f => ({ ...f, checkOut: e.target.value }))} style={input} />
              </label>
              <label style={{ ...field, gridColumn: '1 / -1' }}>Check-in time
                <select value={form.overnightTimeSlot} onChange={e => setForm(f => ({ ...f, overnightTimeSlot: e.target.value }))} style={input}>
                  {OVERNIGHT_TIME_SLOTS.map(slot => {
                    const passed = form.checkIn !== reservation.checkIn && isCheckInPassed(form.checkIn, slot);
                    return <option key={slot.id} value={slot.id} disabled={passed}>{slot.label}{passed ? ' — passed for today' : ''}</option>;
                  })}
                </select>
              </label>
            </>
          )}
          <div style={field}>Adults
            <NumberField value={form.adults} label="Adults" min={1} max={60} onChange={v => setForm(f => ({ ...f, adults: v }))}
              buttonStyle={{ width: 38, minWidth: 38, height: 38, background: input.background, color: input.color, border: input.border }} inputStyle={{ height: 38, background: input.background, color: input.color, border: input.border }} />
          </div>
          <div style={field}>Children (under 10)
            <NumberField value={form.children} label="Children" min={0} max={60} onChange={v => setForm(f => ({ ...f, children: v }))}
              buttonStyle={{ width: 38, minWidth: 38, height: 38, background: input.background, color: input.color, border: input.border }} inputStyle={{ height: 38, background: input.background, color: input.color, border: input.border }} />
          </div>
        </div>
        {isTour && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12, color: c.TEXT, cursor: 'pointer' }}>
            <input type="checkbox" checked={form.extraGuestMeal} onChange={e => setForm(f => ({ ...f, extraGuestMeal: e.target.checked }))} style={{ marginTop: 2 }} />
            <span>Meal for the extra guests (+₱{EXTRA_GUEST_MEAL_RATE} each; only guests over the room’s capacity)</span>
          </label>
        )}

        {arrivalLocked && (
          <div style={{ fontSize: 11, color: '#b45309', lineHeight: 1.5 }}>
            {daysToArrival <= 0 ? 'The stay has started' : `Arrival is ${daysToArrival} day${daysToArrival === 1 ? '' : 's'} away`}, so the {isTour ? 'date' : 'check-in date'} can't be moved under the resort policy.
            To change it, cancel the booking (with the policy penalty) and make a new one{isAdmin ? ', or waive the rule below' : ''}.
          </div>
        )}
        {isAdmin && ruleApplies && (
          <div style={{ display: 'grid', gap: 6, border: `1px solid ${c.BORDER2}`, borderRadius: 10, padding: 10 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: c.TEXT, cursor: 'pointer' }}>
              <input type="checkbox" checked={waive} onChange={e => setWaive(e.target.checked)} style={{ marginTop: 2 }} />
              <span><strong>Waive the {noticeDays}-day rule</strong> and move the dates anyway (typhoon, resort closure, emergency). Saved in the Activity Log.</span>
            </label>
            {waive && (
              <input value={waiveReason} maxLength={300} onChange={e => setWaiveReason(e.target.value)} placeholder="Reason (required), e.g. Typhoon Kristine, resort closed" style={input} />
            )}
          </div>
        )}

        <DateOccupancy date={form.checkIn} focus={isTour ? form.bookingOption : 'overnight'}
          colors={{ text: c.TEXT, muted: c.MUTED, border: c.BORDER2, background: c.CARD2, accent: c.ACCENT }} />

        <div role="status" aria-live="polite" style={{ background: c.CARD2, border: `1px solid ${c.BORDER2}`, borderRadius: 10, padding: 12, fontSize: 12, color: c.TEXT }}>
          {quoteError ? (
            <span style={{ color: '#dc2626' }}>{quoteError}</span>
          ) : !quote ? (
            <span style={{ color: c.MUTED }}>{quoting ? 'Calculating the new price…' : 'Change the booking to see the new price.'}</span>
          ) : (
            <div style={{ display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: c.MUTED }}>Current total</span><span>{peso(quote.oldTotal)}</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}><span>New total</span><span>{peso(quote.totalAmount)}{quoting ? ' …' : ''}</span></div>
              {quote.difference !== 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', color: quote.difference > 0 ? '#b45309' : '#15803d' }}>
                  <span>{quote.difference > 0 ? 'Increase' : 'Decrease'}</span><span>{peso(Math.abs(quote.difference))}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: c.MUTED }}>Balance after change</span><span>{peso(quote.balance)}</span></div>
              {quote.noRefundApplied && (
                <div style={{ color: '#b45309' }}>Repriced at {peso(quote.repricedTotal)}, but reductions aren't refunded under the resort policy, so the full charge stays.</div>
              )}
              {quote.overpaid > 0 && (
                <div style={{ color: '#b45309' }}>The guest has paid {peso(quote.overpaid)} more than the new total. Arrange a refund after saving.</div>
              )}
            </div>
          )}
        </div>

        {canAddRoom && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0, gap: 8, border: `1px solid ${c.BORDER2}`, borderRadius: 10, padding: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: c.TEXT }}>Add a room for more guests</div>
            <div style={{ fontSize: 11, color: c.MUTED, lineHeight: 1.5 }}>Same dates as this booking. Paid together with the other rooms in Billing.</div>
            <select value={extra.roomId} onChange={e => setExtra(x => ({ ...x, roomId: e.target.value }))} style={fit} aria-label="Room to add">
              <option value="">{addChoices.length ? 'Choose room' : 'No rooms free on these dates'}</option>
              {addChoices.map(room => <option key={room.id} value={room.id}>{roomLabel(room)}</option>)}
            </select>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
              <div style={{ display: 'grid', gap: 4, minWidth: 0, fontSize: 11, color: c.MUTED }}>
                Adults
                <NumberField value={extra.adults} label="Adults in the added room" min={1} max={60} onChange={v => setExtra(x => ({ ...x, adults: v }))}
              buttonStyle={{ width: 38, minWidth: 38, height: 38, background: input.background, color: input.color, border: input.border }} inputStyle={{ height: 38, background: input.background, color: input.color, border: input.border }} />
              </div>
              <div style={{ display: 'grid', gap: 4, minWidth: 0, fontSize: 11, color: c.MUTED }}>
                Children
                <NumberField value={extra.children} label="Children in the added room" min={0} max={60} onChange={v => setExtra(x => ({ ...x, children: v }))}
              buttonStyle={{ width: 38, minWidth: 38, height: 38, background: input.background, color: input.color, border: input.border }} inputStyle={{ height: 38, background: input.background, color: input.color, border: input.border }} />
              </div>
            </div>
            {extra.error && <div style={{ fontSize: 11, color: '#dc2626' }}>{extra.error}</div>}
            {extra.roomId && (
              <button type="button" onClick={addRoom} disabled={!extra.quote || extra.busy}
                style={{ ...input, fontWeight: 700, cursor: extra.quote ? 'pointer' : 'not-allowed', opacity: extra.quote ? 1 : 0.6 }}>
                {extra.busy ? 'Adding…' : extra.quote ? `Add Room ${extra.quote.roomNumber} · ${peso(extra.quote.totalAmount)}` : 'Checking the price…'}
              </button>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} disabled={saving} style={{ ...input, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
          <button type="submit" disabled={!quote || quoting || saving}
            style={{ background: c.ACCENT, color: c.ACCENT_TEXT, border: 'none', borderRadius: 10, padding: '9px 14px', fontSize: 12, fontWeight: 700, cursor: !quote || quoting || saving ? 'not-allowed' : 'pointer', opacity: !quote || quoting ? 0.6 : 1 }}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

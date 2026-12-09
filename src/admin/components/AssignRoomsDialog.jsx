import React, { useEffect, useMemo, useState } from 'react';
import { staffApi } from '../lib/staffApi';
import { getRoomDisplayRates, getRoomMaximumGuests } from '../../lib/bookingPricing';
import { CORPORATE_FEATURE_ROWS, CORPORATE_OVERNIGHT_TIME_SLOTS, getCorporateNights, isCorporateFeatureIncluded } from '../../lib/corporatePackages';
import { formatClock24 } from '../../lib/bookedTimes';
import { money } from '../lib/money';
import { getCollectionSnapshot } from '../lib/liveCollection';
import { roomHasStairs } from '../../lib/roomAccess';

const addDays = (key, days) => {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

// Picks rooms for a corporate / group booking. Shows the package inclusions,
// the rooms free on the group's dates and how many guests they hold.
// "Suggest rooms" picks the fewest free rooms that fit everyone. Rooms are
// optional and can be for only part of the group.
// With stayLonger, the group also stays longer: a day tour becomes an
// overnight stay, or an overnight group adds nights. Staff pick the new
// check-out and the rooms for the night; the package fee stays the same and
// the rooms are charged for the new stay.
export default function AssignRoomsDialog({ reservation, colors, onClose, onSaved, stayLonger = false }) {
  const { CARD, CARD2, BORDER, TEXT, MUTED, ACCENT = '#9cb56f', ACCENT_TEXT = '#0a1a0a' } = colors;
  const guests = Number(reservation.totalGuests || reservation.adults || 0);
  const checkIn = String(reservation.checkIn || '').slice(0, 10);
  const wasTour = reservation.roomBookingType === 'daytour';
  const currentOut = String(reservation.checkOut || reservation.checkIn || '').slice(0, 10);
  const minOut = wasTour ? addDays(checkIn, 1) : addDays(currentOut, 1);
  const [newOut, setNewOut] = useState(minOut);
  const [slotId, setSlotId] = useState(wasTour ? 'morning' : '');
  // How many of the group stay the night (the rest go home).
  const [staying, setStaying] = useState(() => String(Number(reservation.overnightGuests) || guests || ''));
  const stayingCount = Number(staying);
  const stayingOk = Number.isInteger(stayingCount) && stayingCount >= 1 && (!guests || stayingCount <= guests);
  const checkOut = stayLonger ? newOut : currentOut;
  const nights = stayLonger ? getCorporateNights('overnight', checkIn, newOut) || 1 : Number(reservation.nights) || 1;
  const roomRateKind = !stayLonger && wasTour ? 'daytour' : 'overnight';
  const [quote, setQuote] = useState(null);
  const assigned = useMemo(() => (Array.isArray(reservation.assignedRooms) ? reservation.assignedRooms : []), [reservation.assignedRooms]);
  const [rooms, setRooms] = useState([]);
  const [freeIds, setFreeIds] = useState(null);
  const [picked, setPicked] = useState(() => assigned.map(item => item.roomId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      getCollectionSnapshot('rooms'),
      fetch(`/api/room-availability?${new URLSearchParams({ startDate: checkIn, endDate: checkOut })}`).then(r => r.json()),
    ]).then(([snap, availability]) => {
      if (!active) return;
      setRooms(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      const availableIds = availability.availableRoomIds || [];
      setFreeIds(availableIds);
      setPicked(current => current.filter(id => assigned.some(item => item.roomId === id) || availableIds.includes(id)));
    }).catch(() => { if (active) { setFreeIds([]); setError('Could not load the rooms. Try again.'); } });
    return () => { active = false; };
  }, [assigned, checkIn, checkOut]);

  // Rooms this group already holds count as free for it.
  const choices = rooms
    .filter(room => assigned.some(item => item.roomId === room.id) || (freeIds || []).includes(room.id))
    .map(room => ({ room, max: getRoomMaximumGuests(room) || 0 }))
    .sort((a, b) => b.max - a.max || String(a.room.roomNumber).localeCompare(String(b.room.roomNumber), undefined, { numeric: true }));
  const capacity = choices.filter(c => picked.includes(c.room.id)).reduce((sum, c) => sum + c.max, 0);
  const inclusions = CORPORATE_FEATURE_ROWS.filter(row => isCorporateFeatureIncluded(reservation.packageId, nights, row.id, { hasRooms: picked.length > 0 }));
  const wholeProperty = inclusions.some(row => row.id === 'whole-property');
  const stepFree = Boolean(reservation.stepFree);
  const eligibleChoices = choices.filter(({ room }) => !stepFree || !roomHasStairs(room));

  const suggest = () => {
    const next = [];
    let total = 0;
    for (const c of eligibleChoices) {
      if (total >= guests) break;
      next.push(c.room.id);
      total += c.max;
    }
    setPicked(next);
  };
  const toggle = id => setPicked(current => (
    current.includes(id) ? current.filter(x => x !== id) : [...current, id]
  ));

  const stayChange = stayLonger ? { checkOut: newOut, overnightGuests: stayingCount, ...(slotId ? { scheduleOption: slotId } : {}) } : undefined;
  const datesOk = !stayLonger || (newOut >= minOut && (!wasTour || slotId) && stayingOk);
  // Price of the rooms for the new stay (stay longer only).
  useEffect(() => {
    if (!stayLonger) return undefined;
    setQuote(null);
    if (!datesOk || !picked.length) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      staffApi('staff-billing', { action: 'assign-corporate-rooms', reservationId: reservation.id, roomIds: picked, stepFree, stayChange, preview: true })
        .then(result => { if (active) { setQuote(result); setError(''); } })
        .catch(err => { if (active) setError(err.message || 'The room price could not be worked out.'); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
    // stayChange is rebuilt from newOut / slotId each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stayLonger, datesOk, picked, newOut, slotId, stayingCount, reservation.id, stepFree]);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await staffApi('staff-billing', {
        action: 'assign-corporate-rooms',
        reservationId: reservation.id,
        roomIds: picked,
        stepFree,
        ...(stayChange ? { stayChange } : {}),
      });
      onSaved?.(result);
    } catch (saveError) {
      setError(saveError.message || 'The rooms could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const btn = { border: `1px solid ${BORDER}`, background: 'transparent', color: TEXT, borderRadius: 9, padding: '9px 14px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' };
  return (
    <div role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', zIndex: 1100, display: 'grid', placeItems: 'center', padding: 16 }}>
      <section role="dialog" aria-modal="true" aria-label="Assign rooms"
        style={{ background: CARD, color: TEXT, width: '100%', maxWidth: 640, maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', borderRadius: 16, padding: 20, border: `1px solid ${BORDER}` }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>{stayLonger ? (wasTour ? 'Stay overnight' : 'Add nights') : 'Assign rooms'} · {reservation.companyName || reservation.guestName}</div>
        <div style={{ fontSize: 12, color: MUTED, margin: '2px 0 12px' }}>
          {reservation.packageName} · {guests} guests · {checkIn}{checkOut !== checkIn ? ` → ${checkOut}` : ''}
        </div>

        {stayLonger && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, background: CARD2, borderRadius: 10, padding: 12, marginBottom: 12 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: MUTED }}>
              New check-out date
              <input type="date" value={newOut} min={minOut} onChange={e => setNewOut(e.target.value)}
                style={{ border: `1px solid ${BORDER}`, background: CARD, color: TEXT, borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit' }} />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: MUTED }}>
              Check-out time
              <select value={slotId} onChange={e => setSlotId(e.target.value)}
                style={{ border: `1px solid ${BORDER}`, background: CARD, color: TEXT, borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit' }}>
                {!wasTour && <option value="">Keep {reservation.checkOutTime || 'the current time'}</option>}
                {CORPORATE_OVERNIGHT_TIME_SLOTS.map(slot => <option key={slot.id} value={slot.id}>{formatClock24(slot.checkOut)} ({slot.label})</option>)}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: MUTED }}>
              Guests staying overnight
              <input type="number" min={1} max={guests || undefined} step={1} value={staying} onChange={e => setStaying(e.target.value)}
                style={{ border: `1px solid ${stayingOk ? BORDER : '#dc2626'}`, background: CARD, color: TEXT, borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit' }} />
              <span style={{ fontSize: 11 }}>{stayingOk ? `of ${guests || '?'} in the group · only these count in tonight’s guest total` : `Enter 1 to ${guests || 'the group size'}.`}</span>
            </label>
            <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: MUTED }}>
              The package fee stays the same. Only the rooms below are charged, at their overnight rate for {nights} night{nights === 1 ? '' : 's'}. Choose rooms for the guests who are staying; it doesn’t have to be everyone.
            </div>
          </div>
        )}

        <div style={{ background: CARD2, borderRadius: 10, padding: 12, fontSize: 12, marginBottom: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Included in this package</div>
          {inclusions.length ? inclusions.map(row => <div key={row.id}>✓ {row.label}</div>) : <div style={{ color: MUTED }}>No extra inclusions.</div>}
          <div style={{ color: MUTED, marginTop: 6 }}>
            {wholeProperty
              ? 'Bamboo Flex may request whole-property rental; the rental charge is confirmed separately by the resort. Any selected rooms are billed at their published room rates.'
              : 'Rooms are optional. Every room selected for the group is billed separately at its published room rate.'}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: !picked.length ? MUTED : capacity >= guests ? '#16a34a' : TEXT }}>
            {picked.length ? `${picked.length} room${picked.length === 1 ? '' : 's'} · beds for ${capacity} of ${guests} guests` : 'No rooms selected · no room charge'}
            {picked.length > 0 && capacity < guests && <div style={{ fontSize: 11, fontWeight: 400, color: MUTED }}>Fine if only part of the group needs rooms.</div>}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={suggest} disabled={!choices.length} style={btn}>Suggest rooms</button>
            {wholeProperty && <button type="button" onClick={() => {
              const allIds = eligibleChoices.map(c => c.room.id);
              setPicked(allIds);
            }} style={btn}>Select all free rooms · charges apply</button>}
            <button type="button" onClick={() => setPicked([])} style={btn}>Clear</button>
          </div>
        </div>

        {freeIds === null ? (
          <div style={{ fontSize: 12, color: MUTED, padding: 12 }}>Checking which rooms are free…</div>
        ) : choices.length === 0 ? (
          <div style={{ fontSize: 12, color: MUTED, padding: 12 }}>No rooms are free on these dates.</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8 }}>
            {eligibleChoices.map(({ room, max }) => {
              const on = picked.includes(room.id);
              const roomRate = getRoomDisplayRates(room)[roomRateKind];
              return (
                <div key={room.id} style={{ border: `2px solid ${on ? ACCENT : BORDER}`, background: on ? `${ACCENT}22` : CARD2, color: TEXT, borderRadius: 10, padding: 10 }}>
                  <button type="button" onClick={() => toggle(room.id)} aria-pressed={on}
                    style={{ textAlign: 'left', width: '100%', border: 0, background: 'transparent', color: TEXT, padding: 0, cursor: 'pointer', fontFamily: 'inherit' }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{on ? '✓ ' : ''}Room {room.roomNumber}{on ? ' · charged separately' : ''}</div>
                    <div style={{ fontSize: 11, color: MUTED }}>{room.type} · up to {max || '?'} guests</div>
                    <div style={{ fontSize: 11, color: MUTED }}>{roomRate > 0 ? `₱${roomRate.toLocaleString()} / ${roomRateKind === 'daytour' ? 'day' : 'night'}` : 'Rate confirmed by resort'}</div>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {stayLonger && picked.length > 0 && datesOk && (
          <div style={{ fontSize: 12, marginTop: 12, background: CARD2, borderRadius: 10, padding: 12 }}>
            {quote
              ? <><strong>Rooms for the new stay: {money(quote.roomsTotal)}</strong>{quote.difference > 0 ? ` (+${money(quote.difference)} to collect)` : ''}<div style={{ color: MUTED }}>Check-out {quote.checkOut}{quote.checkOutTime ? `, ${quote.checkOutTime}` : ''} · package fee unchanged.</div></>
              : !error && <span style={{ color: MUTED }}>Working out the room price…</span>}
          </div>
        )}
        {error && <div role="alert" style={{ color: '#dc2626', fontSize: 12, marginTop: 10 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} style={btn}>Cancel</button>
          {(() => {
            const blocked = busy || (stayLonger && (!datesOk || !picked.length || !quote));
            return (
              <button type="button" onClick={save} disabled={blocked}
                style={{ ...btn, background: ACCENT, color: ACCENT_TEXT, border: 0, fontWeight: 700, opacity: blocked ? 0.6 : 1 }}>
                {busy ? 'Saving…' : stayLonger ? (wasTour ? 'Stay overnight' : 'Add nights') : 'Save rooms'}
              </button>
            );
          })()}
        </div>
      </section>
    </div>
  );
}

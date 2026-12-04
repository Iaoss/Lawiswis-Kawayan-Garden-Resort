import React, { useEffect, useMemo, useRef, useState } from 'react';
import { playNotificationSound, unlockUiSounds } from '../lib/uiSounds';
import { Timestamp, collection, query, where } from 'firebase/firestore';
import { db } from '../../firebase/firebase';
import NotificationButton from '../../components/ui/notification-button';
import { PulsingDot } from './TopbarControls';
import { pushToast, variantForNotification } from '../lib/staffToasts';
import {
  ACTIVE_MODIFICATION_STATUSES,
  ACTIVE_REFUND_STATUSES,
  NEW_BOOKING_DAYS,
  buildBookingNotifications,
  formatNotificationTime,
  buildChatNotifications,
  buildPaymentNotifications,
} from '../lib/bookingNotifications';
import { roomCleaningNotifications, roomNotReadyNotifications } from '../lib/roomReadiness';
import { manilaDateKey } from '../../lib/reservationStatus';
import { subscribeCollection, subscribeLive } from '../lib/liveCollection';

// Bell in the staff top bar (admin and receptionist). Each notification card
// is one button: clicking anywhere on it opens that booking.

const READ_KEY = 'lkgr_read_notifications';

function loadReadIds() {
  try {
    const raw = localStorage.getItem(READ_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
function saveReadIds(ids) {
  try { localStorage.setItem(READ_KEY, JSON.stringify(ids)); } catch { /* storage unavailable */ }
}

const playSound = playNotificationSound;

// Live bookings that may need a notification. Several small queries instead
// of one filtered one, so nothing slips through: new bookings of any type
// and status, plus every open request.
function useNotificationReservations() {
  const [sources, setSources] = useState({});
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const since = Timestamp.fromMillis(Date.now() - NEW_BOOKING_DAYS * 86400000);
    const reservations = collection(db, 'reservations');
    const queries = {
      recent: query(reservations, where('createdAt', '>=', since)),
      cancellations: query(reservations, where('cancellationRequested', '==', true)),
      refunds: query(reservations, where('refundRequestStatus', 'in', ACTIVE_REFUND_STATUSES)),
      changes: query(reservations, where('modificationRequest.status', 'in', ACTIVE_MODIFICATION_STATUSES)),
      replies: query(reservations, where('unpaidFollowUp.guestReply', 'in', ['yes', 'no'])),
      checkedIn: query(reservations, where('status', '==', 'checked-in')),
      holdConflicts: query(reservations, where('holdConflict', '==', true)),
      // Government "pay later" bills, for payment-due reminders.
      agency: query(reservations, where('chargeToAgency', '==', true)),
      // Today's arrivals, to warn when their room is still being cleaned.
      arrivingToday: query(reservations, where('checkIn', '>=', manilaDateKey()), where('checkIn', '<=', `${manilaDateKey()}`)),
    };
    const loaded = new Set();
    // Shared live feeds: switching staff pages reuses them instead of
    // reading every matching booking again.
    const day = manilaDateKey();
    const stops = Object.entries(queries).map(([key, q]) => subscribeLive(`bell:${key}${key === 'arrivingToday' ? `:${day}` : ''}`, () => q, snapshot => {
      setSources(current => ({ ...current, [key]: snapshot.docs.map(d => ({ id: d.id, ...d.data() })) }));
      loaded.add(key);
      if (loaded.size === Object.keys(queries).length) setReady(true);
    }, error => {
      console.error(`Notification feed "${key}" failed:`, error);
      loaded.add(key);
      if (loaded.size === Object.keys(queries).length) setReady(true);
    }));
    return () => stops.forEach(stop => stop());
  }, []);

  // One entry per booking (the same booking can match several queries).
  const reservations = useMemo(() => {
    const byId = new Map();
    Object.values(sources).flat().forEach(r => byId.set(r.id, r));
    return [...byId.values()];
  }, [sources]);

  return { reservations, ready };
}

const toMillis = value => (value?.toMillis ? value.toMillis() : value?.seconds ? value.seconds * 1000 : value ? new Date(value).getTime() || 0 : 0);

// Unanswered contact inquiries and unread inbox emails from the last week.
// Each feed is optional: receptionists only get inquiries when an admin gave
// them that page, and only admins read the inbox.
function useMessageNotifications({ prefix, showInquiries, showEmails, feedbackPath }) {
  const [inquiries, setInquiries] = useState([]);
  const [emails, setEmails] = useState([]);
  const [feedback, setFeedback] = useState([]);
  const [locks, setLocks] = useState([]);

  // Staff accounts locked after too many wrong passwords (admins only).
  useEffect(() => {
    if (prefix !== '/admin') { setLocks([]); return undefined; }
    return subscribeLive('bell:locks', () => query(collection(db, 'notifications'), where('type', '==', 'login-locked')),
      snapshot => setLocks(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => setLocks([]));
  }, [prefix]);

  // Guest feedback from the last week that staff haven't read yet. Low
  // ratings (1–2★) show as "Unhappy Guest" so staff can follow up quickly.
  useEffect(() => {
    const since = Timestamp.fromMillis(Date.now() - NEW_BOOKING_DAYS * 86400000);
    return subscribeLive('bell:feedback', () => query(collection(db, 'feedback'), where('createdAt', '>=', since)),
      snapshot => setFeedback(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => setFeedback([]));
  }, []);

  useEffect(() => {
    if (!showInquiries) { setInquiries([]); return undefined; }
    const since = Timestamp.fromMillis(Date.now() - NEW_BOOKING_DAYS * 86400000);
    return subscribeLive('bell:contacts', () => query(collection(db, 'contacts'), where('createdAt', '>=', since)),
      snapshot => setInquiries(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => setInquiries([]));
  }, [showInquiries]);

  useEffect(() => {
    if (!showEmails) { setEmails([]); return undefined; }
    return subscribeLive('emails:inbox-unread', () => query(collection(db, 'emails'), where('folder', '==', 'inbox'), where('read', '==', false)),
      snapshot => setEmails(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => setEmails([]));
  }, [showEmails]);

  return useMemo(() => {
    const weekAgo = Date.now() - NEW_BOOKING_DAYS * 86400000;
    const inquiryItems = inquiries
      .filter(item => item.status !== 'answered')
      .map(item => ({
        id: `inquiry_${item.id}`,
        icon: 'ti-mail-question',
        badge: 'Contact Inquiry',
        message: `${item.name || item.email || 'Website visitor'} · ${item.subject || 'General Inquiry'}`,
        details: String(item.message || '').slice(0, 110) || item.email || '',
        timeMs: toMillis(item.createdAt),
        path: `${prefix}/contact-inquiries`,
      }));
    const emailItems = emails
      .filter(item => toMillis(item.date) >= weekAgo)
      .map(item => ({
        id: `email_${item.id}`,
        icon: 'ti-mail',
        badge: 'New Email',
        message: `${item.fromName || item.from || 'Unknown sender'} · ${item.subject || '(no subject)'}`,
        details: String(item.snippet || '').slice(0, 110),
        timeMs: toMillis(item.date),
        path: `${prefix}/email`,
      }));
    const feedbackItems = feedback
      .filter(item => Number(item.rating) > 0 && !item.read)
      .map(item => ({
        id: Number(item.rating) <= 2 ? `negative-feedback_${item.id}` : `feedback_${item.id}`,
        icon: Number(item.rating) <= 2 ? 'ti-mood-sad' : 'ti-message-star',
        badge: Number(item.rating) <= 2 ? `Unhappy Guest · ${Number(item.rating)}★` : `New Feedback · ${Number(item.rating)}★`,
        message: `${item.isAnonymous ? 'Anonymous guest' : (item.guestName || 'A guest')}${item.roomName ? ` · ${item.roomName}` : ''}`,
        details: String(item.comment || 'No comment left.').slice(0, 110),
        timeMs: toMillis(item.createdAt),
        path: feedbackPath || `${prefix}/feedback`,
      }));
    const lockItems = locks
      .filter(item => toMillis(item.createdAt) >= weekAgo && !item.resolved)
      .map(item => ({
        id: `login-locked_${item.id}`,
        icon: 'ti-lock',
        badge: 'Account Locked',
        message: `${item.name || item.email || 'A staff account'} · 5 wrong passwords`,
        details: `${item.email || ''} · locked for 15 minutes. If it wasn't them, reset the password in Users.`,
        timeMs: toMillis(item.createdAt),
        path: `${prefix}/users`,
      }));
    return [...inquiryItems, ...emailItems, ...feedbackItems, ...lockItems];
  }, [inquiries, emails, feedback, locks, prefix, feedbackPath]);
}

// Payments from the last week (shared live feed, see liveCollection.js).
function usePaymentFeed() {
  const [payments, setPayments] = useState([]);
  useEffect(() => {
    const since = Timestamp.fromMillis(Date.now() - NEW_BOOKING_DAYS * 86400000);
    return subscribeLive('bell:payments', () => query(collection(db, 'payments'), where('createdAt', '>=', since)),
      snapshot => setPayments(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
      () => setPayments([]));
  }, []);
  return payments;
}

// Guest chats with unread messages, and when each first became unread
// (remembered in this browser so the bot's reply isn't a second alert).
const CHAT_SINCE_KEY = 'lkgr_bell_chat_since';
function readChatSince() {
  try { return JSON.parse(window.localStorage.getItem(CHAT_SINCE_KEY) || '{}') || {}; } catch { return {}; }
}
function useUnreadChats() {
  const [conversations, setConversations] = useState([]);
  const [unreadSince, setUnreadSince] = useState(readChatSince);
  useEffect(() => subscribeLive('conversations:unread', () => query(collection(db, 'conversations'), where('unread', '==', true)),
    snapshot => setConversations(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
    () => setConversations([])), []);
  useEffect(() => {
    setUnreadSince(previous => {
      const next = {};
      conversations.forEach(c => {
        const at = c.lastMessageAt?.toMillis ? c.lastMessageAt.toMillis() : 0;
        // Wait for the server time before remembering it.
        if (previous[c.id]) next[c.id] = previous[c.id];
        else if (at) next[c.id] = at;
      });
      const same = Object.keys(next).length === Object.keys(previous).length
        && Object.keys(next).every(id => next[id] === previous[id]);
      if (same) return previous;
      try { window.localStorage.setItem(CHAT_SINCE_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
      return next;
    });
  }, [conversations]);
  // Chats waiting for their server time aren't shown yet.
  return { conversations: conversations.filter(c => unreadSince[c.id]), unreadSince };
}

// Upcoming dates where the resort is full or nearly full (250 guests at a
// time). Checked every 5 minutes while the portal is open.
function useCapacityAlerts(prefix) {
  const [items, setItems] = useState([]);
  useEffect(() => {
    let active = true;
    const load = () => fetch('/api/occupancy?alerts=1')
      .then(response => (response.ok ? response.json() : null))
      .then(data => {
        if (!active || !data) return;
        const seenAt = Date.now();
        setItems((data.dates || []).map(day => {
          const when = new Date(`${day.date}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
          return {
            id: day.full ? `resort-full_${day.date}` : `resort-near-full_${day.date}`,
            icon: day.full ? 'ti-ban' : 'ti-users',
            badge: day.full ? 'Resort Full' : 'Resort Nearly Full',
            message: `${when} · ${day.peak} of ${day.max} guests`,
            details: day.full
              ? 'The 250-guest limit is reached: new bookings for this date are blocked.'
              : `Only ${day.remaining} place${day.remaining === 1 ? '' : 's'} left before the 250-guest limit.`,
            timeMs: seenAt,
            path: `${prefix}/reservations`,
          };
        }));
      })
      .catch(() => {});
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 5 * 60000);
    return () => { active = false; clearInterval(timer); };
  }, [prefix]);
  return items;
}

const QUICK_LINKS = {
  '/admin': [
    { label: 'Bookings', icon: 'ti-calendar-event', path: '/admin/reservations', bg: 'rgba(200,240,110,0.1)', color: '#8fb83a' },
    { label: 'Payments', icon: 'ti-credit-card', path: '/admin/payments', bg: 'rgba(251,191,36,0.1)', color: '#d97706' },
    { label: 'Messages', icon: 'ti-message-circle-2', path: '/admin/messages', bg: 'rgba(167,139,250,0.1)', color: '#7c5ce0' },
  ],
  '/receptionist': [
    { label: 'Bookings', icon: 'ti-calendar-event', path: '/receptionist/reservations', bg: 'rgba(200,240,110,0.1)', color: '#8fb83a' },
    { label: 'Billing', icon: 'ti-receipt', path: '/receptionist/billing', bg: 'rgba(251,191,36,0.1)', color: '#d97706' },
    { label: 'Messages', icon: 'ti-message-circle-2', path: '/receptionist/messages', bg: 'rgba(167,139,250,0.1)', color: '#7c5ce0' },
  ],
};

export default function NotificationBell({ dark, accent, soundAlerts, prefix = '/admin', showInquiries = false, showEmails = false, feedbackPath = '' }) {
  const [open, setOpen] = useState(false);
  const [readIds, setReadIds] = useState(loadReadIds);
  const [now, setNow] = useState(() => Date.now());
  const { reservations, ready } = useNotificationReservations();
  const seededRef = useRef(false);
  const knownRef = useRef(new Set());
  const dotRef = useRef(new Set());

  // Arm Web Audio on the first user gesture so the next alert can chime on
  // mobile browsers, which block audio until the page has been interacted with.
  useEffect(() => {
    const unlock = () => unlockUiSounds();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Keeps "5 min ago" labels and the 7-day window current.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  const messageItems = useMessageNotifications({ prefix, showInquiries, showEmails, feedbackPath });
  // Room status, to warn when a room is still being cleaned on arrival day.
  const [rooms, setRooms] = useState([]);
  useEffect(() => subscribeCollection('rooms',
    snapshot => setRooms(snapshot.docs.map(d => ({ id: d.id, ...d.data() }))),
    () => setRooms([])), []);
  const payments = usePaymentFeed();
  const capacityItems = useCapacityAlerts(prefix);
  const { conversations, unreadSince } = useUnreadChats();
  const notifications = useMemo(() => {
    const notReadyRooms = roomNotReadyNotifications(rooms, reservations, { todayKey: manilaDateKey(new Date(now)), prefix, now });
    const roomsWithArrivals = new Set(notReadyRooms.map(item => item.roomId));
    return [
      ...notReadyRooms,
      ...roomCleaningNotifications(rooms, { prefix, now }).filter(item => !roomsWithArrivals.has(item.roomId)),
      ...buildBookingNotifications(reservations, { prefix, now }),
      ...buildPaymentNotifications(payments, { prefix, now }),
      ...buildChatNotifications(conversations, unreadSince, { prefix }),
      ...capacityItems,
      ...messageItems,
    ].sort((a, b) => (b.timeMs || 0) - (a.timeMs || 0));
  }, [reservations, rooms, prefix, now, messageItems, payments, conversations, unreadSince, capacityItems]);
  const unread = notifications.filter(n => !readIds.includes(n.id)).length;

  // Chime only for items that arrive after the first full load and haven't
  // been read. Nothing plays on page load or navigation.
  useEffect(() => {
    if (!ready) return;
    const ids = notifications.map(n => n.id);
    if (!seededRef.current) {
      seededRef.current = true;
      knownRef.current = new Set(ids);
      return;
    }
    const fresh = ids.filter(id => !knownRef.current.has(id) && !readIds.includes(id));
    ids.forEach(id => knownRef.current.add(id));
    if (fresh.length > 0 && soundAlerts) playSound();
    // Each new item also pops up in the corner (see StaffToaster).
    notifications.filter(n => fresh.includes(n.id)).slice(0, 4).forEach(n => pushToast({
      id: n.id,
      variant: variantForNotification(n.id),
      title: n.badge,
      description: [n.message, n.details].filter(Boolean).join(' · '),
      path: n.bookingId ? `${n.path}?booking=${encodeURIComponent(n.bookingId)}` : n.path,
      actionLabel: n.bookingId ? 'Open booking' : 'Open',
    }));
  }, [ready, notifications, readIds, soundAlerts]);

  const markRead = ids => {
    setReadIds(previous => {
      const next = Array.from(new Set([...previous, ...ids])).slice(-500);
      saveReadIds(next);
      return next;
    });
  };

  const toggleOpen = () => {
    const next = !open;
    if (next) {
      // Keep the "new" dots while the panel is open, but clear the badge.
      dotRef.current = new Set(notifications.filter(n => !readIds.includes(n.id)).map(n => n.id));
      markRead(notifications.map(n => n.id));
    }
    setOpen(next);
  };

  const openItem = n => {
    markRead([n.id]);
    setOpen(false);
    window.location.href = n.bookingId ? `${n.path}?booking=${encodeURIComponent(n.bookingId)}` : n.path;
  };

  const c = {
    accent: accent || '#9cb56f',
    panel: dark ? '#1c1c1c' : '#ffffff',
    border: dark ? '#282827' : '#e5e7eb',
    text: dark ? '#e8e8d8' : '#111827',
    muted: dark ? '#8a8a7a' : '#6b7280',
    faint: dark ? '#5a5a4a' : '#9ca3af',
    rowA: dark ? '#1c1c1c' : '#ffffff',
    rowB: dark ? '#202020' : '#f9fafb',
    hover: dark ? '#262624' : '#f1f5ee',
    iconBg: dark ? '#282827' : '#f3f4f6',
    btnBg: dark ? '#282827' : '#f3f4f6',
    btnBorder: dark ? '#383837' : '#e5e7eb',
  };

  return (
    <div style={{ position: 'relative' }}>
      <NotificationButton
        onClick={toggleOpen}
        aria-label={unread > 0 ? `Alerts (${unread} unread)` : 'Alerts'}
        aria-expanded={open}
        title="Alerts"
        icon={<i className="ti ti-bell" style={{ fontSize: '18px', color: c.text, flexShrink: 0 }} />}
        style={{
          position: 'relative', width: '38px', height: '38px', padding: 0, flexShrink: 0, borderRadius: '10px',
          border: `1px solid ${c.btnBorder}`, background: c.btnBg, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
        }}
      >
        {unread > 0 && <PulsingDot color={accent} />}
      </NotificationButton>

      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />
          <div role="dialog" aria-label="Notifications" style={{
            position: 'absolute', right: 0, top: '46px', width: 'min(360px, calc(100vw - 24px))',
            background: c.panel, borderRadius: '16px', border: `1px solid ${c.border}`,
            boxShadow: dark ? '0 20px 60px rgba(0,0,0,0.5)' : '0 20px 60px rgba(0,0,0,0.15)', zIndex: 200, overflow: 'hidden',
          }}>
            <div style={{ padding: '14px 16px', borderBottom: `1px solid ${c.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: '14px', color: c.text, fontFamily: "'Poppins', sans-serif", display: 'flex', alignItems: 'center', gap: '7px' }}>
                <i className="ti ti-bell" style={{ fontSize: '15px' }} />
                Notifications
                {notifications.length > 0 && <span style={{ fontSize: 11, fontWeight: 600, color: c.muted }}>({notifications.length})</span>}
              </div>
              <button type="button" onClick={() => setOpen(false)} style={{ background: 'none', border: 0, fontSize: '11px', color: c.accent, fontWeight: 600, cursor: 'pointer' }}>Close</button>
            </div>

            <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
              {!ready ? (
                <div style={{ textAlign: 'center', padding: '32px', color: c.muted, fontSize: '12px' }}>Loading…</div>
              ) : notifications.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', color: c.muted, fontSize: '12px' }}>
                  <i className="ti ti-bell-off" style={{ fontSize: '26px', display: 'block', marginBottom: '8px' }} />
                  Nothing new right now
                </div>
              ) : notifications.map((n, i) => {
                const isNew = dotRef.current.has(n.id);
                const rowBg = i % 2 === 0 ? c.rowA : c.rowB;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => openItem(n)}
                    aria-label={`${n.badge}: ${n.message}. ${n.bookingId ? 'Open booking' : 'Open'}.`}
                    onMouseEnter={event => { event.currentTarget.style.background = c.hover; }}
                    onMouseLeave={event => { event.currentTarget.style.background = rowBg; }}
                    style={{
                      width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer',
                      padding: '12px 16px', border: 0, borderBottom: `1px solid ${c.border}`, background: rowBg,
                      display: 'flex', gap: '12px', alignItems: 'flex-start', transition: 'background .12s',
                    }}
                  >
                    <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: c.iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <i className={`ti ${n.icon}`} style={{ fontSize: '17px', color: c.text }} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', borderRadius: 999, border: `1px solid ${c.accent}55`, background: `${c.accent}22`, color: c.text, fontSize: 10, fontWeight: 700, letterSpacing: '.03em', padding: '2px 8px', marginBottom: 6 }}>{n.badge}</span>
                      <div style={{ fontSize: '12px', fontWeight: 600, color: c.text }}>{n.message}</div>
                      <div style={{ fontSize: '11px', color: c.muted, marginTop: '2px', overflowWrap: 'anywhere' }}>{n.details}</div>
                      <div style={{ fontSize: '10px', color: c.faint, marginTop: 6 }}>{formatNotificationTime(n.timeMs, now)}</div>
                    </div>
                    {isNew
                      ? <span aria-label="New" style={{ width: '8px', height: '8px', borderRadius: '50%', background: c.accent, flexShrink: 0, marginTop: '4px' }} />
                      : <i className="ti ti-chevron-right" aria-hidden="true" style={{ color: c.faint, fontSize: 14, marginTop: 10 }} />}
                  </button>
                );
              })}
            </div>

            <div style={{ padding: '12px 16px', borderTop: `1px solid ${c.border}`, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              {(QUICK_LINKS[prefix] || QUICK_LINKS['/admin']).map(b => (
                <button key={b.label} type="button" onClick={() => { setOpen(false); window.location.href = b.path; }}
                  style={{ background: b.bg, color: b.color, border: `1px solid ${b.color}22`, borderRadius: '8px', padding: '10px 6px', fontSize: '10px', fontWeight: 600, cursor: 'pointer', fontFamily: "'Poppins', sans-serif", display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                  <i className={`ti ${b.icon}`} style={{ fontSize: '13px' }} />
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CalendarClock, Check, ChevronRight, Copy, Mail, MessageCircle, Phone, X, XCircle } from 'lucide-react';
import { MorphingModal } from '../../components/ui/morphing-modal.tsx';

// "Manage booking" on My Bookings: one button instead of a box of text and
// buttons. It opens a small window with the options; tapping one turns the
// same window into that option's page (morphing-modal.tsx).
// Guests can't move or cancel online: these pages say how, and connect them
// to the resort.

const DARK = '#1a3a1a';

function Header({ title, onClose, onBack }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 14 }}>
      {onBack ? (
        <button type="button" onClick={onBack} aria-label="Back" className="press" style={iconButton}><ArrowLeft size={16} /></button>
      ) : <span style={{ width: 28 }} />}
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#111', textAlign: 'center', flex: 1 }}>{title}</h2>
      <button type="button" onClick={onClose} aria-label="Close" className="press" style={iconButton}><X size={16} /></button>
    </div>
  );
}

const iconButton = { width: 28, height: 28, display: 'grid', placeItems: 'center', border: 0, borderRadius: '50%', background: 'rgba(17,17,17,0.05)', color: '#4b5563', cursor: 'pointer', padding: 0 };

function Row({ icon: Icon, label, hint, destructive, onClick, href, to, onNavigate }) {
  const style = {
    display: 'flex', alignItems: 'center', gap: 12, width: '100%', boxSizing: 'border-box', border: 0, borderRadius: 16, padding: '12px 14px',
    background: destructive ? 'rgba(185,28,28,0.08)' : 'rgba(26,58,26,0.05)', color: destructive ? '#b91c1c' : '#111',
    font: "600 13.5px 'Inter', sans-serif", textAlign: 'left', textDecoration: 'none', cursor: 'pointer',
  };
  const body = (
    <>
      <Icon size={17} aria-hidden="true" style={{ flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        {label}
        {hint && <span style={{ display: 'block', fontWeight: 400, fontSize: 11.5, color: destructive ? '#b91c1c' : '#6b7280', opacity: 0.9, marginTop: 1 }}>{hint}</span>}
      </span>
      <ChevronRight size={15} aria-hidden="true" style={{ opacity: 0.45, flex: 'none' }} />
    </>
  );
  if (to) return <Link to={to} onClick={onNavigate} className="press" style={style}>{body}</Link>;
  if (href) return <a href={href} className="press" style={style}>{body}</a>;
  return <button type="button" onClick={onClick} className="press" style={style}>{body}</button>;
}

const pill = (primary) => ({
  flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 40, border: 0, borderRadius: 999,
  background: primary ? DARK : 'rgba(17,17,17,0.06)', color: primary ? '#fff' : '#111', font: "600 13px 'Inter', sans-serif", textDecoration: 'none', cursor: 'pointer',
});

export default function ManageBooking({ booking, phone, email }) {
  const [view, setView] = useState(null);
  const [copied, setCopied] = useState(false);
  const reference = String(booking.bookingId || '').slice(0, 8).toUpperCase();
  const close = () => setView(null);
  const copyReference = async () => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* the reference is still shown on the card */ }
  };
  const p = { margin: '6px 0 0', color: '#4b5563', fontSize: 13, lineHeight: 1.6 };

  return (
    <>
      <button type="button" onClick={() => setView('options')} className="press"
        style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 8, border: '1px solid #d6dccf', borderRadius: 999, padding: '9px 16px', background: '#fff', color: DARK, font: "700 12.5px 'Inter', sans-serif", cursor: 'pointer' }}>
        Manage booking <ChevronRight size={14} aria-hidden="true" />
      </button>

      <MorphingModal viewId={view} onClose={close} label={`Manage booking #${reference}`}>
        {view === 'options' && (
          <div>
            <Header title={`Booking #${reference}`} onClose={close} />
            <div style={{ display: 'grid', gap: 8 }}>
              <Row icon={CalendarClock} label="Move my dates" onClick={() => setView('move')} />
              <Row icon={MessageCircle} label="Contact the resort" onClick={() => setView('contact')} />
              <Row icon={copied ? Check : Copy} label={copied ? 'Reference copied' : 'Copy booking reference'} hint={`#${reference}`} onClick={copyReference} />
              <Row icon={XCircle} label="Cancel booking" destructive onClick={() => setView('cancel')} />
            </div>
          </div>
        )}

        {view === 'move' && (
          <div>
            <Header title="Move my dates" onBack={() => setView('options')} onClose={close} />
            <CalendarClock size={22} color={DARK} aria-hidden="true" />
            <p style={p}>Our staff move bookings for you. Send them your booking reference <strong>#{reference}</strong> and the new dates you want. They check that the room is free and tell you about any fee under the <Link to="/cancellation-policy" onClick={close} style={{ color: DARK, fontWeight: 600 }}>cancellation policy</Link>.</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
              <button type="button" onClick={() => setView('contact')} className="press" style={pill(false)}>Other ways</button>
              <Link to="/chat" onClick={close} className="press" style={pill(true)}><MessageCircle size={15} aria-hidden="true" /> Chat with us</Link>
            </div>
          </div>
        )}

        {view === 'cancel' && (
          <div>
            <Header title="Cancel booking" onBack={() => setView('options')} onClose={close} />
            <XCircle size={22} color="#b91c1c" aria-hidden="true" />
            <p style={p}>To cancel, contact the resort with your reference <strong>#{reference}</strong>. Fees follow the <Link to="/cancellation-policy" onClick={close} style={{ color: DARK, fontWeight: 600 }}>cancellation policy</Link>:</p>
            <ul style={{ ...p, paddingLeft: 18, margin: '8px 0 0', listStyle: 'disc' }}>
              <li>30 days or more before arrival: no fee</li>
              <li>Less than 30 days before: 50% of the total</li>
              <li>Less than 7 days before, or on arrival: the full charge</li>
            </ul>
            <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
              <button type="button" onClick={() => setView('options')} className="press" style={pill(false)}>Keep booking</button>
              <button type="button" onClick={() => setView('contact')} className="press" style={{ ...pill(true), background: '#b91c1c' }}>Contact to cancel</button>
            </div>
          </div>
        )}

        {view === 'contact' && (
          <div>
            <Header title="Contact the resort" onBack={() => setView('options')} onClose={close} />
            <div style={{ display: 'grid', gap: 8 }}>
              <Row icon={Phone} label={`Call ${phone}`} href={`tel:${phone.replace(/\s/g, '')}`} />
              <Row icon={Mail} label="Email us" hint={email} href={`mailto:${email}?subject=${encodeURIComponent(`Booking #${reference}`)}`} />
              <Row icon={MessageCircle} label="Chat with us" to="/chat" onNavigate={close} />
            </div>
            <p style={{ ...p, fontSize: 12, marginTop: 12 }}>Give your booking reference <strong>#{reference}</strong> so we can find it quickly.</p>
          </div>
        )}
      </MorphingModal>
    </>
  );
}

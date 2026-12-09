import React, { useState } from 'react';
import { ACCESS_FEATURES, describeExpiry, getAccessFeature, getAccessRequestError } from '../../lib/staffAccess';
import { useStaffAccess } from '../lib/useStaffAccess';
import { staffApi } from '../lib/staffApi';

// Receptionist Settings → "Admin access": see the extra access you have and
// ask an admin for more. The admin approves it in User Management (Access).
export default function AccessRequestPanel({ t }) {
  const { user, grants } = useStaffAccess();
  const [features, setFeatures] = useState([]);
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState({ busy: false, error: '', sent: '' });
  const request = user?.accessRequest?.status === 'pending' ? user.accessRequest : null;
  const last = !request && ['approved', 'declined'].includes(user?.accessRequest?.status) ? user.accessRequest : null;
  const activeIds = grants.map(g => g.id);
  const requestable = ACCESS_FEATURES.filter(feature => !activeIds.includes(feature.id));

  const toggle = id => setFeatures(current => (current.includes(id) ? current.filter(f => f !== id) : [...current, id]));

  const send = async () => {
    const error = getAccessRequestError(features, reason);
    if (error) { setStatus({ busy: false, error, sent: '' }); return; }
    setStatus({ busy: true, error: '', sent: '' });
    try {
      await staffApi('staff-users', { action: 'request-access', features, reason: reason.trim() });
      setFeatures([]);
      setReason('');
      setStatus({ busy: false, error: '', sent: 'Request sent. An admin has been notified.' });
    } catch (sendError) {
      setStatus({ busy: false, error: sendError.message || 'The request could not be sent.', sent: '' });
    }
  };

  const cancel = async () => {
    setStatus({ busy: true, error: '', sent: '' });
    try {
      await staffApi('staff-users', { action: 'cancel-access-request' });
      setStatus({ busy: false, error: '', sent: 'Request cancelled.' });
    } catch (cancelError) {
      setStatus({ busy: false, error: cancelError.message || 'Could not cancel the request.', sent: '' });
    }
  };

  const card = { background: t.CARD, borderRadius: 16, border: `1px solid ${t.BORDER}`, padding: '16px 20px', marginBottom: 16 };
  const heading = { fontSize: 11, fontWeight: 700, color: t.MUTED, textTransform: 'uppercase', letterSpacing: '0.08em', margin: '0 0 10px' };
  const button = { border: 0, borderRadius: 10, padding: '9px 16px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' };

  return (
    <>
      <section style={card}>
        <h3 style={heading}>Your extra access</h3>
        {grants.length === 0
          ? <p style={{ margin: 0, fontSize: 13, color: t.SUBTEXT }}>None. You have the standard receptionist pages.</p>
          : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: t.TEXT, display: 'grid', gap: 4 }}>
              {grants.map(g => <li key={g.id}>{getAccessFeature(g.id)?.label || g.id} <span style={{ color: t.MUTED }}>· {describeExpiry(g.expiresMs)}</span></li>)}
            </ul>
          )}
      </section>

      <section style={card}>
        <h3 style={heading}>Request admin access</h3>
        {last && (
          <p style={{ margin: '0 0 10px', fontSize: 12, color: last.status === 'approved' ? '#16a34a' : '#dc2626' }}>
            Your last request ({last.features.map(id => getAccessFeature(id)?.label || id).join(', ')}) was {last.status}{last.decidedBy ? ` by ${last.decidedBy}` : ''}.
          </p>
        )}
        {request ? (
          <div style={{ display: 'grid', gap: 10 }}>
            <p style={{ margin: 0, fontSize: 13, color: t.TEXT }}>
              Waiting for an admin: <strong>{request.features.map(id => getAccessFeature(id)?.label || id).join(', ')}</strong>
            </p>
            {request.reason && <p style={{ margin: 0, fontSize: 12, color: t.SUBTEXT }}>Reason: {request.reason}</p>}
            <button type="button" disabled={status.busy} onClick={cancel} style={{ ...button, justifySelf: 'start', background: t.CARD2, color: t.TEXT, border: `1px solid ${t.BORDER}` }}>Cancel request</button>
          </div>
        ) : requestable.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: t.SUBTEXT }}>You already have every feature that can be shared.</p>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0, fontSize: 12, color: t.SUBTEXT }}>Pick what you need. An admin decides whether to allow it, and for how long.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
              {requestable.map(feature => (
                <label key={feature.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 10, border: `1px solid ${features.includes(feature.id) ? t.ACCENT : t.BORDER}`, background: t.CARD2, cursor: 'pointer' }}>
                  <input type="checkbox" checked={features.includes(feature.id)} onChange={() => toggle(feature.id)} style={{ marginTop: 3, accentColor: t.ACCENT }} />
                  <span>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: t.TEXT }}>{feature.label}</span>
                    <span style={{ display: 'block', fontSize: 11, color: t.MUTED }}>{feature.description}</span>
                  </span>
                </label>
              ))}
            </div>
            <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 600, color: t.SUBTEXT }}>Why do you need it?
              <textarea rows={2} maxLength={200} value={reason} onChange={event => setReason(event.target.value)} placeholder="e.g. Covering the admin's shift on Saturday"
                style={{ border: `1px solid ${t.BORDER}`, borderRadius: 10, padding: '9px 12px', fontSize: 13, fontFamily: 'inherit', background: t.CARD2, color: t.TEXT, resize: 'vertical' }} />
            </label>
            <button type="button" disabled={status.busy} onClick={send} style={{ ...button, justifySelf: 'start', background: t.ACCENT, color: t.ACCENT_TEXT }}>
              {status.busy ? 'Sending…' : 'Send request'}
            </button>
          </div>
        )}
        {status.error && <p role="alert" style={{ margin: '10px 0 0', fontSize: 12, color: '#dc2626' }}>{status.error}</p>}
        {status.sent && <p role="status" style={{ margin: '10px 0 0', fontSize: 12, color: '#16a34a' }}>{status.sent}</p>}
      </section>
    </>
  );
}

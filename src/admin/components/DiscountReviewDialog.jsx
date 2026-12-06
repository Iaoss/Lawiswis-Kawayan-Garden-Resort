import React, { useEffect, useState } from 'react';
import { staffApi } from '../lib/staffApi';
import { CHECK_METHODS, DISCOUNT_KINDS, PHILSYS_VERIFY_URL, PWD_VERIFY_URL, formatPwdId } from '../../lib/seniorPwdDiscount';
import { openIdLookup } from '../lib/idLookup';

// Staff review of the Senior / PWD IDs a guest sent with an online booking.
// Approving applies the discounts and gives the guest a payment link; the ID
// photos are deleted once a decision is made.
export default function DiscountReviewDialog({ reservation, colors: c, onClose, onDone }) {
  const [ids, setIds] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkMethod, setCheckMethod] = useState('');
  const [checked, setChecked] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [lookedUp, setLookedUp] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  // Copies the ID number as printed on the card (PWD numbers with dashes),
  // ready to paste into the DOH or PhilSys site.
  const copyIdNumber = async id => {
    const text = id.kind === 'pwd' ? formatPwdId(id.idNumber) : String(id.idNumber || '');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id.index);
      setTimeout(() => setCopiedId(current => (current === id.index ? null : current)), 2000);
    } catch {
      setError('Copying was blocked. Select the ID number and copy it.');
    }
  };

  useEffect(() => {
    let active = true;
    staffApi('discount-review', { action: 'view', reservationId: reservation.id })
      .then(data => { if (active) setIds(data.ids || []); })
      .catch(loadError => { if (active) { setIds([]); setError(loadError.message); } });
    return () => { active = false; };
  }, [reservation.id]);

  const decide = async action => {
    setBusy(true);
    setError('');
    try {
      const data = await staffApi('discount-review', action === 'approve'
        ? { action, reservationId: reservation.id, checkMethod, checked }
        : { action, reservationId: reservation.id, reason });
      setResult(data);
      onDone?.(data);
    } catch (decisionError) {
      setError(decisionError.message);
    } finally {
      setBusy(false);
    }
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(result.paymentUrl);
      setCopied(true);
    } catch { setError('Copy the link from the box below.'); }
  };

  const input = { width: '100%', boxSizing: 'border-box', border: `1px solid ${c.BORDER2}`, borderRadius: 8, padding: '9px 10px', background: c.CARD2, color: c.TEXT, fontFamily: 'inherit', fontSize: 12.5 };
  const button = { border: `1px solid ${c.BORDER2}`, borderRadius: 8, padding: '9px 14px', background: c.CARD2, color: c.TEXT, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5 };
  const primary = { ...button, border: 0, background: c.ACCENT, color: c.ACCENT_TEXT, fontWeight: 700 };
  const contact = result?.contact || {};
  const contactText = contact.method === 'Facebook Messenger' ? `Facebook: ${contact.link}` : contact.method === 'Phone' ? `Phone: ${contact.phone}` : contact.email ? `Email: ${contact.email}` : contact.phone ? `Phone: ${contact.phone}` : '';

  return (
    <div role="presentation" onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.55)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <section role="dialog" aria-modal="true" aria-labelledby="discount-review-title"
        style={{ width: '100%', maxWidth: 640, maxHeight: '90vh', overflowY: 'auto', background: c.CARD, border: `1px solid ${c.BORDER}`, borderRadius: 16, padding: 20, display: 'grid', gap: 14 }}>
        <div>
          <h2 id="discount-review-title" style={{ margin: 0, fontSize: 17, color: c.TEXT }}>Check Senior / PWD IDs</h2>
          <div style={{ fontSize: 12, color: c.MUTED }}>{reservation.guestName} · Room {reservation.roomNumber} · #{reservation.id.slice(0, 8).toUpperCase()}</div>
        </div>

        {result ? (
          <div style={{ display: 'grid', gap: 10, fontSize: 13, color: c.TEXT }}>
            <strong>{result.status === 'approved' ? 'ID approved. The discount is applied.' : 'ID rejected. No discount was applied.'}</strong>
            <div>Amount to pay: <strong>₱{Number(result.amount).toLocaleString()}</strong></div>
            {result.linkError && <div role="alert" style={{ color: '#b91c1c', fontWeight: 600 }}>{result.linkError}</div>}
            {!result.linkError && <div style={{ color: result.emailed ? '#15803d' : '#b45309', fontWeight: 600 }}>
              {result.emailed ? `The guest was emailed the result and payment link (${contact.email}).` : result.emailError || 'Contact the guest using their preferred method and share the payment link.'}
            </div>}
            {!result.emailed && contactText && <div>Contact the guest: <strong style={{ overflowWrap: 'anywhere' }}>{contactText}</strong></div>}
            {result.paymentUrl && <input readOnly aria-label="Payment link" value={result.paymentUrl} onFocus={event => event.target.select()} style={input} />}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              {result.paymentUrl && <button type="button" onClick={copyLink} style={button}>{copied ? 'Copied' : 'Copy payment link'}</button>}
              <button type="button" onClick={onClose} style={primary}>Done</button>
            </div>
          </div>
        ) : ids === null ? (
          <div role="status" style={{ fontSize: 13, color: c.MUTED }}>Loading the IDs…</div>
        ) : (
          <>
            {ids.map(id => (
              <article key={id.index} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, background: c.CARD2, border: `1px solid ${c.BORDER2}`, borderRadius: 12, padding: 12 }}>
                <a href={id.photo} target="_blank" rel="noopener noreferrer" title="Open the full photo" download={`id-${id.index + 1}.jpg`}>
                  <img src={id.photo} alt={`ID of ${id.holderName}`} style={{ display: 'block', width: '100%', maxHeight: 220, objectFit: 'contain', background: '#000', borderRadius: 8 }} />
                </a>
                <dl style={{ margin: 0, display: 'grid', gap: 6, fontSize: 12.5, color: c.TEXT }}>
                  {[['Type', DISCOUNT_KINDS[id.kind]?.label], ['Name', id.holderName], ['ID number', id.idNumber],
                    ...(id.birthDate ? [['Birth date', id.birthDate]] : []), ...(id.expiryDate ? [['Expiry', id.expiryDate]] : [])].map(([term, value]) => (
                    <div key={term}><dt style={{ fontSize: 10.5, color: c.MUTED }}>{term}</dt>
                      <dd style={{ margin: 0, fontWeight: 600, overflowWrap: 'anywhere', display: 'flex', alignItems: 'center', gap: 6 }}>
                        {value}
                        {term === 'ID number' && value && (
                          <button type="button" onClick={() => copyIdNumber(id)} aria-label={`Copy ID number ${value}`} title="Copy ID number"
                            style={{ border: `1px solid ${c.BORDER2}`, background: c.CARD, color: copiedId === id.index ? '#15803d' : c.TEXT, borderRadius: 7, width: 28, height: 28, display: 'inline-grid', placeItems: 'center', cursor: 'pointer', flex: '0 0 auto' }}>
                            <i className={`ti ${copiedId === id.index ? 'ti-check' : 'ti-copy'}`} aria-hidden="true" />
                          </button>
                        )}
                        {term === 'ID number' && copiedId === id.index && <span role="status" style={{ fontSize: 11, fontWeight: 500, color: '#15803d' }}>Copied</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {id.kind === 'pwd' && (
                    <button type="button" onClick={() => { openIdLookup(PWD_VERIFY_URL, formatPwdId(id.idNumber)); setLookedUp(id.index); }} style={{ ...button, flex: '1 1 180px' }}>
                      <i className="ti ti-search" aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />Check on DOH PWD registry
                    </button>
                  )}
                  <button type="button" onClick={() => { openIdLookup(PHILSYS_VERIFY_URL, ''); setLookedUp(null); }} style={{ ...button, flex: '1 1 180px' }}>
                    <i className="ti ti-id" aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />Check national ID (PhilSys)
                  </button>
                  {lookedUp === id.index && (
                    <div role="status" style={{ flexBasis: '100%', fontSize: 11.5, color: c.MUTED }}>ID number copied. Paste it (Ctrl+V) in the DOH search box.</div>
                  )}
                </div>
              </article>
            ))}
            <div style={{ fontSize: 11.5, color: c.MUTED }}>
              "No record found" on the DOH site does not mean a PWD ID is fake: many towns have not added their IDs yet. Senior IDs are made by each town, so there is no national list; check their national ID on PhilSys instead. The ID photos are deleted once you decide.
            </div>
            {rejecting ? (
              <label style={{ display: 'grid', gap: 5, fontSize: 12, fontWeight: 600, color: c.TEXT }}>Reason sent to the guest
                <input value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder="e.g. The photo is not readable" style={input} />
              </label>
            ) : (
              <>
                <label style={{ display: 'grid', gap: 5, fontSize: 12, fontWeight: 600, color: c.TEXT }}>How did you check the ID?
                  <select value={checkMethod} onChange={event => setCheckMethod(event.target.value)} style={input}>
                    <option value="">Choose…</option>
                    {Object.entries(CHECK_METHODS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
                  </select>
                </label>
                <label style={{ display: 'flex', gap: 8, fontSize: 12.5, color: c.TEXT }}>
                  <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} />
                  I checked each ID. The details match the photo. The guest must still show the ID on arrival.
                </label>
              </>
            )}
            {error && <div role="alert" style={{ fontSize: 12, color: '#dc2626' }}>{error}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" disabled={busy} onClick={onClose} style={button}>Close</button>
              {rejecting ? (
                <>
                  <button type="button" disabled={busy} onClick={() => setRejecting(false)} style={button}>Back</button>
                  <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => decide('reject')} style={{ ...primary, background: '#dc2626', color: '#fff', opacity: reason.trim().length < 3 ? 0.55 : 1 }}>{busy ? 'Saving…' : 'Reject and notify'}</button>
                </>
              ) : (
                <>
                  <button type="button" disabled={busy || !ids.length} onClick={() => setRejecting(true)} style={{ ...button, color: '#dc2626' }}>Reject</button>
                  <button type="button" disabled={busy || !checked || !checkMethod || !ids.length} onClick={() => decide('approve')} style={{ ...primary, opacity: !checked || !checkMethod ? 0.55 : 1 }}>{busy ? 'Saving…' : 'Approve and notify'}</button>
                </>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

// api/checkout-session-status.js
//
// Vercel serverless function. Runs server-side only — uses the same
// PAYMONGO_SECRET_KEY as create-checkout-session.js. Never put this key
// in any file under /src, never prefix it with VITE_.
//
// Looks up a checkout session directly from PayMongo and reports whether
// it's actually been paid. This exists so payment confirmation doesn't
// depend on the webhook firing — front desk can check on demand.

import { adminDb, FieldValue } from '../lib/firebaseAdmin';
import { recordPayMongoPayment } from '../lib/recordPayMongoPayment';
import { sendConfirmationEmailOnce } from '../lib/confirmationEmail';
import { sendPaymentReceipt } from '../lib/sendPaymentReceipt';
import { getPaymentLinkPayment, PAYMENT_LINK_ID } from '../lib/paymongoApi';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let { checkoutSessionId } = req.query || {};
  const { reservationId: lookupId } = req.query || {};

  // Given a booking instead, check the last PayMongo payment page opened
  // for it. The guest's "thank you" page and the staff booking view use
  // this, so a payment is recorded even when the webhook never arrives.
  if (!checkoutSessionId && lookupId !== undefined) {
    if (typeof lookupId !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(lookupId)) {
      return res.status(400).json({ error: 'A valid reservationId is required' });
    }
    if (!adminDb) return res.status(500).json({ error: 'The database is not configured' });
    try {
      const snap = await adminDb.collection('reservations').doc(lookupId).get();
      checkoutSessionId = snap.exists ? snap.data().lastCheckoutSession?.id : null;
    } catch (err) {
      console.error('Could not read the booking for a payment check:', err);
      return res.status(500).json({ error: 'Failed to check checkout session status' });
    }
    if (!checkoutSessionId) {
      return res.status(200).json({ status: 'none', amountPaid: null, recorded: false, receipt: null, receiptError: null });
    }
  }

  // Only a real PayMongo checkout id ("cs_…") or backup payment link id
  // ("link_…") may reach the PayMongo URLs below, so the secret-key request
  // can't be pointed at another endpoint.
  const isLink = typeof checkoutSessionId === 'string' && PAYMENT_LINK_ID.test(checkoutSessionId);
  if (typeof checkoutSessionId !== 'string' || (!isLink && !/^cs_[A-Za-z0-9]{8,64}$/.test(checkoutSessionId))) {
    return res.status(400).json({ error: 'A valid checkoutSessionId is required' });
  }

  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey) {
    return res.status(500).json({ error: 'PayMongo secret key is not configured' });
  }

  if (isLink) {
    try {
      const link = await getPaymentLinkPayment(checkoutSessionId);
      if (!link.paid) {
        return res.status(200).json({ status: link.archived ? 'expired' : 'unpaid', amountPaid: null, recorded: false, receipt: null, receiptError: null });
      }
      const reservationId = link.metadata.reservationId;
      if (!adminDb || !reservationId) {
        return res.status(502).json({ error: 'PayMongo confirmed payment but it could not be safely reconciled' });
      }
      const outcome = await recordAndNotify({
        reservationId,
        paymentId: link.paymentId,
        checkoutSessionId,
        amountPaid: link.amountPaid,
        paymentMethod: link.paymentMethod,
        paymentType: link.metadata.paymentType || '',
        modificationRequestId: link.metadata.modificationRequestId || null,
      });
      return res.status(200).json({ status: 'paid', amountPaid: link.amountPaid, ...outcome });
    } catch (err) {
      console.error('Payment link status check failed:', err);
      return res.status(502).json({ error: 'The payment status could not be checked. Please try again.' });
    }
  }

  try {
    const response = await fetch(`https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(checkoutSessionId)}`, {
      method: 'GET',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${secretKey}:`).toString('base64'),
      },
    });

    const responseText = await response.text();
    let json;
    try {
      json = responseText ? JSON.parse(responseText) : {};
    } catch {
      console.error('PayMongo returned invalid JSON:', responseText);
      return res.status(502).json({ error: 'PayMongo returned an invalid response' });
    }

    if (!response.ok) {
      console.error('PayMongo error:', json);
      return res.status(response.status).json({
        error: 'The payment status could not be checked. Please try again.',
      });
    }

    const attrs = json.data?.attributes || {};
    const paymentIntentStatus = attrs.payment_intent?.attributes?.status;
    const payments = attrs.payments || [];
    const paidPayment = payments.find(p => p.attributes?.status === 'paid');

    let status = 'unpaid';
    let amountPaid = null;

    if (paymentIntentStatus === 'succeeded' || paidPayment) {
      status = 'paid';
      const centavos = paidPayment?.attributes?.amount ?? attrs.payment_intent?.attributes?.amount;
      amountPaid = typeof centavos === 'number' ? centavos / 100 : null;
    } else if (attrs.expires_at && attrs.expires_at * 1000 < Date.now()) {
      status = 'expired';
    }

    let recorded = false;
    let receipt = null;
    let receiptError = null;
    if (status === 'paid') {
      const reservationId = attrs.metadata?.reservationId;
      const paymentId = paidPayment?.id;
      if (!adminDb || !reservationId || !paymentId || amountPaid === null) {
        return res.status(502).json({ error: 'PayMongo confirmed payment but it could not be safely reconciled' });
      }

      const payment = paidPayment.attributes;
      ({ recorded, receipt, receiptError } = await recordAndNotify({
        reservationId,
        paymentId,
        checkoutSessionId,
        amountPaid,
        paymentMethod: payment.source?.type || 'unknown',
        paymentType: attrs.metadata?.paymentType || '',
        modificationRequestId: attrs.metadata?.modificationRequestId || null,
      }));
    }

    return res.status(200).json({ status, amountPaid, recorded, receipt, receiptError });
  } catch (err) {
    console.error('checkout-session-status failed:', err);
    return res.status(500).json({ error: 'Failed to check checkout session status' });
  }
}

// Records a confirmed PayMongo payment and sends the confirmation and
// receipt emails. An email problem is reported, never thrown.
async function recordAndNotify(payment) {
  const { reservationId } = payment;
  const result = await recordPayMongoPayment(adminDb, FieldValue, payment);
  if (result.autoConfirmed) {
    try {
      await sendConfirmationEmailOnce(adminDb, FieldValue, reservationId);
    } catch (emailErr) {
      console.error('Auto-confirmation email failed:', emailErr);
    }
  }
  for (const linked of result.group || []) {
    try {
      await sendPaymentReceipt(adminDb, FieldValue, linked.paymentDocumentId);
      if (linked.autoConfirmed) await sendConfirmationEmailOnce(adminDb, FieldValue, linked.reservationId);
    } catch (emailErr) {
      console.error('Linked room email failed:', emailErr);
    }
  }
  let receipt = null;
  let receiptError = null;
  try {
    receipt = await sendPaymentReceipt(adminDb, FieldValue, result.paymentDocumentId);
  } catch (emailErr) {
    receiptError = emailErr.message || 'Payment receipt email failed to send.';
    console.error('PayMongo payment receipt email failed:', emailErr);
  }
  return { recorded: result.recorded, receipt, receiptError };
}

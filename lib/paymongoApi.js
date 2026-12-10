// Server-side reads from the PayMongo API, using the secret key.
// Used to double-check webhook events before recording a payment: the
// webhook says "paid", and we confirm it with PayMongo directly.

async function paymongoGet(path) {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey) throw new Error('PayMongo secret key is not configured.');
  const response = await fetch(`https://api.paymongo.com/v1/${path}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}` },
  });
  const text = await response.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { throw new Error('PayMongo returned an invalid response.'); }
  if (!response.ok) {
    const error = new Error(json.errors?.[0]?.detail || `PayMongo request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return json.data;
}

// Confirms with PayMongo that a payment really succeeded, and returns the
// amount PayMongo actually collected. Returns null when PayMongo says it
// wasn't paid (or doesn't belong to this reservation). Throws if PayMongo
// can't be reached, so the webhook is retried later.
export async function verifyPaidWithPayMongo({ checkoutSessionId, paymentId, reservationId }) {
  if (checkoutSessionId) {
    const session = await paymongoGet(`checkout_sessions/${encodeURIComponent(checkoutSessionId)}`);
    const attributes = session?.attributes || {};
    if (attributes.metadata?.reservationId !== reservationId) return null;
    const payments = attributes.payments || [];
    const payment = paymentId
      ? payments.find(item => item.id === paymentId)
      : payments.find(item => item.attributes?.status === 'paid');
    if (!payment || payment.attributes?.status !== 'paid') return null;
    return {
      paymentId: payment.id,
      amountPaid: Number(payment.attributes.amount || 0) / 100,
      paymentMethod: payment.attributes.source?.type || 'unknown',
      metadata: attributes.metadata || {},
    };
  }
  if (paymentId) {
    const payment = await paymongoGet(`payments/${encodeURIComponent(paymentId)}`);
    const attributes = payment?.attributes || {};
    if (attributes.status !== 'paid') return null;
    if (attributes.metadata?.reservationId && attributes.metadata.reservationId !== reservationId) return null;
    return {
      paymentId: payment.id,
      amountPaid: Number(attributes.amount || 0) / 100,
      paymentMethod: attributes.source?.type || 'unknown',
      metadata: attributes.metadata || {},
    };
  }
  return null;
}

export const PAYMENT_LINK_ID = /^link_[A-Za-z0-9]{8,64}$/;

// The backup payment page is a PayMongo Payment Link. Its details carry our
// metadata (reservationId etc.), and its payments are listed separately.
// Returns { paid: false, metadata } while unpaid, or the paid payment.
export async function getPaymentLinkPayment(linkId) {
  if (!PAYMENT_LINK_ID.test(String(linkId || ''))) throw new Error('Invalid payment link id.');
  const id = encodeURIComponent(linkId);
  const link = await paymongoGet(`payment_links/${id}`);
  const metadata = link?.metadata || link?.attributes?.metadata || {};
  const payments = await paymongoGet(`payment_links/${id}/payments?status=paid`);
  const paid = (Array.isArray(payments) ? payments : []).find(item => item?.status === 'paid' && item.payment_id);
  if (!paid) return { paid: false, metadata, archived: link?.status === 'archived' };
  // The link's payment list has no payment method, so read it from the
  // payment itself when PayMongo allows; it is only a label.
  let paymentMethod = 'payment_link';
  try {
    const payment = await paymongoGet(`payments/${encodeURIComponent(paid.payment_id)}`);
    paymentMethod = payment?.attributes?.source?.type || paymentMethod;
  } catch {
    // keep the generic label
  }
  return {
    paid: true,
    paymentId: paid.payment_id,
    amountPaid: Number(paid.amount || 0) / 100,
    paymentMethod,
    metadata,
  };
}

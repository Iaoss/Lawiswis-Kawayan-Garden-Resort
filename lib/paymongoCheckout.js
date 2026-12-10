const BASE_PAYMENT_METHODS = ['card', 'gcash', 'paymaya', 'grab_pay'];

// Each try asks PayMongo for a little less. Some accounts don't have every
// payment method turned on, and PayMongo then refuses the whole link (for
// example "Received non-200 response: 404"), so a refusal is retried with
// fewer methods and plainer details before giving up.
const ASCII = text => String(text || '').replace(/[^\x20-\x7E]+/g, ' ').replace(/\s+/g, ' ').trim();

export async function createPayMongoCheckoutSession(options) {
  const attempts = [
    ...(options.withQr ? [{ paymentMethods: [...BASE_PAYMENT_METHODS, 'qrph'] }] : []),
    { paymentMethods: BASE_PAYMENT_METHODS },
    { paymentMethods: ['card', 'gcash', 'paymaya'] },
    { paymentMethods: ['card', 'gcash'], plain: true },
    // One method at a time: an account with only some methods turned on
    // still gets a payment page.
    { paymentMethods: ['gcash'], plain: true },
    { paymentMethods: ['qrph'], plain: true },
    { paymentMethods: ['paymaya'], plain: true },
    { paymentMethods: ['card'], plain: true },
  ];
  const errors = [];
  for (const attempt of attempts) {
    try {
      return await createSession({
        ...options,
        paymentMethods: attempt.paymentMethods,
        ...(attempt.plain ? {
          guestName: '',
          guestEmail: '',
          description: ASCII(options.description).slice(0, 120) || `Reservation ${options.reservationId}`,
        } : {}),
      });
    } catch (error) {
      // Our own checks (no key, amount too small) won't change on a retry.
      if (error.local) throw error;
      errors.push(error.message);
      console.warn(`PayMongo checkout with ${attempt.paymentMethods.join(', ')} failed:`, error.message);
    }
  }
  // Backup payment page: when PayMongo won't open a checkout page at all,
  // ask for a Payment Link instead. It is a separate PayMongo product with
  // its own hosted page, so it often still works when checkout does not.
  try {
    const link = await createPaymentLink(options);
    console.warn('PayMongo checkout failed, using a Payment Link instead:', errors.join(' / '));
    return link;
  } catch (error) {
    errors.push(`Backup payment link: ${error.message}`);
    console.warn('PayMongo Payment Link failed too:', error.message);
  }
  throw new Error([...new Set(errors)].join(' / ') || 'PayMongo request failed.');
}

// PayMongo Payment Link (POST /v1/payment_links). Fields are top level,
// metadata values must be strings, and the link is limited to one payment.
// The link's id ("link_…") is returned as checkoutSessionId so the rest of
// the app can store and check it like a checkout session.
export async function createPaymentLink({
  reservationId,
  amount,
  description,
  paymentType = 'billing',
  paymentChoice,
  modificationRequestId,
}) {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey) throw new Error('PayMongo secret key is not configured.');
  const amountInCentavos = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(amountInCentavos) || amountInCentavos < 100) {
    throw new Error('Checkout amount must be at least ₱1.00.');
  }
  const metadata = {
    reservationId: String(reservationId),
    paymentType: String(paymentType),
    ...(paymentChoice ? { paymentChoice: String(paymentChoice) } : {}),
    ...(modificationRequestId ? { modificationRequestId: String(modificationRequestId) } : {}),
  };
  const response = await fetch('https://api.paymongo.com/v1/payment_links', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
    },
    body: JSON.stringify({
      amount: amountInCentavos,
      currency: 'PHP',
      description: (ASCII(description) || `Reservation ${reservationId}`).slice(0, 1000),
      remarks: `Reservation ${reservationId}`,
      metadata,
      restriction: { completed_sessions: { limit: 1 } },
    }),
  });
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('PayMongo returned an invalid response.');
  }
  if (!response.ok) {
    throw new Error(json.errors?.[0]?.detail || `PayMongo request failed (HTTP ${response.status})`);
  }
  const link = json.data || {};
  const url = link.url || link.attributes?.checkout_url;
  if (!url || !link.id) throw new Error('PayMongo did not return a payment link.');
  return { checkoutUrl: url, checkoutSessionId: link.id, kind: 'payment_link' };
}

async function createSession({
  reservationId,
  amount,
  description,
  guestName,
  guestEmail,
  paymentType = 'billing',
  paymentChoice,
  modificationRequestId,
  siteUrl,
  paymentMethods,
}) {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  const localError = message => Object.assign(new Error(message), { local: true });
  if (!secretKey) throw localError('PayMongo secret key is not configured.');
  const amountInCentavos = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(amountInCentavos) || amountInCentavos < 100) {
    throw localError('Checkout amount must be at least ₱1.00.');
  }

  const baseUrl = siteUrl || process.env.PUBLIC_SITE_URL;
  if (!baseUrl) throw localError('The public site URL is not configured.');
  const response = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
    },
    body: JSON.stringify({
      data: {
        attributes: {
          billing: (guestEmail || guestName) ? {
            name: guestName || undefined,
            email: guestEmail || undefined,
          } : undefined,
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
          description: description || `Reservation ${reservationId}`,
          line_items: [{
            currency: 'PHP',
            amount: amountInCentavos,
            name: description || 'Reservation payment',
            quantity: 1,
          }],
          payment_method_types: paymentMethods,
          success_url: `${baseUrl}/payment/success?reservationId=${reservationId}`,
          cancel_url: `${baseUrl}/payment/cancelled?reservationId=${reservationId}`,
          metadata: {
            reservationId,
            paymentType,
            ...(paymentChoice ? { paymentChoice } : {}),
            ...(modificationRequestId ? { modificationRequestId } : {}),
          },
        },
      },
    }),
  });

  const responseText = await response.text();
  let json;
  try {
    json = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error('PayMongo returned an invalid response.');
  }
  if (!response.ok) {
    const first = json.errors?.[0] || {};
    const where = first.source?.attribute ? ` (${first.source.attribute})` : '';
    throw new Error(`${first.detail || `PayMongo request failed (HTTP ${response.status})`}${where}`);
  }
  const session = json.data;
  if (!session?.attributes?.checkout_url) throw new Error('PayMongo did not return a checkout URL.');
  return { checkoutUrl: session.attributes.checkout_url, checkoutSessionId: session.id };
}

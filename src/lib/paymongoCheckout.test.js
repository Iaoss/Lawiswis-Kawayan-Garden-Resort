import { createPayMongoCheckoutSession } from '../../lib/paymongoCheckout';
import { getPaymentLinkPayment } from '../../lib/paymongoApi';

const refuse = detail => ({ ok: false, status: 400, text: async () => JSON.stringify({ errors: [{ detail }] }) });
const accept = { ok: true, status: 200, text: async () => JSON.stringify({ data: { id: 'cs_9', attributes: { checkout_url: 'https://pay.example/9' } } }) };
const options = { reservationId: 'r1', amount: 1714.29, description: 'Room Giliw · Senior / PWD discount applied', guestName: 'Ana', guestEmail: 'a@b.co', siteUrl: 'https://site.test', withQr: true };

beforeEach(() => {
  process.env.PAYMONGO_SECRET_KEY = 'sk_test_x';
  global.fetch = jest.fn();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const methodsOf = call => JSON.parse(call[1].body).data.attributes.payment_method_types;

test('retries with fewer payment methods and plain details when PayMongo refuses', async () => {
  fetch.mockResolvedValueOnce(refuse('Received non-200 response: 404'))
    .mockResolvedValueOnce(refuse('Received non-200 response: 404'))
    .mockResolvedValueOnce(refuse('Received non-200 response: 404'))
    .mockResolvedValueOnce(accept);
  await expect(createPayMongoCheckoutSession(options)).resolves.toEqual({ checkoutUrl: 'https://pay.example/9', checkoutSessionId: 'cs_9' });
  expect(fetch.mock.calls.map(methodsOf)).toEqual([
    ['card', 'gcash', 'paymaya', 'grab_pay', 'qrph'],
    ['card', 'gcash', 'paymaya', 'grab_pay'],
    ['card', 'gcash', 'paymaya'],
    ['card', 'gcash'],
  ]);
  const last = JSON.parse(fetch.mock.calls[3][1].body).data.attributes;
  expect(last.billing).toBeUndefined();
  expect(last.description).toBe('Room Giliw Senior / PWD discount applied');
});

test('gives every distinct PayMongo reason when all tries fail', async () => {
  fetch.mockResolvedValue(refuse('Received non-200 response: 404'));
  await expect(createPayMongoCheckoutSession(options)).rejects.toThrow('Received non-200 response: 404');
  // 8 checkout tries, then the backup payment link.
  expect(fetch).toHaveBeenCalledTimes(9);
  expect(fetch.mock.calls[8][0]).toBe('https://api.paymongo.com/v1/payment_links');
});

test('does not retry when the key is missing', async () => {
  delete process.env.PAYMONGO_SECRET_KEY;
  await expect(createPayMongoCheckoutSession(options)).rejects.toThrow('not configured');
  expect(fetch).not.toHaveBeenCalled();
});

const json = (data, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });

test('opens a backup Payment Link when every checkout try fails', async () => {
  for (let i = 0; i < 8; i += 1) fetch.mockResolvedValueOnce(refuse('Received non-200 response: 404'));
  fetch.mockResolvedValueOnce(json({ data: { id: 'link_abcdefgh123', url: 'https://pm.link/resort/test/XYZ', status: 'active' } }, 201));
  await expect(createPayMongoCheckoutSession({ ...options, paymentType: 'booking', paymentChoice: 'deposit' }))
    .resolves.toEqual({ checkoutUrl: 'https://pm.link/resort/test/XYZ', checkoutSessionId: 'link_abcdefgh123', kind: 'payment_link' });
  const [url, init] = fetch.mock.calls[8];
  expect(url).toBe('https://api.paymongo.com/v1/payment_links');
  const body = JSON.parse(init.body);
  expect(body).toEqual({
    amount: 171429,
    currency: 'PHP',
    description: 'Room Giliw Senior / PWD discount applied',
    remarks: 'Reservation r1',
    metadata: { reservationId: 'r1', paymentType: 'booking', paymentChoice: 'deposit' },
    restriction: { completed_sessions: { limit: 1 } },
  });
});

test('reads a paid Payment Link back from PayMongo', async () => {
  fetch.mockResolvedValueOnce(json({ data: { id: 'link_abcdefgh123', status: 'active', metadata: { reservationId: 'r1', paymentType: 'booking' } } }))
    .mockResolvedValueOnce(json({ data: [{ payment_id: 'pay_1', amount: 50000, status: 'paid' }] }))
    .mockResolvedValueOnce(json({ data: { id: 'pay_1', attributes: { source: { type: 'gcash' } } } }));
  await expect(getPaymentLinkPayment('link_abcdefgh123')).resolves.toEqual({
    paid: true, paymentId: 'pay_1', amountPaid: 500, paymentMethod: 'gcash', metadata: { reservationId: 'r1', paymentType: 'booking' },
  });
  expect(fetch.mock.calls[1][0]).toBe('https://api.paymongo.com/v1/payment_links/link_abcdefgh123/payments?status=paid');
});

test('an unpaid Payment Link is reported unpaid, and bad ids never reach PayMongo', async () => {
  fetch.mockResolvedValueOnce(json({ data: { id: 'link_abcdefgh123', status: 'active', metadata: { reservationId: 'r1' } } }))
    .mockResolvedValueOnce(json({ data: [] }));
  await expect(getPaymentLinkPayment('link_abcdefgh123')).resolves.toEqual({ paid: false, metadata: { reservationId: 'r1' }, archived: false });
  await expect(getPaymentLinkPayment('../payments')).rejects.toThrow('Invalid payment link id');
  expect(fetch).toHaveBeenCalledTimes(2);
});

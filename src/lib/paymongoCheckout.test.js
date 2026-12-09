import { createPayMongoCheckoutSession } from '../../lib/paymongoCheckout';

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
  expect(fetch).toHaveBeenCalledTimes(8);
});

test('does not retry when the key is missing', async () => {
  delete process.env.PAYMONGO_SECRET_KEY;
  await expect(createPayMongoCheckoutSession(options)).rejects.toThrow('not configured');
  expect(fetch).not.toHaveBeenCalled();
});

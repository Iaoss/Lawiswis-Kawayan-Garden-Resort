import handler from '../../apiHandlers/checkout-session-status';
import { recordPayMongoPayment } from '../../lib/recordPayMongoPayment';

jest.mock('../../lib/firebaseAdmin', () => ({ adminDb: {}, FieldValue: {} }));
jest.mock('../../lib/recordPayMongoPayment', () => ({ recordPayMongoPayment: jest.fn() }));
jest.mock('../../lib/confirmationEmail', () => ({ sendConfirmationEmailOnce: jest.fn() }));
jest.mock('../../lib/sendPaymentReceipt', () => ({ sendPaymentReceipt: jest.fn(async () => ({ sent: true })) }));

const json = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
const call = async checkoutSessionId => {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  await handler({ method: 'GET', query: { checkoutSessionId } }, res);
  return { code: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
};

beforeEach(() => {
  process.env.PAYMONGO_SECRET_KEY = 'sk_test_x';
  global.fetch = jest.fn();
  recordPayMongoPayment.mockReset();
});

test('a paid backup payment link is recorded on its reservation', async () => {
  fetch.mockResolvedValueOnce(json({ data: { id: 'link_abcdefgh123', status: 'active', metadata: { reservationId: 'r1', paymentType: 'booking' } } }))
    .mockResolvedValueOnce(json({ data: [{ payment_id: 'pay_1', amount: 150000, status: 'paid' }] }))
    .mockResolvedValueOnce(json({ data: { id: 'pay_1', attributes: { source: { type: 'gcash' } } } }));
  recordPayMongoPayment.mockResolvedValue({ recorded: true, paymentDocumentId: 'paymongo_pay_1', group: [] });
  const { code, body } = await call('link_abcdefgh123');
  expect(code).toBe(200);
  expect(body).toMatchObject({ status: 'paid', amountPaid: 1500, recorded: true });
  expect(recordPayMongoPayment).toHaveBeenCalledWith({}, {}, {
    reservationId: 'r1', paymentId: 'pay_1', checkoutSessionId: 'link_abcdefgh123', amountPaid: 1500,
    paymentMethod: 'gcash', paymentType: 'booking', modificationRequestId: null,
  });
});

test('an unpaid link stays unpaid and other ids are refused', async () => {
  fetch.mockResolvedValueOnce(json({ data: { id: 'link_abcdefgh123', status: 'active', metadata: { reservationId: 'r1' } } }))
    .mockResolvedValueOnce(json({ data: [] }));
  expect((await call('link_abcdefgh123')).body.status).toBe('unpaid');
  expect((await call('pay_abcdefgh123')).code).toBe(400);
  expect(recordPayMongoPayment).not.toHaveBeenCalled();
});

test('a booking id looks up its last payment page', async () => {
  const { adminDb } = jest.requireMock('../../lib/firebaseAdmin');
  adminDb.collection = jest.fn(() => ({ doc: jest.fn(() => ({ get: async () => ({ exists: true, data: () => ({ lastCheckoutSession: { id: 'link_abcdefgh123' } }) }) })) }));
  fetch.mockResolvedValueOnce(json({ data: { id: 'link_abcdefgh123', status: 'active', metadata: { reservationId: 'r1' } } }))
    .mockResolvedValueOnce(json({ data: [] }));
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  await handler({ method: 'GET', query: { reservationId: 'AJHW4CJPabc' } }, res);
  expect(res.json.mock.calls[0][0].status).toBe('unpaid');
  expect(fetch.mock.calls[0][0]).toContain('payment_links/link_abcdefgh123');

  adminDb.collection = jest.fn(() => ({ doc: jest.fn(() => ({ get: async () => ({ exists: true, data: () => ({}) }) })) }));
  await handler({ method: 'GET', query: { reservationId: 'AJHW4CJPabc' } }, res);
  expect(res.json.mock.calls[1][0].status).toBe('none');
  await handler({ method: 'GET', query: { reservationId: '../x' } }, res);
  expect(res.status).toHaveBeenLastCalledWith(400);
});

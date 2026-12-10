import { staffCancellationRefund } from './cancellationPolicy';


test('a waived staff cancellation refunds everything paid, not the guest request estimate', () => {
  // Guest asked under the 50% rule (₱750 estimate); an admin then cancelled
  // with the policy waived (refund ₱1,500).
  expect(staffCancellationRefund({ status: 'cancelled', refundAmount: 1500, amountPaid: 1500, policyWaived: true })).toBe(1500);
});

test('the staff refund never exceeds what was paid, and only applies once cancelled', () => {
  expect(staffCancellationRefund({ status: 'cancelled', refundAmount: 3000, amountPaid: 1500 })).toBe(1500);
  expect(staffCancellationRefund({ status: 'confirmed', refundAmount: 1500, amountPaid: 1500 })).toBeNull();
  expect(staffCancellationRefund({ status: 'cancelled', amountPaid: 1500 })).toBeNull();
  expect(staffCancellationRefund({ status: 'cancelled', refundAmount: 0, amountPaid: 1500 })).toBeNull();
});

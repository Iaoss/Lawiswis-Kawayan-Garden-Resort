import { getReceiptLineItems } from './receiptItems';
import { getCorporateExtraHours, getCorporateRoomExtensionFee } from './corporatePackages';

test('3 agreed extra hours cost 10% of the package per hour, even with no rooms', () => {
  const hours = getCorporateExtraHours({ bookingType: 'overnight', checkIn: '2026-12-17', checkOut: '2026-12-19', checkInTime: '11:00', checkOutTime: '11:00' });
  expect(hours).toBe(3);
  expect(getCorporateRoomExtensionFee(2000, hours)).toBe(600);
});

test('the receipt shows the package and the extra hours as separate lines', () => {
  const result = getReceiptLineItems({
    type: 'corporate', packageName: 'Bamboo Core', totalGuests: 15, packageBundleFee: 2000,
    totalAmount: 2600, packageExtensionFee: 600, roomExtensionHours: 3, nights: 2,
  });
  const lines = JSON.stringify(result);
  expect(lines).toMatch(/Bamboo Core · 15 guests · flat group bundle/);
  expect(lines).toMatch(/Extra agreed hours · 3 h/);
  expect(lines).toContain('2000');
  expect(lines).toContain('600');
});

test('meals are priced per guest eating and appear on the receipt', () => {
  const { priceService } = require('./services');
  expect(priceService('meal-plated', { persons: 10 })).toMatchObject({ amount: 3500, description: 'Plated meal · 10 guests × ₱350' });
  expect(priceService('meal-buffet', { persons: 4 }).amount).toBe(4368);
  expect(priceService('meal-buffet', { persons: 0 }).error).toBeTruthy();
  const lines = JSON.stringify(getReceiptLineItems({
    type: 'corporate', packageName: 'Bamboo Core', totalGuests: 15, packageBundleFee: 2000, totalAmount: 2000,
    extraCharges: 3500, extraChargeItems: [{ id: 'm', description: 'Plated meal · 10 guests × ₱350', amount: 3500, serviceId: 'meal-plated' }],
  }));
  expect(lines).toContain('Plated meal · 10 guests');
});

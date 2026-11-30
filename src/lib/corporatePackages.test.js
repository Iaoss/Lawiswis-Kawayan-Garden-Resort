import { CORPORATE_MEAL_PLANS, CORPORATE_PACKAGES, formatCorporateGuestRange, getCorporatePackage, getCorporateRoomCharge, getCorporateStayDurationError, isCorporateFeatureIncluded, isCorporateFeatureOffered } from './corporatePackages';

describe('corporate package matrix', () => {
  test('shows the Flex tier as 50+ while keeping its booking cap separate', () => {
    expect(CORPORATE_PACKAGES.map(formatCorporateGuestRange)).toEqual(['15–29', '30–49', '50+']);
  });

  test('offers the supported optional meal plans', () => {
    expect(CORPORATE_MEAL_PLANS.map(plan => plan.label)).toEqual([
      'No meals',
      'Plated meals',
      'Managed buffet',
    ]);
  });

  test.each([
    [14, null],
    [15, { id: 'core', ratePerGuest: 2000, totalAmount: 30000 }],
    [29, { id: 'core', ratePerGuest: 2000, totalAmount: 58000 }],
    [30, { id: 'grand', ratePerGuest: 2500, totalAmount: 75000 }],
    [49, { id: 'grand', ratePerGuest: 2500, totalAmount: 122500 }],
    [50, { id: 'flex', ratePerGuest: 3000, totalAmount: 150000 }],
  ])('selects the correct tier for %i guests', (guests, expected) => {
    const result = getCorporatePackage(guests);
    expect(result).toEqual(expected === null ? null : expect.objectContaining(expected));
  });

  test('limits overnight group stays to 24 nights', () => {
    expect(getCorporateStayDurationError('2026-01-01', '2026-01-25')).toBe('');
    expect(getCorporateStayDurationError('2026-01-01', '2026-01-26')).toMatch(/24 nights/);
  });

  test('maps stay bundles and shared benefits to the package tier', () => {
    expect(isCorporateFeatureIncluded('grand', 1, 'bundle-1')).toBe(true);
    expect(isCorporateFeatureIncluded('grand', 1, 'bundle-2')).toBe(false);
    expect(isCorporateFeatureIncluded('core', 1, 'bundle-1')).toBe(false);
    expect(isCorporateFeatureIncluded('grand', 2, 'bundle-2')).toBe(true);
    expect(isCorporateFeatureIncluded('grand', 3, 'bundle-2')).toBe(true);
    expect(isCorporateFeatureIncluded('grand', 4, 'bundle-3')).toBe(false);
    expect(isCorporateFeatureIncluded('flex', 4, 'bundle-3')).toBe(true);
    expect(isCorporateFeatureIncluded('flex', 1, 'whole-property')).toBe(true);
    expect(isCorporateFeatureIncluded('core', 1, 'function-hall')).toBe(true);
  });

  test('prices each selected room separately using the room rate', () => {
    const room = { type: 'FamilyRoom', baseCapacity: 4, price: 4600, dayTourPrice: 3600 };
    expect(getCorporateRoomCharge(room, { bookingType: 'overnight', nights: 2 })).toBe(9200);
    expect(getCorporateRoomCharge(room, { bookingType: 'daytour', nights: 1 })).toBe(3600);
  });

  test('shows all duration-specific bundles for each package tier in the comparison table', () => {
    expect(isCorporateFeatureOffered('core', 'bundle-1')).toBe(false);
    expect(isCorporateFeatureOffered('grand', 'bundle-1')).toBe(true);
    expect(isCorporateFeatureOffered('grand', 'bundle-2')).toBe(true);
    expect(isCorporateFeatureOffered('grand', 'bundle-3')).toBe(false);
    expect(isCorporateFeatureOffered('flex', 'bundle-3')).toBe(true);
    expect(isCorporateFeatureOffered('core', 'accommodation')).toBe(true);
    expect(isCorporateFeatureOffered('unknown', 'bundle-1')).toBe(false);
  });
});

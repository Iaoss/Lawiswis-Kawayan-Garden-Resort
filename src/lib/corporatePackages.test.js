import {
  CORPORATE_MEAL_PLANS, CORPORATE_OVERNIGHT_TIME_SLOTS, CORPORATE_PACKAGES, CORPORATE_TOUR_TIME_SLOTS,
  formatCorporateGuestRange, getCorporateExtraHours, getCorporatePackage, getCorporateRoomCharge, getCorporateRoomExtensionFee, getCorporateScheduleHours, getCorporateStayDurationError,
  isCorporateFeatureIncluded, isCorporateFeatureOffered,
} from './corporatePackages';
import { getOnlinePaymentAmount } from './paymentPolicy';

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
    [15, { id: 'core', bundleFee: 2000, totalAmount: 2000 }],
    [29, { id: 'core', bundleFee: 2000, totalAmount: 2000 }],
    [30, { id: 'grand', bundleFee: 2500, totalAmount: 2500 }],
    [49, { id: 'grand', bundleFee: 2500, totalAmount: 2500 }],
    [50, { id: 'flex', bundleFee: 3000, totalAmount: 3000 }],
  ])('selects the correct tier for %i guests', (guests, expected) => {
    const result = getCorporatePackage(guests);
    expect(result).toEqual(expected === null ? null : expect.objectContaining(expected));
  });

  test('keeps the bundle fee flat across guest counts and stay lengths', () => {
    expect(getCorporatePackage(15, 1).totalAmount).toBe(2000);
    expect(getCorporatePackage(15, 24).totalAmount).toBe(2000);
    expect(getCorporatePackage(29, 24).totalAmount).toBe(2000);
  });

  test('calculates a 15-person Bamboo Core total, deposit, and balance from the flat fee', () => {
    const packageDetails = getCorporatePackage(15, 1);
    const deposit = getOnlinePaymentAmount(packageDetails.bundleFee, 'deposit');

    expect(packageDetails.totalAmount).toBe(2000);
    expect(deposit).toBe(1000);
    expect(packageDetails.totalAmount - deposit).toBe(1000);
  });

  test('limits overnight group stays to 24 nights', () => {
    expect(getCorporateStayDurationError('2026-01-01', '2026-01-25')).toBe('');
    expect(getCorporateStayDurationError('2026-01-01', '2026-01-26')).toMatch(/24 nights/);
  });

  test('maps stay bundles (groups with rooms) and shared benefits to the package tier', () => {
    const withRooms = { hasRooms: true };
    expect(isCorporateFeatureIncluded('grand', 1, 'bundle-1', withRooms)).toBe(true);
    expect(isCorporateFeatureIncluded('grand', 1, 'bundle-2', withRooms)).toBe(false);
    expect(isCorporateFeatureIncluded('core', 1, 'bundle-1', withRooms)).toBe(false);
    expect(isCorporateFeatureIncluded('grand', 2, 'bundle-2', withRooms)).toBe(true);
    expect(isCorporateFeatureIncluded('grand', 3, 'bundle-2', withRooms)).toBe(true);
    expect(isCorporateFeatureIncluded('grand', 4, 'bundle-3', withRooms)).toBe(false);
    expect(isCorporateFeatureIncluded('flex', 4, 'bundle-3', withRooms)).toBe(true);
    expect(isCorporateFeatureIncluded('flex', 1, 'whole-property')).toBe(true);
    expect(isCorporateFeatureIncluded('core', 1, 'function-hall')).toBe(true);
  });

  test('no rooms: no stay bundle, the other benefits stay', () => {
    expect(isCorporateFeatureIncluded('grand', 1, 'bundle-1')).toBe(false);
    expect(isCorporateFeatureIncluded('flex', 5, 'bundle-3', { hasRooms: false })).toBe(false);
    expect(isCorporateFeatureIncluded('grand', 1, 'function-hall')).toBe(true);
  });

  test('prices each selected room separately using the room rate', () => {
    const room = { type: 'FamilyRoom', baseCapacity: 4, price: 4600, dayTourPrice: 3600 };
    expect(getCorporateRoomCharge(room, { bookingType: 'overnight', nights: 2 })).toBe(9200);
    expect(getCorporateRoomCharge(room, { bookingType: 'daytour', nights: 1 })).toBe(3600);
  });

  test('provides the specified tour and overnight time presets', () => {
    expect(CORPORATE_TOUR_TIME_SLOTS.day).toMatchObject({ checkIn: '08:00', checkOut: '17:00' });
    expect(CORPORATE_TOUR_TIME_SLOTS.night).toMatchObject({ checkIn: '17:00', checkOut: '22:00' });
    expect(CORPORATE_OVERNIGHT_TIME_SLOTS.map(({ checkIn, checkOut }) => [checkIn, checkOut])).toEqual([
      ['11:00', '08:00'],
      ['15:00', '12:00'],
      ['19:00', '16:00'],
    ]);
  });

  test('calculates only custom hours beyond the standard overnight schedule', () => {
    expect(getCorporateScheduleHours({
      checkIn: '2026-01-01', checkInTime: '11:00', checkOut: '2026-01-02', checkOutTime: '10:00',
    })).toBe(23);
    expect(getCorporateExtraHours({
      bookingType: 'overnight', checkIn: '2026-01-01', checkInTime: '11:00', checkOut: '2026-01-02', checkOutTime: '10:00',
    })).toBe(2);
    expect(getCorporateExtraHours({
      bookingType: 'overnight', checkIn: '2026-01-01', checkInTime: '11:00', checkOut: '2026-01-03', checkOutTime: '08:00',
    })).toBe(0);
    expect(getCorporateExtraHours({
      bookingType: 'overnight', checkIn: '2026-01-01', checkInTime: '11:00', checkOut: '2026-01-03', checkOutTime: '10:00',
    })).toBe(2);
    expect(getCorporateExtraHours({
      bookingType: 'daytour', checkIn: '2026-01-01', checkInTime: '08:00', checkOut: '2026-01-01', checkOutTime: '17:00',
    })).toBe(0);
  });

  test('prices room time extensions at 10% per extra hour and gives no-room bookings zero', () => {
    expect(getCorporateRoomExtensionFee(4600, 2)).toBe(920);
    expect(getCorporateRoomExtensionFee(0, 2)).toBe(0);
    expect(getCorporateRoomExtensionFee(4600, 0)).toBe(0);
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

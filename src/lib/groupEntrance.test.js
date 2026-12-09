import { getGroupEntrance, groupEntranceItem, getCorporatePackage } from './corporatePackages';

test('no rooms: every guest pays the day entrance on top of the flat package', () => {
  const entrance = getGroupEntrance({ totalGuests: 15, roomCapacity: 0, bookingType: 'daytour', tourPeriod: 'day' });
  expect(entrance).toEqual({ guests: 15, rate: 375, amount: 5625 });
  expect(getCorporatePackage(15).totalAmount + entrance.amount).toBe(7625);
  expect(getGroupEntrance({ totalGuests: 26, bookingType: 'daytour', tourPeriod: 'day' }).amount).toBe(9750);
});

test('night tours use the night rate; overnight groups the day rate', () => {
  expect(getGroupEntrance({ totalGuests: 20, bookingType: 'daytour', tourPeriod: 'night' }).rate).toBe(475);
  expect(getGroupEntrance({ totalGuests: 20, bookingType: 'overnight' }).rate).toBe(375);
});

test('rooms include the entrance for the guests they sleep', () => {
  expect(getGroupEntrance({ totalGuests: 20, roomCapacity: 12 }).guests).toBe(8);
  expect(getGroupEntrance({ totalGuests: 20, roomCapacity: 24 }).amount).toBe(0);
  expect(groupEntranceItem(getGroupEntrance({ totalGuests: 20, roomCapacity: 24 }))).toBeNull();
});

test('the charge line reads clearly', () => {
  const item = groupEntranceItem(getGroupEntrance({ totalGuests: 15, bookingType: 'daytour' }), 'now');
  expect(item).toMatchObject({ kind: 'group-entrance', amount: 5625, description: 'Entrance · 15 guests without a room × ₱375' });
});

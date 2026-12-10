import { getVenueQuote, getFunctionHallRate, venueDates, venueKeys, cleanHallHours } from './venueRentals';

test('function hall price depends on group size, with 4 hours included', () => {
  expect(getFunctionHallRate(30)).toMatchObject({ price: 12000, extraHour: 1000 });
  expect(getFunctionHallRate(50)).toMatchObject({ price: 12000 });
  expect(getFunctionHallRate(51)).toMatchObject({ price: 20000, extraHour: 1500 });
  expect(getFunctionHallRate(250)).toMatchObject({ price: 20000 });
  expect(cleanHallHours(2)).toBe(4);
  expect(cleanHallHours(20)).toBe(12);
});

test('venues get the package discount: Core 5%, Grand 10%, Flex 15%', () => {
  const core = getVenueQuote({ venueIds: ['ktv', 'pavilion'], totalGuests: 20, packageId: 'core' });
  expect(core.items.map(item => item.amount)).toEqual([2850, 950]);
  expect(core.total).toBe(3800);

  const grand = getVenueQuote({ venueIds: ['function-hall'], hallHours: 6, totalGuests: 40, packageId: 'grand' });
  // ₱12,000 + 2 extra hours × ₱1,000 = ₱14,000, less 10%.
  expect(grand.items[0]).toMatchObject({ price: 14000, discount: 1400, amount: 12600 });

  const flex = getVenueQuote({ venueIds: ['function-hall'], totalGuests: 80, packageId: 'flex' });
  expect(flex.total).toBe(17000);
});

test('whole-property rental is ₱79,000 with every venue included', () => {
  const quote = getVenueQuote({ venueIds: ['ktv'], totalGuests: 80, packageId: 'flex', wholeProperty: true });
  expect(quote.total).toBe(79000);
  expect(quote.items).toHaveLength(1);
});

test('venues are held on the event date or each night of a stay', () => {
  expect(venueDates('2026-12-20', '2026-12-20', 'daytour')).toEqual(['2026-12-20']);
  expect(venueDates('2026-12-20', '2026-12-22', 'overnight')).toEqual(['2026-12-20', '2026-12-21']);
  expect(venueKeys(['ktv', 'pavilion'], ['2026-12-20'])).toEqual(['ktv:2026-12-20', 'pavilion:2026-12-20']);
});

import { getAllowedCorporatePackages, getCorporatePackage } from './corporatePackages';

test('a group can pick its package or a bigger one', () => {
  expect(getAllowedCorporatePackages(15).map(tier => tier.id)).toEqual(['core', 'grand', 'flex']);
  expect(getAllowedCorporatePackages(35).map(tier => tier.id)).toEqual(['grand', 'flex']);
  expect(getAllowedCorporatePackages(60).map(tier => tier.id)).toEqual(['flex']);
  expect(getAllowedCorporatePackages(10)).toEqual([]);
});

test('15 guests on Bamboo Flex pay the Flex fee', () => {
  const flex = getCorporatePackage(15, 1, 'flex');
  expect(flex).toMatchObject({ id: 'flex', totalAmount: 3000, upgraded: true, fittingPackageId: 'core' });
  expect(getCorporatePackage(15, 1)).toMatchObject({ id: 'core', totalAmount: 2000, upgraded: false });
});

test('never a smaller package than the group size needs', () => {
  expect(getCorporatePackage(35, 1, 'core')).toMatchObject({ id: 'grand', upgraded: false });
});

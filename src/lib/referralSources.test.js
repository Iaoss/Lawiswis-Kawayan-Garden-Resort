import { REFERRAL_SOURCES, normalizeReferralSource, referralSourceLabel } from './referralSources';
import { priceService } from './services';
import { CORPORATE_FEATURE_ROWS } from './corporatePackages';

test('the six "how did you hear about us" answers', () => {
  expect(REFERRAL_SOURCES.map(source => source.label)).toEqual([
    'Referral from a friend or relative', 'Google', 'Facebook', 'Instagram', 'LinkedIn', 'TikTok',
  ]);
});

test('only known answers are saved', () => {
  expect(normalizeReferralSource('tiktok')).toBe('tiktok');
  expect(normalizeReferralSource('<script>')).toBe('');
  expect(normalizeReferralSource(undefined)).toBe('');
  expect(referralSourceLabel('facebook')).toBe('Facebook');
});

test('pickleball paddles are ₱250 each', () => {
  expect(priceService('pickleball-paddle', { persons: 3 })).toMatchObject({ amount: 750, description: 'Pickleball paddle · 3 paddles × ₱250' });
  expect(priceService('pickleball-paddle', { persons: 0 }).error).toBeTruthy();
});

test('the group amenity discount lists the function hall and other amenities', () => {
  const row = CORPORATE_FEATURE_ROWS.find(item => item.id === 'function-hall');
  expect(row.details).toEqual(expect.arrayContaining(['Pavilion: ₱3,000 per booking', 'KTV Room: ₱1,000 per booking']));
  expect(row.details.join(' ')).toContain('Bamboo Flex 15%');
});

describe('staff access requests', () => {
  const { getAccessRequestError } = require('./staffAccess');
  test('needs known features and a short reason', () => {
    expect(getAccessRequestError([], 'cover shift')).toMatch(/at least one/);
    expect(getAccessRequestError(['users'], 'cover shift')).toMatch(/from the list/);
    expect(getAccessRequestError(['reports'], '')).toMatch(/why/);
    expect(getAccessRequestError(['reports', 'cancel'], 'Covering the admin on Saturday')).toBe('');
  });
});


// "How did you hear about us?" on the booking forms. Saved on the booking as
// `referralSource` (the id), for marketing reports.
export const REFERRAL_SOURCES = [
  { id: 'referral', label: 'Referral from a friend or relative' },
  { id: 'google', label: 'Google' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'tiktok', label: 'TikTok' },
];

// A known id, or '' for anything else (the question is optional).
export const normalizeReferralSource = value => (REFERRAL_SOURCES.some(source => source.id === value) ? value : '');

export const referralSourceLabel = value => REFERRAL_SOURCES.find(source => source.id === value)?.label || '';

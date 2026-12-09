export const NAME_PATTERN = /^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]{2,35}$/;
export const NAME_ALLOWED_CHARACTERS = /^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]*$/;

export function splitGuestName(fullName = '') {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts.shift() || '',
    lastName: parts.join(' '),
  };
}

export function joinGuestName(firstName = '', lastName = '') {
  return `${String(firstName).trim()} ${String(lastName).trim()}`.trim();
}

// Staff full names: letters, spaces, apostrophes, hyphens and periods
// ("Ma. Clara", "Jr."). No digits or other symbols.
const STAFF_NAME_DISALLOWED = /[^A-Za-zÀ-ÖØ-öø-ÿ\s'.-]/g;
export const cleanStaffNameInput = value => String(value || '').replace(STAFF_NAME_DISALLOWED, '');
export function getStaffNameError(value) {
  const name = String(value || '').trim();
  if (name.length < 2 || name.length > 80) return 'Enter a name between 2 and 80 characters.';
  if (cleanStaffNameInput(name) !== name) return 'Names can only use letters, spaces, apostrophes, hyphens and periods.';
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]{2}/.test(name)) return 'Enter the staff member’s full name.';
  return '';
}

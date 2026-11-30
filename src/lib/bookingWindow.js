import { getResortNow } from './bookingPricing';

export const addMonthsKey = (key, months) => {
  const [y, m, d] = key.split('-').map(Number);
  const result = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(d, lastDay));
  return result.toISOString().slice(0, 10);
};

export function bookingWindow(now = new Date()) {
  const today = getResortNow(now).dateKey;
  return { today, maxDate: addMonthsKey(today, 2) };
}

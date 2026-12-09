// Extra services staff can add to a guest's bill (Billing page), priced from
// the resort rate card. The server prices them again with this same code, so
// the amount can't be changed in the browser.
import { GROUP_MEALS } from './corporatePackages';

export const SERVICES = [
  {
    id: 'spa',
    label: 'Spa',
    summary: '₱1,000 per hour · 20% off for room guests',
    hourly: 1000,
    roomGuestDiscount: 20, // % off for guests with a room booking (rate card)
    minHours: 1,
    maxHours: 8,
  },
  {
    id: 'photoshoot',
    label: 'Photoshoot Package',
    summary: '₱3,500 for up to 5 people and 4 hours (8 AM–5 PM) · +₱300 per extra person · +₱500 per extra hour',
    base: 3500,
    includedPersons: 5,
    includedHours: 4,
    extraPerson: 300,
    extraHour: 500,
    maxPersons: 50,
    maxHours: 9, // 8 AM–5 PM
  },
  // Meals, for the guests who want one (groups often bring their own food).
  { id: 'meal-plated', label: 'Plated meal', summary: `₱${GROUP_MEALS.plated.toLocaleString()} per guest`, perPerson: GROUP_MEALS.plated, maxPersons: 250 },
  { id: 'meal-buffet', label: 'Buffet meal', summary: `₱${GROUP_MEALS.buffet.toLocaleString()} per guest`, perPerson: GROUP_MEALS.buffet, maxPersons: 250 },
  // Charged per item rather than per guest (`unit` names what is counted).
  { id: 'pickleball-paddle', label: 'Pickleball paddle', summary: '₱250 per paddle', perPerson: 250, unit: 'paddle', countLabel: 'Paddles', maxPersons: 20 },
];

export function getService(serviceId) {
  return SERVICES.find(service => service.id === serviceId) || null;
}

// Price for a service. Returns { error } or { amount, description, breakdown }.
// `roomGuest`: the booking includes a room (gets the spa discount).
export function priceService(serviceId, { hours, persons, roomGuest = false } = {}) {
  const service = getService(serviceId);
  if (!service) return { error: 'Choose a service.' };
  const h = Number(hours);

  if (service.id === 'spa') {
    if (!Number.isInteger(h) || h < service.minHours || h > service.maxHours) {
      return { error: `Spa time must be ${service.minHours}–${service.maxHours} whole hours.` };
    }
    const full = h * service.hourly;
    const discount = roomGuest ? Math.round(full * service.roomGuestDiscount) / 100 : 0;
    return {
      amount: full - discount,
      description: `Spa · ${h} hour${h === 1 ? '' : 's'}${discount ? ` (${service.roomGuestDiscount}% room-guest discount)` : ''}`,
      breakdown: [
        [`${h} × ₱${service.hourly.toLocaleString()} per hour`, full],
        ...(discount ? [[`${service.roomGuestDiscount}% room-guest discount`, -discount]] : []),
      ],
    };
  }

  const p = Number(persons);
  if (service.unit) {
    if (!Number.isInteger(p) || p < 1 || p > service.maxPersons) return { error: `Enter 1–${service.maxPersons} ${service.unit}s.` };
    const amount = p * service.perPerson;
    const each = `₱${service.perPerson.toLocaleString()} per ${service.unit}`;
    return {
      amount,
      description: `${service.label} · ${p} ${service.unit}${p === 1 ? '' : 's'} × ₱${service.perPerson.toLocaleString()}`,
      breakdown: [[`${p} × ${each}`, amount]],
    };
  }
  if (!Number.isInteger(p) || p < 1 || p > service.maxPersons) return { error: `Enter 1–${service.maxPersons} people.` };
  if (service.perPerson) {
    const amount = p * service.perPerson;
    return {
      amount,
      description: `${service.label} · ${p} guest${p === 1 ? '' : 's'} × ₱${service.perPerson.toLocaleString()}`,
      breakdown: [[`${p} × ₱${service.perPerson.toLocaleString()} per guest`, amount]],
    };
  }
  if (!Number.isInteger(h) || h < service.includedHours || h > service.maxHours) {
    return { error: `The package is ${service.includedHours}–${service.maxHours} hours (8 AM–5 PM only).` };
  }
  const extraPeople = Math.max(0, p - service.includedPersons);
  const extraHours = Math.max(0, h - service.includedHours);
  const amount = service.base + extraPeople * service.extraPerson + extraHours * service.extraHour;
  return {
    amount,
    description: `Photoshoot Package · ${p} ${p === 1 ? 'person' : 'people'}, ${h} hours`,
    breakdown: [
      [`Package (up to ${service.includedPersons} people, ${service.includedHours} hours)`, service.base],
      ...(extraPeople ? [[`${extraPeople} extra ${extraPeople === 1 ? 'person' : 'people'} × ₱${service.extraPerson}`, extraPeople * service.extraPerson]] : []),
      ...(extraHours ? [[`${extraHours} extra hour${extraHours === 1 ? '' : 's'} × ₱${service.extraHour}`, extraHours * service.extraHour]] : []),
    ],
  };
}

// Room bookings (not corporate packages) get the spa discount.
export const isRoomGuest = reservation => Boolean(reservation?.roomId) && reservation?.type !== 'corporate';

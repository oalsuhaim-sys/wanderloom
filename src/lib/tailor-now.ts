/**
 * «فصّل الآن» / Tailor Now — shared (client-safe) model, pricing and day mapping.
 *
 * The visitor picks cities + days per city, answers a few style questions, and gets
 * Day 1 of a day-by-day plan built from the places bank. The remaining days are generated
 * only after the bank transfer is confirmed from the CRM (so unpaid days never exist).
 */

export type TailorLocale = 'ar' | 'en';

export const TAILOR_MIN_DAYS = 3;
export const TAILOR_MAX_DAYS = 30;
export const TAILOR_MAX_CITIES = 6;
/** Price (SAR) for each of the first TAILOR_LONG_TRIP_DAYS - 1 days. */
export const TAILOR_RATE_SHORT = 120;
/** Price (SAR) for every day from day TAILOR_LONG_TRIP_DAYS onward. */
export const TAILOR_RATE_LONG = 100;
/** Day number from which the lower rate applies (so a longer trip never costs less than a shorter one). */
export const TAILOR_LONG_TRIP_DAYS = 12;
export const TAILOR_CURRENCY = 'SAR';
/** A city needs at least this many active places in the bank to be offered. */
export const TAILOR_MIN_CITY_PLACES = 12;

export type TailorSegment = {
  /** Exact `places.city` label from the bank (Arabic free text). */
  city: string;
  days: number;
};

export type TailorAnswers = {
  travelers: 'solo' | 'couple' | 'family' | 'friends';
  travelersCount: number;
  pace: 'calm' | 'balanced' | 'active';
  dayStart: 'early' | 'mid' | 'late';
  interests: string[];
  food: string[];
  lodging: 'boutique' | 'luxury' | 'comfort';
  budget: 'comfort' | 'premium' | 'unlimited';
  dream: string;
  notes: string;
  season?: string;
};

export type TailorStop = {
  beat: string;
  time: string;
  title: string;
  notes: string;
  category: string;
  placeId?: string;
  placeName?: string;
  mapsUrl?: string;
  /** From the places bank: the place needs tickets or a table booking in advance. */
  bookingType?: 'tickets' | 'table';
  bookingUrl?: string;
};

export type TailorDay = {
  dayNumber: number;
  city: string;
  title: string;
  summary: string;
  stops: TailorStop[];
};

export type TailorPlanStatus = 'preview' | 'receipt_submitted' | 'paid' | 'ready' | 'failed';

export type TailorDaySlot = {
  dayNumber: number;
  city: string;
  dayInCity: number;
  cityDays: number;
  /** First day in a city that isn't the trip's first city (travel between cities). */
  isTransfer: boolean;
  isFirstDay: boolean;
  isLastDay: boolean;
};

/** What the public plan page receives — never includes contact details or internal fields. */
export type PublicTailorPlan = {
  token: string;
  locale: TailorLocale;
  firstName: string;
  countryId: string;
  countryLabel: string;
  segments: TailorSegment[];
  startDate: string | null;
  daysTotal: number;
  pricePerDay: number;
  totalPrice: number;
  currency: string;
  status: TailorPlanStatus;
  unlocked: boolean;
  days: TailorDay[];
  slots: TailorDaySlot[];
  /** Day numbers the visitor is entitled to that aren't generated yet. */
  pendingDays: number[];
  receiptSubmitted: boolean;
  lastError: string | null;
  /** The trip's last day has passed: the plan's days are hidden (like the expert itinerary). */
  finished: boolean;
};

export type TailorDestinationCity = {
  label: string;
  places: number;
  maxDays: number;
};

export type TailorDestination = {
  id: string;
  label: string;
  cities: TailorDestinationCity[];
};

/** Base daily rate shown to visitors (days 1–11). */
export function tailorRatePerDay(): number {
  return TAILOR_RATE_SHORT;
}

/** Days 1–11 at 120, day 12 onward at 100 — e.g. 11 days = 1,320 · 12 days = 1,420 · 20 days = 2,220. */
export function tailorTotalPrice(daysTotal: number): number {
  const days = Math.max(0, Math.trunc(daysTotal));
  const full = Math.min(days, TAILOR_LONG_TRIP_DAYS - 1);
  return full * TAILOR_RATE_SHORT + (days - full) * TAILOR_RATE_LONG;
}

export function tailorDaysTotal(segments: TailorSegment[]): number {
  return segments.reduce((n, s) => n + Math.max(0, Math.trunc(Number(s.days) || 0)), 0);
}

/** Max days we offer in one city, based on how many places the bank holds there. */
export function tailorCityMaxDays(placeCount: number): number {
  return Math.max(1, Math.min(14, Math.floor(placeCount / 7)));
}

/** Maps every trip day to its city, in travel order. */
export function tailorDaySlots(segments: TailorSegment[]): TailorDaySlot[] {
  const slots: TailorDaySlot[] = [];
  const total = tailorDaysTotal(segments);
  let dayNumber = 0;
  segments.forEach((seg, segIndex) => {
    const cityDays = Math.max(0, Math.trunc(Number(seg.days) || 0));
    for (let i = 1; i <= cityDays; i += 1) {
      dayNumber += 1;
      slots.push({
        dayNumber,
        city: seg.city,
        dayInCity: i,
        cityDays,
        isTransfer: segIndex > 0 && i === 1,
        isFirstDay: dayNumber === 1,
        isLastDay: dayNumber === total,
      });
    }
  });
  return slots;
}

export function formatSar(amount: number, locale: TailorLocale): string {
  const n = Math.round(amount);
  return locale === 'en'
    ? `SAR ${n.toLocaleString('en-US')}`
    : `${n.toLocaleString('ar-SA-u-nu-latn')} ريال`;
}

export function isTailorLocale(value: unknown): value is TailorLocale {
  return value === 'ar' || value === 'en';
}

/** Interest keys (stored) — labels live in the page copy. */
export const TAILOR_INTERESTS = [
  'culture',
  'nature',
  'food',
  'coffee',
  'shopping',
  'art',
  'photo',
  'adventure',
  'wellness',
  'family',
  'nightlife',
  'pop',
] as const;

export const TAILOR_FOOD = ['halal', 'seafood', 'vegetarian', 'flexible'] as const;

/** Last day of the trip as YYYY-MM-DD, or null when the plan has no start date. */
export function tailorTripEndDate(startDate: string | null | undefined, daysTotal: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((startDate ?? '').trim());
  if (!m) return null;
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(start)) return null;
  const end = new Date(start + (Math.max(1, Math.trunc(daysTotal)) - 1) * 86_400_000);
  return end.toISOString().slice(0, 10);
}

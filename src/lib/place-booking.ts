/**
 * نوع الحجز المسموح حسب تصنيف المكان:
 * - مطعم / مقهى → حجز طاولة فقط
 * - معالم / ترفيه / طبيعة / وجهات / تسوق → تذاكر فقط
 * - بدون تصنيف (محطة مكتوبة يدوياً) → الاثنين
 */
export type PlaceBookingType = 'tickets' | 'table';

const FOOD_CODES = new Set(['r', 'c']);
const TICKET_CODES = new Set(['l', 'f', 'o', 'd', 's']);

export function allowedBookingTypesForCategory(category: unknown): PlaceBookingType[] {
  const raw = String(category ?? '').trim().toLowerCase();
  if (!raw) return ['tickets', 'table'];
  if (FOOD_CODES.has(raw) || /مطعم|مقهى|كافيه|كوفي|restaurant|cafe|café|coffee/.test(raw)) {
    return ['table'];
  }
  if (TICKET_CODES.has(raw) || /معلم|ترفيه|طبيعة|وجهة|تسوق|لاونج|attraction|landmark|entertainment|museum|park/.test(raw)) {
    return ['tickets'];
  }
  return ['tickets', 'table'];
}

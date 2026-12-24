/**
 * الفندق الذي يحدده العميل بنفسه في نموذج «سجّل رحلتك».
 *
 * يُحفظ كعنصر داخل `leads.accommodation_type` (بدون أعمدة جديدة) بصيغة مقروءة:
 *   «فندق محدد: Radisson Blu Hotel, Istanbul Pera · نوع الغرفة: ديلوكس»
 * فيظهر كما هو في الرادار والواتساب، ويقرأه عرض السعر ويضعه في خيارات الفنادق.
 */
import {
  createEmptyHotelOption,
  type QuotationHotelOption,
} from '@/lib/interactive-quotation';

export const PREFERRED_HOTEL_PREFIX = 'فندق محدد:';
const ROOM_LABEL = 'نوع الغرفة:';
const MAX_LEN = 120;

export type PreferredHotel = { hotel: string; room: string };

function clean(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LEN);
}

/** «فندق محدد: X · نوع الغرفة: Y» — null لو اسم الفندق فاضي. */
export function formatPreferredHotelEntry(hotel: unknown, room: unknown): string | null {
  const name = clean(hotel).replace(/·/g, '-');
  if (!name) return null;
  const roomType = clean(room).replace(/·/g, '-');
  return roomType
    ? `${PREFERRED_HOTEL_PREFIX} ${name} · ${ROOM_LABEL} ${roomType}`
    : `${PREFERRED_HOTEL_PREFIX} ${name}`;
}

function toList(values: unknown): string[] {
  if (Array.isArray(values)) return values.map((v) => String(v ?? '').trim()).filter(Boolean);
  const s = String(values ?? '').trim();
  return s ? s.split(/\s*·\s*(?=فندق محدد:)|\n/) : [];
}

function isEntry(value: string): boolean {
  return value.trim().startsWith(PREFERRED_HOTEL_PREFIX);
}

/** يقرأ الفندق المحدد من accommodation_type (مصفوفة أو نص). */
export function parsePreferredHotel(values: unknown): PreferredHotel | null {
  const entry = toList(values).find(isEntry);
  if (!entry) return null;
  const body = entry.trim().slice(PREFERRED_HOTEL_PREFIX.length).trim();
  const roomAt = body.indexOf(ROOM_LABEL);
  const hotel = (roomAt === -1 ? body : body.slice(0, roomAt)).split('·')[0].trim();
  const room = roomAt === -1 ? '' : body.slice(roomAt + ROOM_LABEL.length).split('·')[0].trim();
  return hotel ? { hotel, room } : null;
}

/** باقي تفضيلات الإقامة بدون عنصر الفندق المحدد. */
export function withoutPreferredHotel(values: string[] | null | undefined): string[] {
  return (values ?? []).filter((v) => !isEntry(String(v ?? '')));
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function sameHotel(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 6 && (x.includes(y) || y.includes(x)));
}

/**
 * يضع فندق العميل أول خيار في الفنادق (مع نوع الغرفة).
 * - لو الفندق موجود أصلاً بالاسم: يُقدَّم للأعلى ويُكمل نوع الغرفة إن كان فاضياً.
 * - المدينة: مدينة الفندق في قاعدة الفنادق إن وُجد، وإلا أول وجهة في العرض.
 * - الصفوف الفاضية تماماً تُحذف.
 */
export function applyPreferredHotelToOptions(
  options: QuotationHotelOption[],
  preferred: PreferredHotel | null,
  context: {
    destinations?: string[];
    hotelBank?: Array<{ name?: string | null; city?: string | null }>;
  } = {},
): QuotationHotelOption[] {
  if (!preferred?.hotel) return options;
  const filled = options.filter(
    (h) => String(h.name ?? '').trim() || String(h.city ?? '').trim() || String(h.description ?? '').trim() || Number(h.price) > 0,
  );

  const existing = filled.find((h) => sameHotel(String(h.name ?? ''), preferred.hotel));
  if (existing) {
    const moved: QuotationHotelOption = {
      ...existing,
      description: String(existing.description ?? '').trim() || preferred.room,
    };
    return [moved, ...filled.filter((h) => h !== existing)];
  }

  const destinations = (context.destinations ?? []).map((d) => String(d ?? '').trim()).filter(Boolean);
  const bankRow = (context.hotelBank ?? []).find((h) => sameHotel(String(h.name ?? ''), preferred.hotel));
  const bankCity = String(bankRow?.city ?? '').trim();
  const city =
    (bankCity &&
      (destinations.find((d) => d === bankCity) ||
        destinations.find((d) => norm(d).includes(norm(bankCity)) || norm(bankCity).includes(norm(d))))) ||
    destinations[0] ||
    bankCity ||
    '';

  const option: QuotationHotelOption = {
    ...createEmptyHotelOption(),
    city,
    name: String(bankRow?.name ?? '').trim() || preferred.hotel,
    description: preferred.room,
  };
  return [option, ...filled];
}

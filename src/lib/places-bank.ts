import type { SupabaseClient } from '@supabase/supabase-js';

import { canonicalTripCountryId } from '@/lib/destination-match';
import { TRIP_DESTINATIONS, type TripCountryDef } from '@/lib/trip-destination-data';
import { isPlacesCoordinateSchemaError } from '@/lib/places-proximity';
import type { PlaceBankRow } from '@/types/place';

/** سقف جلب بنك الأماكن — يتجاوز حد PostgREST الافتراضي (1000) عبر التجزئة */
export const PLACES_BANK_FETCH_LIMIT = 10_000;

/** حجم صفحة العرض في المكوّنات ذات الترقيم (PlacesBankExplorer وغيرها) */
export const PLACES_BANK_PAGE_SIZE = 200;

/** جدول Supabase الوحيد لبنك الأماكن — لا mock ولا marketing_content */
export const PLACES_BANK_TABLE = 'places';

/** أعمدة قائمة البنك — لا تستخدم select('*') في واجهات التصفح */
export const PLACES_BANK_LIST_SELECT =
  'id, name, country, city, branch_name, map_url, maps_url, category, image_url, sub_tag, latitude, longitude, booking_type, booking_url';
export const PLACES_BANK_LIST_SELECT_MINIMAL =
  'id, name, country, city, category, image_url, sub_tag';

/** Progressive selects when optional columns are missing from schema */
const PLACES_BANK_SELECT_FALLBACKS = [
  PLACES_BANK_LIST_SELECT,
  // Before places_booking.sql
  'id, name, country, city, branch_name, map_url, maps_url, category, image_url, sub_tag, latitude, longitude',
  'id, name, country, city, branch_name, map_url, category, image_url, sub_tag, latitude, longitude',
  'id, name, country, city, category, image_url, sub_tag, latitude, longitude',
  PLACES_BANK_LIST_SELECT_MINIMAL,
  'id, name, country, city, category, image_url',
  'id, name, country, city, category',
  'id, name, country, city',
  'id, name',
] as const;

export type PlacesBankFetchFilters = {
  search?: string;
  category?: string;
};

export type PlacesBankViewFilters = {
  countries?: string[];
  /** فلتر المدينة اليدوي من القائمة المنسدلة — لا يُربط تلقائياً بمدن المسار */
  cityFilter?: string;
  search?: string;
  category?: string;
};

export type PlacesBankPageParams = PlacesBankViewFilters & {
  page?: number;
  pageSize?: number;
};

export type PlacesBankPageResult = {
  rows: PlaceBankRow[];
  total: number;
};

/** تسميات الفئات — رموز DB القصيرة (r/c/l/f/o/d) + تراثية */
export const PLACES_BANK_CATEGORIES: Record<string, string> = {
  r: 'مطعم 🍽️',
  c: 'مقهى ☕',
  l: 'لاونج / معلم 🏛️',
  f: 'ترفيه عائلي 🎡',
  o: 'طبيعة / أخرى 🌳',
  d: 'وجهة رئيسية 📍',
  // legacy codes still present in older rows
  s: 'تسوق 🛍️',
  h: 'فندق 🏨',
};

export const PLACE_CATEGORY_OPTIONS = [
  { id: 'r', label: 'مطعم 🍽️' },
  { id: 'c', label: 'مقهى ☕' },
  { id: 'l', label: 'لاونج / معلم 🏛️' },
  { id: 'f', label: 'ترفيه عائلي 🎡' },
  { id: 'o', label: 'طبيعة / أخرى 🌳' },
  { id: 'd', label: 'وجهة رئيسية 📍' },
] as const;

/** أسماء إنجليزية / DB شائعة لكل دولة في TRIP_DESTINATIONS */
const COUNTRY_ENGLISH_ALIASES: Record<string, string[]> = {
  indonesia: ['Indonesia', 'ID'],
  japan: ['Japan', 'JP'],
  korea: ['South Korea', 'Korea', 'KR'],
  china: ['China', 'CN'],
  canada: ['Canada', 'CA'],
  south_africa: ['South Africa', 'ZA'],
  germany: ['Germany', 'DE', 'Deutschland'],
  spain: ['Spain', 'España', 'Espana', 'Espanya', 'ESP'],
  italy: ['Italy', 'Italia', 'IT'],
  france: ['France', 'FR'],
  uk: ['United Kingdom', 'UK', 'Britain', 'Great Britain', 'GB'],
  usa: ['United States', 'USA', 'US', 'America'],
  portugal: ['Portugal', 'PT'],
  belgium: ['Belgium', 'BE'],
  netherlands: ['Netherlands', 'Holland', 'NL'],
  czech: ['Czech Republic', 'Czechia', 'CZ'],
  poland: ['Poland', 'PL'],
  austria: ['Austria', 'AT'],
  sweden: ['Sweden', 'SE'],
  russia: ['Russia', 'RU'],
  hungary: ['Hungary', 'HU'],
  turkey: ['Turkey', 'Türkiye', 'Turkiye', 'TR'],
  switzerland: ['Switzerland', 'CH'],
};

function normalizeGeoToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/[ى]/g, 'ي')
    .replace(/[ة]/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function arabicHamzaVariants(label: string): string[] {
  const base = label.trim();
  if (!base) return [];
  return [
    base,
    base.replace(/إ/g, 'ا').replace(/أ/g, 'ا').replace(/آ/g, 'ا'),
    base.replace(/ا/g, 'إ'),
    base.replace(/اس/g, 'إس').replace(/إس/g, 'اس'),
  ];
}

function findTripCountry(input: string): TripCountryDef | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  return TRIP_DESTINATIONS.find(
    (c) => c.id === trimmed || c.labelAr === trimmed || normalizeGeoToken(c.labelAr) === normalizeGeoToken(trimmed),
  );
}

/** يوسّع تسمية الدولة (عربي/إنجليزي) إلى كل الصيغ المحتملة في DB */
export function expandCountryMatchTerms(countryLabels: string[]): string[] {
  const terms = new Set<string>();
  for (const raw of countryLabels) {
    const label = raw.trim();
    if (!label) continue;
    terms.add(label);
    for (const variant of arabicHamzaVariants(label)) terms.add(variant);

    const def = findTripCountry(label);
    if (def) {
      terms.add(def.labelAr);
      terms.add(def.id);
      for (const variant of arabicHamzaVariants(def.labelAr)) terms.add(variant);
      for (const en of COUNTRY_ENGLISH_ALIASES[def.id] ?? []) terms.add(en);
    }
  }
  return [...terms].filter(Boolean);
}

export function placeRowMatchesCountryTerms(
  place: { country?: string | null },
  terms: string[],
): boolean {
  if (!terms.length) return true;
  const placeCountry = normalizeGeoToken(String(place.country ?? ''));
  if (!placeCountry) return false;
  return terms.some((term) => {
    const needle = normalizeGeoToken(term);
    if (!needle) return false;
    return (
      placeCountry === needle ||
      placeCountry.includes(needle) ||
      needle.includes(placeCountry)
    );
  });
}

export function placeRowMatchesCityFilter(
  place: { city?: string | null },
  cityFilter: string,
): boolean {
  const needle = normalizeGeoToken(cityFilter);
  if (!needle) return true;
  const placeCity = normalizeGeoToken(String(place.city ?? ''));
  if (!placeCity) return false;
  return placeCity === needle || placeCity.includes(needle) || needle.includes(placeCity);
}

/** فلترة العرض على العميل — دعم إسبانيا/اسبانia/Spain وغيرها */
export function filterPlacesBankInventory<T extends PlaceBankRow>(
  places: T[],
  filters: PlacesBankViewFilters,
): T[] {
  const countries = (filters.countries ?? []).map((c) => c.trim()).filter(Boolean);
  const countryTerms = expandCountryMatchTerms(countries);
  const search = filters.search?.trim().toLowerCase() ?? '';
  const category = filters.category?.trim() ?? '';
  const cityFilter = filters.cityFilter?.trim() ?? '';

  return places.filter((place) => {
    if (countryTerms.length && !placeRowMatchesCountryTerms(place, countryTerms)) return false;
    if (cityFilter && !placeRowMatchesCityFilter(place, cityFilter)) return false;
    if (category && String(place.category ?? '') !== category) return false;
    if (search) {
      const name = String(place.name ?? '').toLowerCase();
      const city = String(place.city ?? '').toLowerCase();
      if (!name.includes(search) && !city.includes(search)) return false;
    }
    return true;
  });
}

function isPlacesSelectSchemaError(message: string): boolean {
  return (
    isPlacesCoordinateSchemaError(message) ||
    /column|schema cache|does not exist/i.test(message)
  );
}

/**
 * يجلب المخزون الكامل من جدول `places` (حتى 10,000) — للاستخدامات المجمّعة فقط
 * (مثل محرك القرب). لواجهات التصفح استخدم fetchPlacesBankPage.
 */
export async function fetchAllPlacesBank(
  client: SupabaseClient,
  filters?: PlacesBankFetchFilters,
): Promise<PlaceBankRow[]> {
  const all: PlaceBankRow[] = [];
  const pageSize = 1000;
  let columns: string = PLACES_BANK_LIST_SELECT;
  let selectIdx = 0;

  for (let offset = 0; offset < PLACES_BANK_FETCH_LIMIT; offset += pageSize) {
    let q = client
      .from(PLACES_BANK_TABLE)
      .select(columns)
      .order('name', { ascending: true });
    if (filters?.search?.trim()) q = q.ilike('name', `%${filters.search.trim()}%`);
    if (filters?.category?.trim()) q = q.eq('category', filters.category.trim());

    const { data, error } = await q.range(offset, offset + pageSize - 1);
    if (
      error &&
      isPlacesSelectSchemaError(error.message ?? '') &&
      selectIdx < PLACES_BANK_SELECT_FALLBACKS.length - 1
    ) {
      selectIdx += 1;
      columns = PLACES_BANK_SELECT_FALLBACKS[selectIdx];
      console.warn('[fetchAllPlacesBank] select fallback →', columns, error.message);
      offset -= pageSize;
      continue;
    }
    if (error) {
      console.error('[fetchAllPlacesBank] Supabase error:', error.message);
      throw error;
    }
    if (!data?.length) break;
    all.push(...((data ?? []) as unknown as PlaceBankRow[]));
    if (data.length < pageSize) break;
  }

  return all.slice(0, PLACES_BANK_FETCH_LIMIT);
}

function applyPlacesBankFilters(
   
  q: any,
  filters: PlacesBankViewFilters,
  opts?: { skipCountry?: boolean },
) {
  const search = filters.search?.trim();
  const category = filters.category?.trim();
  const cityFilter = filters.cityFilter?.trim();
  const countries = (filters.countries ?? []).map((c) => c.trim()).filter(Boolean);
  const countryTerms = expandCountryMatchTerms(countries);

  if (search) {
    const escaped = search.replace(/[%_,.()]/g, ' ').trim();
    if (escaped) {
      q = q.or(`name.ilike.%${escaped}%,city.ilike.%${escaped}%`);
    }
  }
  if (category) q = q.eq('category', category);
  if (cityFilter) {
    const cityEscaped = cityFilter.replace(/[%_,.()]/g, ' ').trim();
    if (cityEscaped) q = q.ilike('city', `%${cityEscaped}%`);
  }
  /**
   * Country: use `.in()` with expanded aliases.
   * Do NOT call a second `.or()` here — it overwrites the search `.or()` in PostgREST.
   * If `.in` matches nothing, fetchPlacesBankPage retries with skipCountry.
   */
  if (!opts?.skipCountry && countryTerms.length) {
    const unique = [...new Set(countryTerms)].slice(0, 40);
    q = q.in('country', unique);
  }
  return q;
}

/**
 * صفحة واحدةحد من بنك الأماكن مع أعمدة ضيقة + count — للاستخدام في Timeline / Modal / Explorer.
 */
export async function fetchPlacesBankPage(
  client: SupabaseClient,
  params: PlacesBankPageParams = {},
): Promise<PlacesBankPageResult> {
  const page = Math.max(0, params.page ?? 0);
  const pageSize = Math.max(1, Math.min(params.pageSize ?? PLACES_BANK_PAGE_SIZE, 500));
  const from = page * pageSize;
  const to = from + pageSize - 1;
  const countries = (params.countries ?? []).map((c) => c.trim()).filter(Boolean);

  const run = async (columns: string, skipCountry = false) => {
    let q = client
      .from(PLACES_BANK_TABLE)
      .select(columns, { count: 'exact' })
      .order('name', { ascending: true });
    q = applyPlacesBankFilters(q, params, { skipCountry });
    return q.range(from, to);
  };

  let data: unknown[] | null = null;
  let count: number | null = null;
  let error: { message?: string } | null = null;
  let usedColumns: string = PLACES_BANK_SELECT_FALLBACKS[0];

  for (let i = 0; i < PLACES_BANK_SELECT_FALLBACKS.length; i++) {
    usedColumns = PLACES_BANK_SELECT_FALLBACKS[i];
    const result = await run(usedColumns, false);
    data = result.data as unknown[] | null;
    count = result.count;
    error = result.error;

    if (!error) break;

    console.error('[fetchPlacesBankPage] Supabase error:', error.message, {
      columns: usedColumns,
    });

    if (!isPlacesSelectSchemaError(error.message ?? '')) {
      break;
    }
  }

  // Country filter matched nothing — retry without country so the bank is not empty
  if (!error && countries.length > 0 && (count ?? 0) === 0 && !(data?.length)) {
    console.warn('[fetchPlacesBankPage] country filter returned 0 — retrying without country');
    const result = await run(usedColumns, true);
    if (!result.error) {
      data = result.data as unknown[] | null;
      count = result.count;
      error = null;
    } else {
      console.error('[fetchPlacesBankPage] retry without country failed:', result.error.message);
      error = result.error;
    }
  }

  if (error) {
    console.error('[fetchPlacesBankPage] final failure:', error.message);
    throw error;
  }

  const rows = (data ?? []) as unknown as PlaceBankRow[];
  const filtered =
    countries.length > 0
      ? filterPlacesBankInventory(rows, { countries })
      : rows;

  // If soft filter wiped the page but DB had rows, keep DB rows (avoid empty UI)
  const finalRows = filtered.length > 0 || countries.length === 0 ? filtered : rows;

  return {
    rows: finalRows,
    total: count ?? finalRows.length,
  };
}

/** مصدر الحقيقة الوحيد لدول/مدن القوائم المنسدلة والأزرار */
export type PlacesBankDestinations = {
  countries: string[];
  citiesByCountry: Record<string, string[]>;
  /** دول فيها أماكن في البنك لكنها مو في قائمة الدول المعتمدة (مخفية من القوائم) */
  unapproved?: { label: string; cities: string[] }[];
  /** countries = جدول الدول المعتمدة · static = القائمة الثابتة (الجدول غير متاح) */
  source?: 'countries' | 'static';
};

/** صف من جدول الدول المعتمدة (countries) */
export type ApprovedCountryRow = {
  id: string;
  name_ar: string;
  name_en?: string | null;
  cities?: unknown;
  sort_order?: number | null;
};

function approvedCountryKeys(row: ApprovedCountryRow): string[] {
  const id = String(row.id ?? '').trim();
  const keys = [
    id === 'south_korea' ? 'korea' : id,
    canonicalTripCountryId(row.name_ar, row.name_en, id) ?? '',
    normalizeGeoToken(row.name_ar),
    normalizeGeoToken(String(row.name_en ?? '')),
  ];
  return keys.filter(Boolean);
}

function placesLabelKeys(label: string): string[] {
  return [
    resolvePlacesBankCountryMeta(label).id,
    canonicalTripCountryId(label) ?? '',
    normalizeGeoToken(label),
  ].filter(Boolean);
}

function citiesFromRow(row: ApprovedCountryRow): string[] {
  const raw = row.cities;
  const list = Array.isArray(raw) ? raw : [];
  const own = list.map((c) => String(c ?? '').trim()).filter(Boolean);
  if (own.length) return own;
  // الجدول بدون مدن (أو بدون عمود cities) → مدن الدولة المعروفة من القائمة الثابتة
  const id = String(row.id ?? '').trim();
  const known =
    TRIP_DESTINATIONS.find((c) => c.id === (id === 'south_korea' ? 'korea' : id)) ??
    TRIP_DESTINATIONS.find((c) => c.labelAr === row.name_ar);
  return known ? known.cities.map((c) => c.labelAr) : [];
}

/**
 * القائمة المعتمدة هي المرجع: كل دولة معتمدة تظهر (بمدنها + مدن البنك)،
 * ودول البنك غير المعتمدة تنخفي وتنرجع في `unapproved`.
 * دولة لها أماكن تحتفظ باسمها كما هو في البنك (عشان فلترة الأماكن تشتغل).
 */
export function applyApprovedCountries(
  placesMap: Map<string, Set<string>>,
  approved: ApprovedCountryRow[],
): PlacesBankDestinations {
  const rowByKey = new Map<string, ApprovedCountryRow>();
  for (const row of approved) {
    for (const key of approvedCountryKeys(row)) {
      if (!rowByKey.has(key)) rowByKey.set(key, row);
    }
  }

  const out = new Map<string, Set<string>>();
  const matchedRows = new Set<ApprovedCountryRow>();
  const unapproved: { label: string; cities: string[] }[] = [];

  for (const [label, cities] of placesMap) {
    const row = placesLabelKeys(label)
      .map((key) => rowByKey.get(key))
      .find(Boolean);
    if (!row) {
      unapproved.push({ label, cities: [...cities].sort((a, b) => a.localeCompare(b, 'ar')) });
      continue;
    }
    matchedRows.add(row);
    const merged = new Set(cities);
    for (const city of citiesFromRow(row)) merged.add(city);
    out.set(label, merged);
  }

  for (const row of approved) {
    if (matchedRows.has(row)) continue;
    const label = String(row.name_ar ?? '').trim();
    if (!label || out.has(label)) continue;
    out.set(label, new Set(citiesFromRow(row)));
  }

  const countries = [...out.keys()].sort((a, b) => a.localeCompare(b, 'ar'));
  const citiesByCountry: Record<string, string[]> = {};
  for (const country of countries) {
    citiesByCountry[country] = [...(out.get(country) ?? [])].sort((a, b) => a.localeCompare(b, 'ar'));
  }
  return {
    countries,
    citiesByCountry,
    unapproved: unapproved.sort((a, b) => a.label.localeCompare(b.label, 'ar')),
    source: 'countries',
  };
}

/** يقرأ الدول المعتمدة النشطة — null لو الجدول/العمود غير موجود أو فاضي (نرجع للقائمة الثابتة) */
async function fetchApprovedCountries(client: SupabaseClient): Promise<ApprovedCountryRow[] | null> {
  const { data, error } = await client
    .from('countries')
    // * عشان يشتغل مع جدول الدول الموجود حتى لو ما فيه عمود cities أو name_en
    .select('*')
    .eq('is_active', true);
  if (error) {
    console.warn('[getPlacesBankDestinations] countries table unavailable:', error.message);
    return null;
  }
  const rows = (data ?? []) as ApprovedCountryRow[];
  return rows.length ? rows : null;
}

const EMPTY_PLACES_BANK_DESTINATIONS: PlacesBankDestinations = {
  countries: [],
  citiesByCountry: {},
};

function slugifyDestinationToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^\w\u0600-\u06FF-]/g, '');
}

function resolvePlacesBankCountryMeta(countryLabel: string): { id: string; labelAr: string } {
  const known = findTripCountry(countryLabel);
  if (known) return { id: known.id, labelAr: known.labelAr };

  const normalized = normalizeGeoToken(countryLabel);
  for (const [id, aliases] of Object.entries(COUNTRY_ENGLISH_ALIASES)) {
    if (aliases.some((alias) => normalizeGeoToken(alias) === normalized)) {
      const def = TRIP_DESTINATIONS.find((c) => c.id === id);
      return { id, labelAr: def?.labelAr ?? countryLabel };
    }
  }

  return {
    id: slugifyDestinationToken(countryLabel) || countryLabel,
    labelAr: countryLabel,
  };
}

/**
 * يجلب الدول والمدن المميزة من جدول بنك الأماكن (`places`).
 * الناتج: `{ countries, citiesByCountry }` — مصدر الحقيقة لكل قوائم الوجهات.
 */
export async function getPlacesBankDestinations(
  client: SupabaseClient,
  /** عميل لقراءة جدول الدول (الخادم يمرّر عميل الخدمة لأن صلاحيات القراءة العامة ممكن تمنعه) */
  countriesClient: SupabaseClient = client,
): Promise<PlacesBankDestinations> {
  const map = new Map<string, Set<string>>();
  const pageSize = 1000;

  for (let offset = 0; offset < PLACES_BANK_FETCH_LIMIT; offset += pageSize) {
    const { data, error } = await client
      .from(PLACES_BANK_TABLE)
      .select('country, city')
      .order('country', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      console.error('[getPlacesBankDestinations]', error.message);
      throw error;
    }
    if (!data?.length) break;

    for (const row of data) {
      const country = String((row as { country?: string | null }).country ?? '').trim();
      if (!country) continue;
      const city = String((row as { city?: string | null }).city ?? '').trim();
      if (!map.has(country)) map.set(country, new Set());
      if (city) map.get(country)!.add(city);
    }

    if (data.length < pageSize) break;
  }

  const approved = await fetchApprovedCountries(countriesClient);
  if (approved) return applyApprovedCountries(map, approved);

  // Every curated destination (TRIP_DESTINATIONS) is always selectable — with its main cities —
  // even before the bank has places for it (e.g. a newly added country). Countries the bank already
  // has keep their bank cities only, so no duplicate city spellings appear.
  const present = new Set<string>();
  for (const label of map.keys()) {
    present.add(resolvePlacesBankCountryMeta(label).id);
    const canonical = canonicalTripCountryId(label);
    if (canonical) present.add(canonical);
  }
  for (const country of TRIP_DESTINATIONS) {
    if (present.has(country.id)) continue;
    map.set(country.labelAr, new Set(country.cities.map((c) => c.labelAr)));
  }

  const countries = [...map.keys()].sort((a, b) => a.localeCompare(b, 'ar'));
  const citiesByCountry: Record<string, string[]> = {};
  for (const country of countries) {
    citiesByCountry[country] = [...(map.get(country) ?? [])].sort((a, b) =>
      a.localeCompare(b, 'ar'),
    );
  }

  return countries.length
    ? { countries, citiesByCountry, source: 'static' }
    : EMPTY_PLACES_BANK_DESTINATIONS;
}

/** يحوّل ناتج بنك الأماكن إلى شكل TripCountryDef للنماذج العامة والـ DNA */
export function placesBankToTripDestinations(
  destinations: PlacesBankDestinations,
): TripCountryDef[] {
  const byId = new Map<string, TripCountryDef>();

  for (const countryLabel of destinations.countries) {
    const { id, labelAr } = resolvePlacesBankCountryMeta(countryLabel);
    const cityLabels = destinations.citiesByCountry[countryLabel] ?? [];
    const nextCities = cityLabels.map((city) => ({
      id: slugifyDestinationToken(city) || city,
      labelAr: city,
    }));

    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, { id, labelAr, cities: nextCities });
      continue;
    }

    const seen = new Set(existing.cities.map((c) => c.labelAr));
    const mergedCities = [...existing.cities];
    for (const city of nextCities) {
      if (seen.has(city.labelAr)) continue;
      seen.add(city.labelAr);
      mergedCities.push(city);
    }
    byId.set(id, {
      ...existing,
      labelAr: existing.labelAr || labelAr,
      cities: mergedCities.sort((a, b) => a.labelAr.localeCompare(b.labelAr, 'ar')),
    });
  }

  return [...byId.values()].sort((a, b) => a.labelAr.localeCompare(b.labelAr, 'ar'));
}

/** مدن مميزة لفلتر الواجهة — مسح خفيف لعمود city فقط */
export async function fetchPlacesBankCityOptions(
  client: SupabaseClient,
  countries?: string[],
): Promise<string[]> {
  const countryTerms = expandCountryMatchTerms(
    (countries ?? []).map((c) => c.trim()).filter(Boolean),
  );
  const cities = new Set<string>();
  const pageSize = 1000;

  for (let offset = 0; offset < 4000; offset += pageSize) {
    let q = client.from(PLACES_BANK_TABLE).select('city').order('city', { ascending: true });
    if (countryTerms.length) {
      q = q.in('country', [...new Set(countryTerms)].slice(0, 40));
    }
    const { data, error } = await q.range(offset, offset + pageSize - 1);
    if (error) {
      console.error('[fetchPlacesBankCityOptions]', error.message);
      if (countryTerms.length) {
        const fallback = await client
          .from(PLACES_BANK_TABLE)
          .select('city')
          .order('city', { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (fallback.error) throw fallback.error;
        for (const row of fallback.data ?? []) {
          const city = String((row as { city?: string }).city ?? '').trim();
          if (city) cities.add(city);
        }
        if ((fallback.data?.length ?? 0) < pageSize) break;
        continue;
      }
      throw error;
    }
    if (!data?.length) break;
    for (const row of data) {
      const city = String((row as { city?: string }).city ?? '').trim();
      if (city) cities.add(city);
    }
    if (data.length < pageSize) break;
  }

  return [...cities].sort((a, b) => a.localeCompare(b, 'ar'));
}

export function placeBankCategoryLabel(code: string): string {
  return PLACES_BANK_CATEGORIES[code] ?? PLACES_BANK_CATEGORIES.o ?? '🧭 أخرى';
}

export function placeBankMapsSearchUrl(
  place: Pick<PlaceBankRow, 'name' | 'city' | 'country' | 'branch_name' | 'map_url' | 'maps_url' | 'google_maps_url'>,
): string {
  const direct = String(place.map_url || place.maps_url || place.google_maps_url || '').trim();
  if (direct) return direct;
  const q = [place.name, place.branch_name, place.city, place.country].filter(Boolean).join(' ');
  return `https://www.google.com/maps/search/${encodeURIComponent(q)}`;
}

export function placeBankGeocodeQuery(
  place: Pick<PlaceBankRow, 'name' | 'city' | 'country' | 'branch_name'>,
): string {
  return [place.name, place.branch_name, place.city, place.country].filter(Boolean).join(', ');
}

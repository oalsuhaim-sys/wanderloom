import { createHash, randomBytes } from 'node:crypto';

import Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';

import { extractJsonObject } from '@/lib/ai-generate-itinerary';
import { canonicalizePhoneWa } from '@/lib/client-intake-pipeline';
import { isTripFinished } from '@/lib/client-portal-trip-phase';
import { canonicalTripCountryId } from '@/lib/destination-match';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { supabaseUrl } from '@/lib/supabase/credentials';
import {
  isTailorLocale,
  tailorCityMaxDays,
  tailorDaySlots,
  tailorDaysTotal,
  tailorRatePerDay,
  tailorTripEndDate,
  tailorTotalPrice,
  TAILOR_CURRENCY,
  TAILOR_FOOD,
  TAILOR_INTERESTS,
  TAILOR_MAX_CITIES,
  TAILOR_MAX_DAYS,
  TAILOR_MIN_CITY_PLACES,
  TAILOR_MIN_DAYS,
  type PublicTailorPlan,
  type TailorAnswers,
  type TailorDay,
  type TailorDaySlot,
  type TailorDestination,
  type TailorLocale,
  type TailorPlanStatus,
  type TailorSegment,
  type TailorStop,
} from '@/lib/tailor-now';
import {
  formatKm,
  MAX_EVENING_LEG_KM,
  MAX_LEG_KM,
  MIN_FOOD_RATING,
  parseCoord,
  passesQuality,
  placePoint,
  planCityZones,
  routeLegs,
  zoneShortlist,
  type DayZone,
  type GeoCandidate,
} from '@/lib/tailor-now-geo';

export const TAILOR_TABLE = 'tailor_plans';

/** Opus by owner decision (quality over cost). Override with ANTHROPIC_TAILOR_MODEL. */
export function tailorModel(): string {
  return (process.env.ANTHROPIC_TAILOR_MODEL ?? '').trim() || 'claude-opus-5-5';
}

/** USD per million tokens — Claude Opus 5.5 list prices (platform.claude.com/docs/en/about-claude/pricing). */
const RATES = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 };

/** Days generated per request (each day is its own Claude call, run in parallel). */
const DAYS_PER_REQUEST = 2;
/** A generation lock older than this is considered abandoned. */
const LOCK_TTL_MS = 3 * 60 * 1000;

export type TailorPlanRow = {
  id: string;
  access_token: string;
  created_at: string;
  locale: string;
  full_name: string;
  phone_wa: string;
  email: string | null;
  country_id: string;
  country_label: string | null;
  segments: unknown;
  start_date: string | null;
  answers: unknown;
  days_total: number;
  price_per_day: number;
  total_price: number;
  currency: string;
  status: string;
  days: unknown;
  receipt_url: string | null;
  receipt_submitted_at: string | null;
  paid_at: string | null;
  lead_id: string | null;
  generation_started_at: string | null;
  ai_model: string | null;
  ai_usage: unknown;
  last_error: string | null;
  updated_at?: string | null;
};

export class TailorError extends Error {
  constructor(
    public code: string,
    public status = 400,
  ) {
    super(code);
  }
}

function admin(): SupabaseClient {
  return createSupabaseAdminClient();
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown, max = 500): string {
  return String(v ?? '').trim().slice(0, max);
}

export function hashIp(ip: string | null | undefined): string | null {
  const v = String(ip ?? '').split(',')[0]?.trim();
  if (!v) return null;
  return createHash('sha256').update(`wl-tailor:${v}`).digest('hex').slice(0, 32);
}

// ─────────────────────────────────────────────────────────────── destinations

type PlaceRow = {
  id: string;
  name: string | null;
  name_en: string | null;
  country: string | null;
  city: string | null;
  category: string | null;
  sub_tag: string | null;
  rating: number | string | null;
  tip_ar: string | null;
  map_url: string | null;
  is_active: boolean | null;
  branch_name?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  booking_type?: string | null;
  booking_url?: string | null;
};

let enabledCache: { at: number; value: boolean } | null = null;

/**
 * Feature switch: «فصّل الآن» is offered only when its table exists and Claude is configured
 * (and TAILOR_NOW_ENABLED isn't "false"). Until then the site behaves exactly as before.
 */
export async function isTailorEnabled(): Promise<boolean> {
  if ((process.env.TAILOR_NOW_ENABLED ?? '').trim().toLowerCase() === 'false') return false;
  if (!(process.env.ANTHROPIC_API_KEY ?? '').trim()) return false;
  if (enabledCache && Date.now() - enabledCache.at < (enabledCache.value ? 5 * 60_000 : 60_000)) return enabledCache.value;
  let value = false;
  try {
    // A real GET (not HEAD): HEAD requests can come back without an error body for a missing table.
    const { data, error } = await admin().from(TAILOR_TABLE).select('id').limit(1);
    value = !error && Array.isArray(data);
  } catch {
    value = false;
  }
  enabledCache = { at: Date.now(), value };
  return value;
}

let destinationsCache: { at: number; data: TailorDestination[] } | null = null;

/** Countries + cities that have enough places in the bank to build days from. */
export async function getTailorDestinations(): Promise<TailorDestination[]> {
  if (destinationsCache && Date.now() - destinationsCache.at < 5 * 60 * 1000) return destinationsCache.data;
  const db = admin();
  const counts = new Map<string, { label: string; cities: Map<string, number> }>();
  const pageSize = 1000;
  for (let offset = 0; offset < 20_000; offset += pageSize) {
    const { data, error } = await db
      .from('places')
      .select('country, city, is_active')
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ country: string | null; city: string | null; is_active: boolean | null }>;
    for (const row of rows) {
      if (row.is_active === false) continue;
      const country = str(row.country);
      const city = str(row.city);
      if (!country || !city) continue;
      const id = canonicalTripCountryId(country) ?? country;
      const entry = counts.get(id) ?? { label: country, cities: new Map<string, number>() };
      entry.cities.set(city, (entry.cities.get(city) ?? 0) + 1);
      counts.set(id, entry);
    }
    if (rows.length < pageSize) break;
  }
  const data: TailorDestination[] = [...counts.entries()]
    .map(([id, entry]) => ({
      id,
      label: entry.label,
      cities: [...entry.cities.entries()]
        .filter(([, n]) => n >= TAILOR_MIN_CITY_PLACES)
        .sort((a, b) => b[1] - a[1])
        .map(([label, places]) => ({ label, places, maxDays: tailorCityMaxDays(places) })),
    }))
    .filter((d) => d.cities.length > 0)
    .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
  destinationsCache = { at: Date.now(), data };
  return data;
}

// ─────────────────────────────────────────────────────────────── create

export type CreateTailorInput = {
  locale: TailorLocale;
  fullName: string;
  phoneWa: string;
  email: string;
  countryId: string;
  segments: TailorSegment[];
  startDate: string | null;
  answers: TailorAnswers;
};

function pickOne<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const v = str(value, 40) as T;
  return allowed.includes(v) ? v : fallback;
}

function pickMany(value: unknown, allowed: readonly string[], max = 12): string[] {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map((x) => str(x, 40)).filter((x) => allowed.includes(x)))].slice(0, max);
}

export function parseTailorAnswers(raw: unknown): TailorAnswers {
  const a = asRecord(raw);
  const count = Math.trunc(Number(a.travelersCount) || 1);
  return {
    travelers: pickOne(a.travelers, ['solo', 'couple', 'family', 'friends'] as const, 'couple'),
    travelersCount: Math.min(20, Math.max(1, count)),
    pace: pickOne(a.pace, ['calm', 'balanced', 'active'] as const, 'balanced'),
    dayStart: pickOne(a.dayStart, ['early', 'mid', 'late'] as const, 'mid'),
    interests: pickMany(a.interests, TAILOR_INTERESTS),
    food: pickMany(a.food, TAILOR_FOOD),
    lodging: pickOne(a.lodging, ['boutique', 'luxury', 'comfort'] as const, 'luxury'),
    budget: pickOne(a.budget, ['comfort', 'premium', 'unlimited'] as const, 'premium'),
    dream: str(a.dream, 400),
    notes: str(a.notes, 600),
    season: str(a.season, 20) || undefined,
  };
}

async function countRecent(column: 'phone_wa' | 'ip_hash', value: string, sinceIso: string): Promise<number> {
  const { count, error } = await admin()
    .from(TAILOR_TABLE)
    .select('id', { count: 'exact', head: true })
    .eq(column, value)
    .gte('created_at', sinceIso);
  if (error) throw error;
  return count ?? 0;
}

async function countSince(sinceIso: string): Promise<number> {
  const { count, error } = await admin()
    .from(TAILOR_TABLE)
    .select('id', { count: 'exact', head: true })
    .gte('created_at', sinceIso);
  if (error) throw error;
  return count ?? 0;
}

export function tailorPlanUrl(token: string, origin?: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || origin || '').replace(/\/$/, '');
  return `${base}/tailor-now/${token}`;
}

export async function createTailorPlan(
  input: CreateTailorInput,
  meta: { ipHash: string | null; origin: string },
): Promise<{ token: string }> {
  if (!(await isTailorEnabled())) throw new TailorError('unavailable', 503);
  const destinations = await getTailorDestinations();
  const dest = destinations.find((d) => d.id === input.countryId) ??
    destinations.find((d) => d.id === canonicalTripCountryId(input.countryId));
  if (!dest) throw new TailorError('unknown_destination');

  const seen = new Set<string>();
  const segments: TailorSegment[] = [];
  for (const seg of input.segments.slice(0, TAILOR_MAX_CITIES)) {
    const city = dest.cities.find((c) => c.label === str(seg.city, 120));
    const days = Math.trunc(Number(seg.days) || 0);
    if (!city || days < 1 || seen.has(city.label)) continue;
    seen.add(city.label);
    segments.push({ city: city.label, days: Math.min(days, city.maxDays) });
  }
  const daysTotal = tailorDaysTotal(segments);
  if (!segments.length) throw new TailorError('no_cities');
  if (daysTotal < TAILOR_MIN_DAYS) throw new TailorError('too_few_days');
  if (daysTotal > TAILOR_MAX_DAYS) throw new TailorError('too_many_days');

  const phone = canonicalizePhoneWa(input.phoneWa) || input.phoneWa;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const dailyLimit = Math.max(1, Number(process.env.TAILOR_NOW_DAILY_LIMIT) || 200);
  const [byPhone, byIp, total] = await Promise.all([
    countRecent('phone_wa', phone, since),
    meta.ipHash ? countRecent('ip_hash', meta.ipHash, since) : Promise.resolve(0),
    countSince(since),
  ]);
  if (byPhone >= 3 || byIp >= 5) throw new TailorError('rate_limited', 429);
  if (total >= dailyLimit) throw new TailorError('busy', 503);

  const token = randomBytes(18).toString('base64url');
  const rate = tailorRatePerDay();
  const totalPrice = tailorTotalPrice(daysTotal);
  const db = admin();

  const { data: plan, error } = await db
    .from(TAILOR_TABLE)
    .insert({
      access_token: token,
      locale: input.locale,
      full_name: input.fullName,
      phone_wa: phone,
      email: input.email || null,
      country_id: dest.id,
      country_label: dest.label,
      segments,
      start_date: input.startDate,
      answers: input.answers,
      days_total: daysTotal,
      price_per_day: rate,
      total_price: totalPrice,
      currency: TAILOR_CURRENCY,
      status: 'preview',
      ip_hash: meta.ipHash,
      ai_model: tailorModel(),
    })
    .select('id')
    .single();
  if (error || !plan) throw error ?? new Error('insert_failed');

  // Mirror into the CRM pipeline so it shows in the radar like any other request. Never blocks.
  try {
    const route = segments.map((s) => `${s.city} (${s.days})`).join(' ← ');
    const a = input.answers;
    const { data: lead } = await db
      .from('leads')
      .insert({
        full_name: input.fullName,
        phone_wa: phone,
        email: input.email || null,
        destinations: [dest.label],
        travel_date: input.startDate,
        travel_days: String(daysTotal),
        travelers_count: String(a.travelersCount),
        budget: a.budget,
        interests: a.interests,
        travel_style: 'Private',
        daily_pace: a.pace,
        day_start_time: a.dayStart,
        food_preferences: a.food,
        accommodation_type: [a.lodging],
        final_thoughts: `فصّل الآن — ${daysTotal} أيام: ${route} · المبلغ ${totalPrice} ريال · الخطة: ${tailorPlanUrl(token, meta.origin)}${a.dream ? ` · الحلم: ${a.dream}` : ''}${a.notes ? ` · ملاحظات: ${a.notes}` : ''}`,
        form_type: 'tailor_now',
        lead_source: 'website',
        status: 'radar_pending',
      } as never)
      .select('id')
      .single();
    if (lead?.id) await db.from(TAILOR_TABLE).update({ lead_id: lead.id }).eq('id', plan.id);
  } catch (leadErr) {
    console.warn('[tailor-now] lead mirror skipped:', leadErr);
  }

  return { token };
}

// ─────────────────────────────────────────────────────────────── read

export async function loadTailorPlanByToken(token: string): Promise<TailorPlanRow | null> {
  const t = str(token, 64);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(t)) return null;
  const { data, error } = await admin().from(TAILOR_TABLE).select('*').eq('access_token', t).maybeSingle();
  if (error) throw error;
  return (data as TailorPlanRow | null) ?? null;
}

export function planSegments(row: TailorPlanRow): TailorSegment[] {
  const list = Array.isArray(row.segments) ? row.segments : [];
  return list
    .map((s) => ({ city: str(asRecord(s).city, 120), days: Math.trunc(Number(asRecord(s).days) || 0) }))
    .filter((s) => s.city && s.days > 0);
}

export function planDays(row: TailorPlanRow): TailorDay[] {
  const list = Array.isArray(row.days) ? (row.days as TailorDay[]) : [];
  return list.filter((d) => d && Number(d.dayNumber) > 0).sort((a, b) => a.dayNumber - b.dayNumber);
}

export function isPlanUnlocked(row: TailorPlanRow): boolean {
  return row.status === 'paid' || row.status === 'ready' || (row.status === 'failed' && Boolean(row.paid_at));
}

function entitledDayNumbers(row: TailorPlanRow): number[] {
  const total = Math.max(1, Math.trunc(row.days_total));
  return isPlanUnlocked(row) ? Array.from({ length: total }, (_, i) => i + 1) : [1];
}

/** Same rule as the expert itinerary: after the last day (end of day) the plan closes. */
export function isTailorTripFinished(row: Pick<TailorPlanRow, 'start_date' | 'days_total'>, now: Date = new Date()): boolean {
  return isTripFinished(tailorTripEndDate(row.start_date, row.days_total), now);
}

export function toPublicPlan(row: TailorPlanRow): PublicTailorPlan {
  const unlocked = isPlanUnlocked(row);
  const finished = isTailorTripFinished(row);
  const allDays = planDays(row);
  // A finished trip never sends its days to the browser.
  const days = finished ? [] : unlocked ? allDays : allDays.filter((d) => d.dayNumber === 1);
  const have = new Set(allDays.map((d) => d.dayNumber));
  const segments = planSegments(row);
  return {
    token: row.access_token,
    locale: isTailorLocale(row.locale) ? row.locale : 'ar',
    firstName: str(row.full_name, 80).split(/\s+/)[0] ?? '',
    countryId: row.country_id,
    countryLabel: row.country_label ?? row.country_id,
    segments,
    startDate: row.start_date,
    daysTotal: row.days_total,
    pricePerDay: Number(row.price_per_day),
    totalPrice: Number(row.total_price),
    currency: row.currency || TAILOR_CURRENCY,
    status: (row.status as TailorPlanStatus) || 'preview',
    unlocked,
    days,
    slots: tailorDaySlots(segments),
    pendingDays: finished ? [] : entitledDayNumbers(row).filter((n) => !have.has(n)),
    receiptSubmitted: Boolean(row.receipt_url),
    lastError: row.last_error ? 'generation_failed' : null,
    finished,
  };
}

// ─────────────────────────────────────────────────────────────── generation

/**
 * Wanderloom neighbourhood day — the rhythm the owner set for «فصّل الآن»:
 * breakfast (halal or a standout bakery) → walk the same tourist quarter → specialty coffee in a nearby
 * quarter with a short stroll → the highlight or a signature experience → lunch → an evening district
 * to wander → dinner. The highlight may take two stops when an experience pairs with a place
 * (hanbok rental → the palace).
 */
const BEATS = [
  { ar: 'الإفطار', en: 'Breakfast', cat: ['r', 'c'] },
  { ar: 'جولة الحي', en: 'Neighbourhood walk', cat: ['s', 'o'] },
  { ar: 'القهوة المختصة', en: 'Specialty coffee', cat: ['c'] },
  { ar: 'المعلم والتجربة', en: 'Highlight & experience', cat: ['l', 'd', 'f'] },
  { ar: 'الغداء', en: 'Lunch', cat: ['r'] },
  { ar: 'المنطقة الليلية', en: 'Evening district', cat: ['s', 'o', 'l'] },
  { ar: 'العشاء', en: 'Dinner', cat: ['r'] },
] as const;

/** Index (0-based) of the first evening beat — the move into it may be a short ride. */
const EVENING_BEAT_INDEX = 5;
const MAX_STOPS = BEATS.length + 1;

const SYSTEM_PROMPT = `You are the planning engine behind «فصّل الآن» (Tailor Now) by Wanderloom, a Saudi bespoke-travel house whose motto is «واندرلوم: تفصيل لا تنظيم».
You build ONE day of a private, day-by-day travel plan for Gulf travelers who will follow it on their own.

The Wanderloom way: every day has a THEME = one neighbourhood and its immediate neighbours (e.g. in Seoul: Ikseon-dong with Insadong one day, Gangnam another, Namsan with Myeongdong another). The traveler walks, not zig-zags across the city. You are given today's neighbourhood and a list of places with their distance from its centre and their coordinates — build the day there.

Every day follows this rhythm, in this order:
1. الإفطار (Breakfast) — a halal-friendly breakfast spot or a standout bakery, inside today's neighbourhood.
2. جولة الحي (Neighbourhood walk) — stroll the tourist streets of the SAME neighbourhood (alleys, hanok lanes, boutiques, a signature street).
3. القهوة المختصة (Specialty coffee) — a highly rated specialty café in the same or an adjacent quarter, with a short stroll around it.
4. المعلم والتجربة (Highlight & experience) — the day's main landmark or a signature experience, close by.
5. الغداء (Lunch) — a highly rated restaurant near the highlight.
6. المنطقة الليلية (Evening district) — wander the part of TODAY'S theme that comes alive after dark (lit hanok lanes, a night market, a riverside walk). Stay in today's neighbourhood; never end the day in a quarter that belongs to another day.
7. العشاء (Dinner) — a highly rated dinner inside or right next to the evening district.

Rules:
- Output ONLY valid JSON (no markdown, no commentary) in the shape requested.
- Pick each stop from the provided "Places" list whenever one fits the beat, and copy its id EXACTLY into "place_id". Never invent an id. If nothing fits, set "place_id" to "" and describe a concrete activity in today's neighbourhood (e.g. a walk along a named street) in the title.
- Distance is everything: each stop must be walkable (or a very short ride) from the previous one. Use the km distances and coordinates given. Never jump to the other side of the city and back. Order the stops so the route flows in one direction.
- Quality: for breakfast, coffee, lunch and dinner prefer the highest rated places in the list.
- Time of day: morning beats only at places that suit the morning (bakeries, breakfast cafés, quiet lanes, palaces and museums that are open in the day). Evening beats only at places that come alive at night. Never send travelers to a night market or bar district in the morning, nor to a park, palace or market that closes before evening for the evening beats.
- Paired experiences stay together: when an experience only makes sense with a place, schedule both back to back as two stops that both use beat 4, close to each other. Hanbok rental ALWAYS goes with entering a palace (Gyeongbokgung, Changdeokgung, Deoksugung or Changgyeonggung — entry is free for visitors wearing hanbok): pick a rental shop near that palace, then the palace visit itself, with photos inside. Never schedule hanbok without the palace.
- Every stop needs a real, mappable spot: use a "place_id" from the list whenever possible; when you set it to "", you MUST give "place_name" — the exact real name of the street, lane or venue in English as it appears on Google Maps (e.g. "Insadong-gil", "Ikseon-dong Hanok Street"). Never leave a stop without a place to open on the map.
- Give wandering its time: neighbourhood walks and heritage areas need 60–120 minutes to stroll, look and photograph — schedule the next stop accordingly, never a rushed hop. In heritage villages the visit is about walking the lanes slowly, not shopping. Bukchon Hanok Village is a lived-in residential area: visit only between 10:00 and 17:00, quietly.
- Never use the same place twice in a day. Never use a place from the "Already used" list.
- Times are HH:MM (24h), realistic, spaced for the traveler's pace and preferred start time.
- "title": short and evocative (max ~8 words). "notes": 1–2 sentences: why it suits this traveler + one practical tip (best time, what to order, booking ahead). No prices, no opening-hour promises.
- Respect food needs. If the traveler eats halal, choose halal or halal-friendly places (seafood / vegetarian-friendly) for meals and add a short "confirm halal" tip on meat-based restaurants that are not certified.
- Families: keep it child-friendly. Calm pace: fewer transitions, longer moments.
- Travel day between cities: start with the journey (keep morning beats light and near the station/arrival area).
- Last day of the trip: keep the evening light.
- Voice: warm, refined, specific. Do not mention artificial intelligence, models, algorithms, or that a person/expert wrote the plan. Do not use the words «باقة», «عرض», «خصم», «تنظيم رحلات».`;

type Candidate = GeoCandidate & {
  distanceKm?: number | null;
  bookingType?: 'tickets' | 'table';
  bookingUrl?: string;
};

function bookingTypeOf(raw: unknown): 'tickets' | 'table' | undefined {
  const v = String(raw ?? '').trim().toLowerCase();
  return v === 'tickets' || v === 'table' ? v : undefined;
}

function safeBookingUrl(raw: unknown): string | undefined {
  const u = str(raw, 600);
  return /^https?:\/\//i.test(u) ? u : undefined;
}

const INTEREST_HINTS: Record<string, string[]> = {
  culture: ['museum', 'temple', 'palace', 'history', 'متحف', 'معبد', 'قصر', 'تاريخ', 'heritage'],
  nature: ['park', 'garden', 'beach', 'mountain', 'lake', 'حديقة', 'شاطئ', 'جبل', 'بحيرة', 'nature'],
  food: ['market', 'food', 'سوق', 'restaurant'],
  coffee: ['coffee', 'cafe', 'roaster', 'قهوة'],
  shopping: ['mall', 'shop', 'boutique', 'store', 'تسوق', 'outlet'],
  art: ['gallery', 'art', 'design', 'فن', 'معرض'],
  photo: ['view', 'tower', 'observatory', 'إطلالة', 'برج'],
  adventure: ['tour', 'cruise', 'ski', 'experience', 'مغامرة'],
  wellness: ['spa', 'onsen', 'hammam', 'wellness', 'سبا'],
  family: ['zoo', 'aquarium', 'theme', 'kids', 'disney', 'عائلي'],
  nightlife: ['night', 'rooftop', 'ليل'],
  pop: ['bts', 'kpop', 'anime', 'k-drama', 'ghibli', 'pokemon'],
};

function interestScorer(answers: TailorAnswers): (c: GeoCandidate) => number {
  const hints = answers.interests.flatMap((k) => INTEREST_HINTS[k] ?? []).map((h) => h.toLowerCase());
  return (c) => {
    const hay = `${c.label} ${c.tag} ${c.tip}`.toLowerCase();
    return hints.reduce((n, h) => (hay.includes(h) ? n + 2 : n), 0) + (c.tip ? 1 : 0);
  };
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const POOL_SELECT_BOOKING =
  'id, name, name_en, country, city, category, sub_tag, rating, tip_ar, map_url, is_active, branch_name, latitude, longitude, booking_type, booking_url';
const POOL_SELECT = 'id, name, name_en, country, city, category, sub_tag, rating, tip_ar, map_url, is_active, branch_name, latitude, longitude';
const POOL_SELECT_LEAN = 'id, name, name_en, country, city, category, sub_tag, rating, tip_ar, map_url, is_active';

async function fetchCityPool(row: TailorPlanRow, city: string): Promise<Candidate[]> {
  let full: { data: unknown[] | null; error: { message: string } | null } = await admin()
    .from('places')
    .select(POOL_SELECT_BOOKING)
    .eq('city', city)
    .limit(3000);
  if (full.error && /column|does not exist|schema cache/i.test(full.error.message ?? '')) {
    // Before places_booking.sql
    full = await admin().from('places').select(POOL_SELECT).eq('city', city).limit(3000);
  }
  let data: unknown[] | null = full.data;
  let error = full.error;
  if (error && /column|does not exist|schema cache/i.test(error.message ?? '')) {
    // Older schema without location columns: still works, just without neighbourhood days.
    const lean = await admin().from('places').select(POOL_SELECT_LEAN).eq('city', city).limit(3000);
    data = lean.data;
    error = lean.error;
  }
  if (error) throw error;
  const rows = ((data ?? []) as PlaceRow[]).filter(
    (p) =>
      p.is_active !== false &&
      str(p.name) &&
      (canonicalTripCountryId(p.country ?? '') ?? str(p.country)) === row.country_id,
  );
  return rows.map((p) => {
    const name = str(p.name, 160);
    const en = str(p.name_en, 160);
    const q = [name, p.city, p.country].filter(Boolean).join(' ');
    const rating = parseCoord(p.rating);
    return {
      id: p.id,
      name,
      label: en && en !== name ? `${name} / ${en}` : name,
      category: str(p.category, 4) || 'o',
      tag: str(p.sub_tag, 60),
      tip: str(p.tip_ar, 160),
      mapsUrl: str(p.map_url) || `https://www.google.com/maps/search/${encodeURIComponent(q)}`,
      rating: rating != null && rating > 0 && rating <= 5 ? rating : null,
      area: str(p.branch_name, 60),
      point: placePoint(p),
      ...(bookingTypeOf(p.booking_type)
        ? { bookingType: bookingTypeOf(p.booking_type), bookingUrl: safeBookingUrl(p.booking_url) }
        : {}),
    };
  });
}

/**
 * Fallback shortlist when a city has too few places with coordinates: balanced across categories,
 * ranked by interest fit (food by rating), disjoint between days.
 */
function pickCandidates(pool: Candidate[], answers: TailorAnswers, exclude: Set<string>): Candidate[] {
  const score = interestScorer(answers);
  const quotas: Record<string, number> = {
    r: 10, c: 7, s: 7, l: 8, d: 6, f: answers.travelers === 'family' ? 5 : 2, o: 6,
  };
  const picked: Candidate[] = [];
  const byCat = new Map<string, Candidate[]>();
  for (const c of shuffle(pool)) {
    if (exclude.has(c.id) || !passesQuality(c)) continue;
    const list = byCat.get(c.category) ?? [];
    list.push(c);
    byCat.set(c.category, list);
  }
  for (const [cat, quota] of Object.entries(quotas)) {
    const food = cat === 'r' || cat === 'c';
    const list = (byCat.get(cat) ?? []).sort((a, b) =>
      food ? (b.rating ?? 0) - (a.rating ?? 0) || score(b) - score(a) : score(b) - score(a),
    );
    picked.push(...list.slice(0, quota));
  }
  // top up from whatever is left if a category was thin
  if (picked.length < 36) {
    const have = new Set(picked.map((c) => c.id));
    const rest = shuffle(pool.filter((c) => !exclude.has(c.id) && !have.has(c.id) && passesQuality(c)));
    picked.push(...rest.slice(0, 36 - picked.length));
  }
  return picked;
}

const LABELS: Record<string, Record<string, string>> = {
  travelers: { solo: 'solo traveler', couple: 'couple', family: 'family with children', friends: 'group of friends' },
  pace: { calm: 'calm — fewer stops, long unhurried moments', balanced: 'balanced', active: 'active — happy to walk and see more' },
  dayStart: { early: 'early riser (~07:30)', mid: 'mid-morning start (~09:00)', late: 'late start (~10:30)' },
  lodging: { boutique: 'boutique hotel', luxury: '5-star luxury hotel', comfort: 'comfortable 4-star' },
  budget: { comfort: 'comfortable', premium: 'premium', unlimited: 'no real ceiling' },
};

function candidateLine(c: Candidate): string {
  const bits = [c.id, c.label, c.category];
  if (c.distanceKm != null) bits.push(`${formatKm(c.distanceKm)} from centre`);
  if (c.point) bits.push(`@${c.point.lat.toFixed(4)},${c.point.lng.toFixed(4)}`);
  if (c.rating != null) bits.push(`★${c.rating.toFixed(1)}`);
  if (c.area) bits.push(c.area);
  if (c.tag) bits.push(c.tag);
  if (c.tip) bits.push(c.tip);
  return `- ${bits.join(' | ')}`;
}

function buildDayPrompt(
  row: TailorPlanRow,
  slot: TailorDaySlot,
  candidates: Candidate[],
  used: string[],
  zone: DayZone | null,
  otherZones: string[],
): string {
  const a = parseTailorAnswers(row.answers);
  const locale = isTailorLocale(row.locale) ? row.locale : 'ar';
  const route = planSegments(row).map((s) => `${s.city} (${s.days} days)`).join(' → ');
  const date = row.start_date
    ? new Date(new Date(`${row.start_date}T00:00:00Z`).getTime() + (slot.dayNumber - 1) * 86_400_000)
        .toISOString()
        .slice(0, 10)
    : null;
  return [
    `Write the plan in ${locale === 'en' ? 'English' : 'Arabic (elegant Modern Standard Arabic that reads naturally to Saudis)'}.`,
    '',
    `Country: ${row.country_label ?? row.country_id}`,
    `Full route: ${route}`,
    `This is day ${slot.dayNumber} of ${row.days_total} — in ${slot.city}, day ${slot.dayInCity} of ${slot.cityDays} there.`,
    slot.isFirstDay ? 'Arrival day of the whole trip: ease in.' : '',
    slot.isTransfer ? 'Travel day: the traveler arrives in this city from the previous one this morning.' : '',
    slot.isLastDay ? 'Final day of the trip.' : '',
    date ? `Date: ${date}` : a.season ? `Season: ${a.season}` : '',
    '',
    `Traveler: ${LABELS.travelers[a.travelers]}, ${a.travelersCount} person(s)`,
    `Pace: ${LABELS.pace[a.pace]}`,
    `Day start: ${LABELS.dayStart[a.dayStart]}`,
    `Interests: ${a.interests.join(', ') || 'open to anything'}`,
    `Food: ${a.food.join(', ') || 'no restrictions'}`,
    `Hotel style: ${LABELS.lodging[a.lodging]} · Budget feel: ${LABELS.budget[a.budget]}`,
    a.dream ? `What they want to feel by the end of the trip: ${a.dream}` : '',
    a.notes ? `Notes from the traveler: ${a.notes}` : '',
    '',
    `Already used on other days (do not reuse): ${used.length ? used.join(', ') : 'none'}`,
    '',
    zone
      ? `Today's neighbourhood (the day's theme): ${zone.label} — built around ${zone.anchor.label}. Stay here and in the quarters right next to it.`
      : 'Choose one neighbourhood for today from the places below and keep the whole day inside it and its immediate neighbours.',
    otherZones.length ? `Other days of this stay cover: ${otherZones.join(' · ')} — do not drift into those.` : '',
    '',
    'Places (id | name | category | distance from today\'s centre | @lat,lng | ★rating | area | tag | note):',
    ...candidates.map(candidateLine),
    '',
    'Category codes: h hotel, r restaurant, c cafe, s shopping/street, l landmark, d experience, f family, o other.',
    `Food places listed are rated ★${MIN_FOOD_RATING} or higher, or not yet rated; prefer the higher ratings.`,
    'Return ONLY:',
    '{"title":"day title naming the neighbourhood (max ~6 words)","summary":"one sentence on the feel of the day","stops":[{"beat":1,"time":"HH:MM","title":"…","notes":"…","place_id":"exact id or empty","place_name":"real Google Maps name when place_id is empty"}]}',
    `with beats 1→${BEATS.length} in order: exactly ${BEATS.length} stops, or ${MAX_STOPS} when the highlight is a paired experience (two consecutive stops with beat 4).`,
  ]
    .filter((line) => line !== '')
    .join('\n');
}

type Usage = {
  [key: string]: unknown;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  cost_usd: number;
};

function addUsage(base: unknown, u: Anthropic.Usage | null | undefined): Usage {
  const b = asRecord(base);
  const inp = u?.input_tokens ?? 0;
  const out = u?.output_tokens ?? 0;
  const cr = u?.cache_read_input_tokens ?? 0;
  const cw = u?.cache_creation_input_tokens ?? 0;
  const cost = (inp * RATES.input + out * RATES.output + cr * RATES.cacheRead + cw * RATES.cacheWrite) / 1_000_000;
  return {
    ...b,
    calls: (Number(b.calls) || 0) + 1,
    input_tokens: (Number(b.input_tokens) || 0) + inp,
    output_tokens: (Number(b.output_tokens) || 0) + out,
    cache_read_input_tokens: (Number(b.cache_read_input_tokens) || 0) + cr,
    cache_creation_input_tokens: (Number(b.cache_creation_input_tokens) || 0) + cw,
    cost_usd: Math.round(((Number(b.cost_usd) || 0) + cost) * 10000) / 10000,
  };
}

function normTime(raw: unknown, fallback: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(str(raw, 8));
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : fallback;
}

const FALLBACK_TIMES = ['09:00', '10:15', '11:45', '13:00', '14:45', '18:30', '20:30'];

/** A stop without a bank place still opens on the map: Google search for the named street / venue. */
function fallbackSpot(name: string, city: string): { placeName: string; mapsUrl: string } | Record<string, never> {
  if (!name) return {};
  return { placeName: name, mapsUrl: `https://www.google.com/maps/search/${encodeURIComponent(`${name} ${city}`)}` };
}

export function parseDayResponse(
  text: string,
  slot: TailorDaySlot,
  candidates: Candidate[],
  locale: TailorLocale,
): TailorDay | null {
  const root = asRecord(extractJsonObject(text));
  const dayRoot = Array.isArray(root.days) ? asRecord(root.days[0]) : root;
  const stopsRaw = Array.isArray(dayRoot.stops) ? dayRoot.stops : [];
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const usedInDay = new Set<string>();
  const stops: TailorStop[] = [];
  stopsRaw.slice(0, MAX_STOPS).forEach((raw, i) => {
    const s = asRecord(raw);
    const title = str(s.title, 160);
    if (!title) return;
    const beatIndex = Math.min(BEATS.length - 1, Math.max(0, (Math.trunc(Number(s.beat)) || i + 1) - 1));
    const beat = BEATS[beatIndex]!;
    const id = str(s.place_id, 64);
    const place = id && !usedInDay.has(id) ? byId.get(id) : undefined;
    if (place) usedInDay.add(place.id);
    stops.push({
      beat: locale === 'en' ? beat.en : beat.ar,
      time: normTime(s.time, FALLBACK_TIMES[beatIndex]!),
      title,
      notes: str(s.notes, 600),
      category: place?.category ?? beat.cat[0],
      ...(place
        ? {
            placeId: place.id,
            placeName: place.name,
            mapsUrl: place.mapsUrl,
            ...(place.bookingType ? { bookingType: place.bookingType } : {}),
            ...(place.bookingType && place.bookingUrl ? { bookingUrl: place.bookingUrl } : {}),
          }
        : fallbackSpot(str(s.place_name, 120), slot.city)),
    });
  });
  if (stops.length < 5) return null;
  return {
    dayNumber: slot.dayNumber,
    city: slot.city,
    title: str(dayRoot.title, 120) || (locale === 'en' ? `Day ${slot.dayNumber}` : `اليوم ${slot.dayNumber}`),
    summary: str(dayRoot.summary, 300),
    stops,
  };
}

/** Legs of a generated day that are too long (the route jumps across the city). */
function farLegs(day: TailorDay, candidates: Candidate[]): string[] {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const points = day.stops.map((st) => (st.placeId ? byId.get(st.placeId)?.point ?? null : null));
  const eveningLabels = new Set<string>(BEATS.slice(EVENING_BEAT_INDEX).flatMap((b) => [b.ar, b.en]));
  const eveningFrom = day.stops.findIndex((st) => eveningLabels.has(st.beat));
  return routeLegs(points, eveningFrom < 0 ? day.stops.length : eveningFrom)
    .filter((l) => l.km > l.limit)
    .map((l) => `${day.stops[l.from]!.placeName ?? day.stops[l.from]!.title} → ${day.stops[l.to]!.placeName ?? day.stops[l.to]!.title} (${l.km.toFixed(1)} km)`);
}

async function generateOneDay(
  client: Anthropic,
  row: TailorPlanRow,
  slot: TailorDaySlot,
  candidates: Candidate[],
  used: string[],
  zone: DayZone | null,
  otherZones: string[],
  allowRetry: boolean,
): Promise<{ day: TailorDay | null; usage: Anthropic.Usage[]; error?: string }> {
  const locale = isTailorLocale(row.locale) ? row.locale : 'ar';
  const usage: Anthropic.Usage[] = [];
  const prompt = buildDayPrompt(row, slot, candidates, used, zone, otherZones);
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: prompt }];
  let best: { day: TailorDay; far: string[] } | null = null;
  try {
    for (let attempt = 0; attempt < (allowRetry ? 2 : 1); attempt += 1) {
      const message = await client.messages.create({
        model: row.ai_model || tailorModel(),
        max_tokens: 6000,
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        messages,
      });
      usage.push(message.usage);
      const text = message.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      const day = parseDayResponse(text, slot, candidates, locale);
      if (!day) continue;
      const far = farLegs(day, candidates);
      if (!best || far.length < best.far.length) best = { day, far };
      if (!far.length) break;
      // One correction round: name the jumps and ask for a tighter route.
      messages.push(
        { role: 'assistant', content: text },
        {
          role: 'user',
          content: `These moves are too far for one walkable day (limit ${MAX_LEG_KM} km between stops, ${MAX_EVENING_LEG_KM} km into the evening district): ${far.join('; ')}. Rebuild the whole day with closer places from the list, same JSON shape.`,
        },
      );
    }
    if (best?.far.length) console.warn('[tailor-now] day kept with long legs:', slot.dayNumber, best.far);
    return { day: best?.day ?? null, usage, error: best ? undefined : 'unparseable_day' };
  } catch (err) {
    console.error('[tailor-now] Claude day generation failed:', err);
    return {
      day: best?.day ?? null,
      usage,
      error: best ? undefined : err instanceof Error ? err.message.slice(0, 300) : 'claude_failed',
    };
  }
}

/** Most Claude calls one plan may use (retries included); staff re-tailoring adds a fresh allowance. */
function spendCeiling(row: TailorPlanRow): number {
  const extra = Number(asRecord(row.ai_usage).extra_allowance) || 0;
  return row.days_total * 2 + 4 + extra;
}

/**
 * Staff «إعادة التفصيل»: clears the generated days so they are tailored again with the current engine.
 * Usage history is kept; the plan gets one more full allowance so the ceiling doesn't block it.
 */
export async function resetTailorDays(planId: string): Promise<TailorPlanRow> {
  const db = admin();
  const { data: row, error } = await db.from(TAILOR_TABLE).select('*').eq('id', planId).maybeSingle();
  if (error) throw error;
  if (!row) throw new TailorError('not_found', 404);
  const plan = row as TailorPlanRow;
  if (isTailorTripFinished(plan)) throw new TailorError('trip_finished', 409);
  const usage = asRecord(plan.ai_usage);
  const { data: saved, error: saveErr } = await db
    .from(TAILOR_TABLE)
    .update({
      days: [],
      last_error: null,
      generation_started_at: null,
      ai_usage: { ...usage, extra_allowance: (Number(usage.extra_allowance) || 0) + plan.days_total * 2 + 2 },
      ...(plan.status === 'ready' ? { status: 'paid' } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', planId)
    .select('*')
    .single();
  if (saveErr) throw saveErr;
  return saved as TailorPlanRow;
}

/**
 * Generates up to DAYS_PER_REQUEST of the days this plan is entitled to (Day 1 before payment,
 * every day after). Safe to call repeatedly; a short lock prevents duplicate parallel work.
 */
export async function generateNextTailorDays(token: string): Promise<PublicTailorPlan> {
  const row = await loadTailorPlanByToken(token);
  if (!row) throw new TailorError('not_found', 404);

  if (isTailorTripFinished(row)) return toPublicPlan(row);

  const existing = planDays(row);
  const have = new Set(existing.map((d) => d.dayNumber));
  const todo = entitledDayNumbers(row).filter((n) => !have.has(n));
  if (!todo.length) return toPublicPlan(row);

  // Hard ceiling on spend per plan (retries included).
  const usage = asRecord(row.ai_usage);
  if ((Number(usage.calls) || 0) >= spendCeiling(row)) throw new TailorError('generation_limit', 429);

  const apiKey = (process.env.ANTHROPIC_API_KEY ?? '').trim();
  if (!apiKey) throw new TailorError('not_configured', 503);

  const db = admin();
  const now = new Date();
  const cutoff = new Date(now.getTime() - LOCK_TTL_MS).toISOString();
  const { data: locked, error: lockErr } = await db
    .from(TAILOR_TABLE)
    .update({ generation_started_at: now.toISOString() })
    .eq('id', row.id)
    .or(`generation_started_at.is.null,generation_started_at.lt.${cutoff}`)
    .select('id')
    .maybeSingle();
  if (lockErr) throw lockErr;
  if (!locked) throw new TailorError('in_progress', 409);

  try {
    const slots = tailorDaySlots(planSegments(row));
    const batch = todo.slice(0, DAYS_PER_REQUEST).map((n) => slots.find((s) => s.dayNumber === n)).filter(Boolean) as TailorDaySlot[];
    const a = parseTailorAnswers(row.answers);
    const used = new Set(existing.flatMap((d) => d.stops.map((s) => s.placeId).filter(Boolean) as string[]));
    const usedNames = existing.flatMap((d) => d.stops.map((s) => s.placeName).filter(Boolean) as string[]);

    const pools = new Map<string, Candidate[]>();
    const zonesByCity = new Map<string, DayZone[] | null>();
    const score = interestScorer(a);
    for (const slot of batch) {
      if (!pools.has(slot.city)) {
        const pool = await fetchCityPool(row, slot.city);
        pools.set(slot.city, pool);
        // Deterministic per city, so every request for this trip agrees on which day gets which quarter.
        zonesByCity.set(slot.city, planCityZones(pool, slot.cityDays, score));
      }
    }
    // Disjoint shortlists so parallel days in the same city never pick the same places.
    const reserved = new Set(used);
    const jobs = batch.map((slot) => {
      const pool = pools.get(slot.city) ?? [];
      const zones = zonesByCity.get(slot.city) ?? null;
      const zone = zones ? zones[(slot.dayInCity - 1) % zones.length] ?? null : null;
      const candidates: Candidate[] = zone
        ? zoneShortlist(pool, zone, reserved, score, zones ?? [])
        : pickCandidates(pool, a, reserved);
      for (const c of candidates) reserved.add(c.id);
      const otherZones = zones
        ? [...new Set(zones.filter((z) => z !== zone && z.label !== zone?.label).map((z) => z.label))].slice(0, 8)
        : [];
      return { slot, candidates, zone, otherZones };
    });

    // A correction round costs one more call: only when the plan is well inside its spend ceiling.
    const callsSoFar = Number(asRecord(row.ai_usage).calls) || 0;
    const allowRetry = callsSoFar + batch.length * 2 <= spendCeiling(row);
    const client = new Anthropic({ apiKey });
    const results = await Promise.all(
      jobs.map((j) => generateOneDay(client, row, j.slot, j.candidates, usedNames.slice(-80), j.zone, j.otherZones, allowRetry)),
    );

    let nextUsage: unknown = row.ai_usage;
    for (const r of results) {
      // A call that failed before Claude answered still counts toward the plan's ceiling (as before).
      if (!r.usage.length) nextUsage = addUsage(nextUsage, null);
      for (const u of r.usage) nextUsage = addUsage(nextUsage, u);
    }
    const newDays = results.map((r) => r.day).filter(Boolean) as TailorDay[];
    // Re-read the days just before saving: a staff member may have edited a day by hand meanwhile.
    const { data: fresh } = await db.from(TAILOR_TABLE).select('days').eq('id', row.id).maybeSingle();
    const current = fresh ? planDays({ ...row, days: (fresh as { days: unknown }).days } as TailorPlanRow) : existing;
    const haveNow = new Set(current.map((d) => d.dayNumber));
    const merged = [...current, ...newDays.filter((d) => !haveNow.has(d.dayNumber))].sort((x, y) => x.dayNumber - y.dayNumber);
    const failed = results.find((r) => !r.day);
    const entitled = entitledDayNumbers(row);
    const complete = entitled.every((n) => merged.some((d) => d.dayNumber === n));

    let status: string = row.status;
    if (isPlanUnlocked(row)) status = complete ? 'ready' : 'paid';

    const { data: saved, error: saveErr } = await db
      .from(TAILOR_TABLE)
      .update({
        days: merged,
        ai_usage: nextUsage,
        status,
        last_error: failed && !newDays.length ? failed.error ?? 'generation_failed' : null,
        generation_started_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .select('*')
      .single();
    if (saveErr) throw saveErr;

    if (status === 'ready' && row.status !== 'ready' && row.lead_id) {
      await db.from('leads').update({ status: 'delivered' } as never).eq('id', row.lead_id);
    }
    if (failed && !newDays.length) throw new TailorError('generation_failed', 502);
    return toPublicPlan(saved as TailorPlanRow);
  } catch (err) {
    await db.from(TAILOR_TABLE).update({ generation_started_at: null }).eq('id', row.id);
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────── payment

export async function submitTailorReceipt(token: string, receiptUrl: string): Promise<PublicTailorPlan> {
  const row = await loadTailorPlanByToken(token);
  if (!row) throw new TailorError('not_found', 404);
  const url = str(receiptUrl, 1000);
  const prefix = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/payment_receipts/tailor-now/`;
  if (!url.startsWith(prefix)) {
    throw new TailorError('invalid_receipt');
  }
  const db = admin();
  const next = row.status === 'preview' ? 'receipt_submitted' : row.status;
  const { data, error } = await db
    .from(TAILOR_TABLE)
    .update({ receipt_url: url, receipt_submitted_at: new Date().toISOString(), status: next, updated_at: new Date().toISOString() })
    .eq('id', row.id)
    .select('*')
    .single();
  if (error) throw error;
  if (row.lead_id && !isPlanUnlocked(row)) {
    await db.from('leads').update({ status: 'awaiting_payment' } as never).eq('id', row.lead_id);
  }
  return toPublicPlan(data as TailorPlanRow);
}

/** CRM: confirm the bank transfer → the remaining days become generatable. */
export async function confirmTailorPayment(planId: string, staffUserId: string | null): Promise<TailorPlanRow> {
  const db = admin();
  const { data: row, error } = await db.from(TAILOR_TABLE).select('*').eq('id', planId).maybeSingle();
  if (error) throw error;
  if (!row) throw new TailorError('not_found', 404);
  const plan = row as TailorPlanRow;
  if (isPlanUnlocked(plan)) return plan;
  const { data, error: upErr } = await db
    .from(TAILOR_TABLE)
    .update({ status: 'paid', paid_at: new Date().toISOString(), paid_by: staffUserId, last_error: null, updated_at: new Date().toISOString() })
    .eq('id', planId)
    .select('*')
    .single();
  if (upErr) throw upErr;
  if (plan.lead_id) await db.from('leads').update({ status: 'payment_confirmed' } as never).eq('id', plan.lead_id);
  return data as TailorPlanRow;
}

export async function listTailorPlansForCrm(limit = 200): Promise<TailorPlanRow[]> {
  const { data, error } = await admin()
    .from(TAILOR_TABLE)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as TailorPlanRow[];
}


/* ─────────────────────────── Staff manual editing ─────────────────────────── */

const STAFF_MAX_STOPS = 14;

function safeMapsUrl(raw: unknown, name: string, city: string): string | undefined {
  const u = str(raw, 600);
  if (/^https?:\/\//i.test(u)) return u;
  if (name) return `https://www.google.com/maps/search/${encodeURIComponent(`${name} ${city}`.trim())}`;
  return undefined;
}

/** Cleans one staff-edited day. Day number and city always come from the plan, never the browser. */
function sanitizeStaffDay(raw: unknown, slot: TailorDaySlot): TailorDay | null {
  const d = asRecord(raw);
  const stops: TailorStop[] = [];
  for (const item of Array.isArray(d.stops) ? d.stops.slice(0, STAFF_MAX_STOPS) : []) {
    const st = asRecord(item);
    const title = str(st.title, 160);
    if (!title) continue;
    const time = str(st.time, 5);
    const placeName = str(st.placeName, 160);
    const placeId = str(st.placeId, 64);
    const mapsUrl = placeName ? safeMapsUrl(st.mapsUrl, placeName, slot.city) : undefined;
    stops.push({
      beat: str(st.beat, 40),
      time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '',
      title,
      notes: str(st.notes, 700),
      category: str(st.category, 4) || 'o',
      ...(placeName ? { placeName, ...(mapsUrl ? { mapsUrl } : {}) } : {}),
      ...(placeName && placeId ? { placeId } : {}),
      ...(bookingTypeOf(st.bookingType) ? { bookingType: bookingTypeOf(st.bookingType) } : {}),
      ...(bookingTypeOf(st.bookingType) && safeBookingUrl(st.bookingUrl)
        ? { bookingUrl: safeBookingUrl(st.bookingUrl) }
        : {}),
    });
  }
  if (!stops.length) return null;
  return {
    dayNumber: slot.dayNumber,
    city: slot.city,
    title: str(d.title, 160) || slot.city,
    summary: str(d.summary, 500),
    stops,
  };
}

export async function loadTailorPlanForStaff(planId: string): Promise<TailorPlanRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(planId)) return null;
  const { data, error } = await admin().from(TAILOR_TABLE).select('*').eq('id', planId).maybeSingle();
  if (error) throw error;
  return (data as TailorPlanRow | null) ?? null;
}

/** Everything the staff editor needs (all days, regardless of payment). */
export function toStaffPlan(row: TailorPlanRow) {
  return {
    id: row.id,
    token: row.access_token,
    fullName: row.full_name,
    country: row.country_label ?? row.country_id,
    locale: row.locale,
    status: row.status,
    daysTotal: row.days_total,
    slots: tailorDaySlots(planSegments(row)),
    days: planDays(row),
    updatedAt: row.updated_at ?? null,
    generating: Boolean(row.generation_started_at && Date.now() - new Date(row.generation_started_at).getTime() < LOCK_TTL_MS),
  };
}

/**
 * Saves staff-edited days (only the day numbers sent; other days stay as they are). Refuses while a
 * generation is running, and when the plan changed since the editor loaded it (baseUpdatedAt).
 */
export async function saveTailorDaysByStaff(planId: string, daysInput: unknown, baseUpdatedAt: unknown): Promise<TailorPlanRow> {
  const row = await loadTailorPlanForStaff(planId);
  if (!row) throw new TailorError('not_found', 404);
  if (row.generation_started_at && Date.now() - new Date(row.generation_started_at).getTime() < LOCK_TTL_MS) {
    throw new TailorError('in_progress', 409);
  }
  if (str(baseUpdatedAt, 64) && str(baseUpdatedAt, 64) !== str(row.updated_at, 64)) {
    throw new TailorError('stale', 409);
  }
  const slots = tailorDaySlots(planSegments(row));
  const edits = new Map<number, TailorDay>();
  for (const raw of Array.isArray(daysInput) ? daysInput : []) {
    const n = Math.trunc(Number(asRecord(raw).dayNumber));
    const slot = slots.find((x) => x.dayNumber === n);
    if (!slot) continue;
    const day = sanitizeStaffDay(raw, slot);
    if (!day) throw new TailorError('empty_day', 400);
    edits.set(n, day);
  }
  if (!edits.size) throw new TailorError('nothing_to_save', 400);
  const merged = planDays(row).map((d) => edits.get(d.dayNumber) ?? d);
  for (const [n, d] of edits) if (!merged.some((x) => x.dayNumber === n)) merged.push(d);
  merged.sort((x, y) => x.dayNumber - y.dayNumber);

  const base = admin()
    .from(TAILOR_TABLE)
    .update({ days: merged, updated_at: new Date().toISOString() })
    .eq('id', planId);
  // Only if nothing changed the plan since we read it (generation, receipt, another editor).
  const guarded = row.updated_at ? base.eq('updated_at', row.updated_at) : base.is('updated_at', null);
  const { data: saved, error } = await guarded.select('*').maybeSingle();
  if (error) throw error;
  if (!saved) throw new TailorError('stale', 409);
  return saved as TailorPlanRow;
}

/** Places-bank search for the editor, limited to the plan's country and (optionally) one city. */
export async function searchPlacesForStaff(row: TailorPlanRow, city: string, q: string) {
  const term = str(q, 80).replace(/[%,()]/g, ' ').trim();
  const run = (columns: string) => {
    let query = admin().from('places').select(columns).limit(40);
    if (city) query = query.eq('city', city);
    if (term) query = query.or(`name.ilike.%${term}%,name_en.ilike.%${term}%,sub_tag.ilike.%${term}%`);
    return query;
  };
  const base = 'id, name, name_en, country, city, category, sub_tag, rating, map_url, is_active';
  let { data, error } = await run(`${base}, booking_type, booking_url`);
  if (error && /column|does not exist|schema cache/i.test(error.message ?? '')) {
    ({ data, error } = await run(base)); // before places_booking.sql
  }
  if (error) throw error;
  return ((data ?? []) as unknown as PlaceRow[])
    .filter(
      (p) =>
        p.is_active !== false &&
        str(p.name) &&
        (canonicalTripCountryId(p.country ?? '') ?? str(p.country)) === row.country_id,
    )
    .map((p) => {
      const name = str(p.name, 160);
      const en = str(p.name_en, 160);
      const rating = parseCoord(p.rating);
      return {
        id: p.id,
        name: en && en !== name ? `${name} / ${en}` : name,
        placeName: name,
        category: str(p.category, 4) || 'o',
        tag: str(p.sub_tag, 60),
        rating: rating != null && rating > 0 && rating <= 5 ? rating : null,
        mapsUrl: str(p.map_url) || `https://www.google.com/maps/search/${encodeURIComponent(`${name} ${p.city ?? ''}`)}`,
        ...(bookingTypeOf(p.booking_type)
          ? { bookingType: bookingTypeOf(p.booking_type), bookingUrl: safeBookingUrl(p.booking_url) }
          : {}),
      };
    });
}

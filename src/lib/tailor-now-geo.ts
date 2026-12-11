/**
 * «فصّل الآن» — neighbourhood days.
 *
 * Wanderloom builds each day around ONE neighbourhood (Ikseon-dong + Insadong one day, Gangnam another,
 * Namsan + Myeongdong another…). This module turns the places bank (with coordinates) into one zone per
 * day and a distance-aware shortlist for that zone, so the model picks from places that are really
 * close to each other instead of a random sample of the whole city.
 *
 * Pure functions only (no DB, no network) so they can be reasoned about and tested in isolation.
 */

export type GeoPoint = { lat: number; lng: number };

/** A place from the bank, as the generator sees it. */
export type GeoCandidate = {
  id: string;
  name: string;
  label: string;
  category: string;
  tag: string;
  tip: string;
  mapsUrl: string;
  /** Google rating when known (0–5). */
  rating: number | null;
  /** Branch / area name from the bank, when filled. */
  area: string;
  point: GeoPoint | null;
};

export type DayZone = {
  /** The landmark / street the day is built around. */
  anchor: GeoCandidate;
  centre: GeoPoint;
  /** Human label for the neighbourhood (bank area name or the anchor's name). */
  label: string;
};

export type ZoneShortlistItem = GeoCandidate & { distanceKm: number | null };

const EARTH_RADIUS_KM = 6371;

/** Places within this radius of the anchor form the day's home neighbourhood. */
export const ZONE_CORE_KM = 1.6;
/** Coffee may sit in a nearby quarter («قهوة في منطقة قريبة»). */
export const ZONE_NEAR_KM = 3.2;
/** The evening district + dinner may be a short ride away. */
export const ZONE_EVENING_KM = 3.5;
/** Two days never share a neighbourhood: their anchors are at least this far apart. */
export const ZONE_MIN_SEPARATION_KM = 2.4;

/** A day leg longer than this (between consecutive stops) means the route jumps around. */
export const MAX_LEG_KM = 3.5;
/** The move into the evening district may be longer. */
export const MAX_EVENING_LEG_KM = 6.5;

/** Below this many places with coordinates in a city we fall back to the non-geographic shortlist. */
export const MIN_GEO_PLACES = 25;

/** Restaurants and cafés need at least this rating when the bank has one. */
export const MIN_FOOD_RATING = 4.2;

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function validPoint(lat: number, lng: number): GeoPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

export function parseCoord(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Coordinates from a Google / Naver maps link when the row has no lat/lng columns filled. */
export function coordsFromMapUrl(url: string | null | undefined): GeoPoint | null {
  const u = (url ?? '').trim();
  if (!u) return null;
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, // place data blob (most precise)
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/, // viewport centre
    /[?&](?:q|query|ll|center|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i,
  ];
  for (const re of patterns) {
    const m = re.exec(u);
    if (m) {
      const p = validPoint(Number(m[1]), Number(m[2]));
      if (p) return p;
    }
  }
  return null;
}

export function placePoint(row: { latitude?: unknown; longitude?: unknown; map_url?: string | null }): GeoPoint | null {
  const lat = parseCoord(row.latitude);
  const lng = parseCoord(row.longitude);
  if (lat != null && lng != null) {
    const p = validPoint(lat, lng);
    if (p) return p;
  }
  return coordsFromMapUrl(row.map_url);
}

const isFood = (c: GeoCandidate) => c.category === 'r' || c.category === 'c';

/** Restaurants / cafés below the bar are dropped; everything else (and unrated food) stays. */
export function passesQuality(c: GeoCandidate): boolean {
  if (!isFood(c)) return true;
  return c.rating == null || c.rating >= MIN_FOOD_RATING;
}

const ANCHOR_CATS = new Set(['l', 's', 'd', 'o']);
const NEIGHBOURHOOD_WEIGHT: Record<string, number> = { l: 2, s: 1.5, d: 1, o: 0.6, r: 1, c: 1, f: 0.5, h: 0 };

/**
 * One zone per day in a city, deterministic for the same bank (so separate generation requests for
 * the same trip agree on which day gets which neighbourhood). Returns null when the city has too few
 * places with coordinates — callers then use the non-geographic shortlist.
 */
export function planCityZones(
  pool: GeoCandidate[],
  dayCount: number,
  interestScore: (c: GeoCandidate) => number,
): DayZone[] | null {
  const geo = pool.filter((c) => c.point && passesQuality(c));
  if (geo.length < MIN_GEO_PLACES || dayCount < 1) return null;

  // How lively is the neighbourhood around each possible anchor?
  const seeds = geo.filter((c) => ANCHOR_CATS.has(c.category));
  if (!seeds.length) return null;
  const scored = seeds.map((s) => {
    let n = 0;
    for (const p of geo) {
      if (p.id === s.id) continue;
      if (haversineKm(s.point!, p.point!) <= ZONE_CORE_KM * 0.8) n += NEIGHBOURHOOD_WEIGHT[p.category] ?? 0.5;
    }
    const own = s.category === 'l' ? 3 : s.category === 's' ? 2 : 1;
    return { s, score: n + own + interestScore(s) * 2 + (s.rating ?? 0) * 0.2 };
  });
  scored.sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id));

  const chosen: GeoCandidate[] = [];
  for (const minSep of [ZONE_MIN_SEPARATION_KM, ZONE_MIN_SEPARATION_KM * 0.6]) {
    for (const { s } of scored) {
      if (chosen.length >= dayCount) break;
      if (chosen.some((c) => c.id === s.id)) continue;
      if (chosen.every((c) => haversineKm(c.point!, s.point!) >= minSep)) chosen.push(s);
    }
    if (chosen.length >= dayCount) break;
  }
  // A long stay in a small city: reuse the liveliest neighbourhoods rather than invent far ones.
  for (let i = 0; chosen.length < dayCount && chosen.length > 0; i += 1) chosen.push(chosen[i % chosen.length]!);

  return chosen.map((anchor) => {
    const near = geo.filter((p) => haversineKm(anchor.point!, p.point!) <= ZONE_CORE_KM);
    const centre = near.length
      ? {
          lat: near.reduce((n, p) => n + p.point!.lat, 0) / near.length,
          lng: near.reduce((n, p) => n + p.point!.lng, 0) / near.length,
        }
      : anchor.point!;
    const areaCounts = new Map<string, number>();
    for (const p of near) if (p.area) areaCounts.set(p.area, (areaCounts.get(p.area) ?? 0) + 1);
    const topArea = [...areaCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const label = topArea && topArea[1] >= 3 ? topArea[0] : anchor.label;
    return { anchor, centre, label };
  });
}

type Bucket = { cats: string[]; maxKm: number; quota: number; food?: boolean };

/** The day's shortlist, by beat, nearest + best rated first. */
const BUCKETS: Bucket[] = [
  { cats: ['r', 'c'], maxKm: ZONE_CORE_KM, quota: 8, food: true }, // breakfast / bakery
  { cats: ['s', 'o'], maxKm: ZONE_CORE_KM, quota: 7 }, // neighbourhood walk
  { cats: ['c'], maxKm: ZONE_NEAR_KM, quota: 7, food: true }, // specialty coffee nearby
  { cats: ['l', 'd', 'f'], maxKm: ZONE_NEAR_KM, quota: 8 }, // highlight / experience
  { cats: ['r'], maxKm: ZONE_NEAR_KM, quota: 7, food: true }, // lunch
  { cats: ['s', 'o', 'l'], maxKm: ZONE_EVENING_KM, quota: 7 }, // evening district
  { cats: ['r'], maxKm: ZONE_EVENING_KM, quota: 7, food: true }, // dinner
];

/** A place belongs to another day when it sits clearly closer to that day's neighbourhood. */
const OTHER_ZONE_MARGIN_KM = 0.1;

export function zoneShortlist(
  pool: GeoCandidate[],
  zone: DayZone,
  exclude: Set<string>,
  interestScore: (c: GeoCandidate) => number,
  otherZones: DayZone[] = [],
): ZoneShortlistItem[] {
  const others = otherZones.filter((z) => z !== zone && haversineKm(z.centre, zone.centre) > 0.5);
  const withDist = pool
    .filter((c) => c.point && !exclude.has(c.id) && passesQuality(c))
    .map((c) => ({ ...c, distanceKm: haversineKm(zone.centre, c.point!) }))
    // Keep the whole day in its own theme: never borrow another day's neighbourhood (e.g. the
    // historic day doesn't end in Myeongdong when Myeongdong has its own day).
    .filter((c) =>
      others.every((z) => {
        const toOther = Math.min(haversineKm(z.centre, c.point!), z.anchor.point ? haversineKm(z.anchor.point, c.point!) : Infinity);
        const toThis = Math.min(c.distanceKm, zone.anchor.point ? haversineKm(zone.anchor.point, c.point!) : Infinity);
        return toOther + OTHER_ZONE_MARGIN_KM >= toThis;
      }),
    );
  const picked = new Map<string, ZoneShortlistItem>();
  for (const b of BUCKETS) {
    const list = withDist
      .filter((c) => b.cats.includes(c.category) && c.distanceKm <= b.maxKm && !picked.has(c.id))
      .sort((x, y) => {
        // Food: rating weighed against distance (unrated after rated). Others: interest fit, then nearest.
        if (b.food) {
          // Rating first, but a slightly better place across town loses to a great one next door.
          const fx = (x.rating ?? 3.5) - 0.15 * x.distanceKm;
          const fy = (y.rating ?? 3.5) - 0.15 * y.distanceKm;
          if (fy !== fx) return fy - fx;
        } else {
          const ix = interestScore(x);
          const iy = interestScore(y);
          if (iy !== ix) return iy - ix;
        }
        return x.distanceKm - y.distanceKm;
      });
    for (const c of list.slice(0, b.quota)) picked.set(c.id, c);
  }
  // The anchor itself always belongs to its day (unless already used on another day).
  if (!exclude.has(zone.anchor.id) && zone.anchor.point && !picked.has(zone.anchor.id)) {
    picked.set(zone.anchor.id, { ...zone.anchor, distanceKm: haversineKm(zone.centre, zone.anchor.point) });
  }
  return [...picked.values()];
}

/**
 * Legs between consecutive stops that have coordinates. `eveningFrom` is the index of the first
 * evening stop: the leg into it may be longer.
 */
export function routeLegs(
  points: Array<GeoPoint | null>,
  eveningFrom: number,
): Array<{ from: number; to: number; km: number; limit: number }> {
  const legs: Array<{ from: number; to: number; km: number; limit: number }> = [];
  let prev = -1;
  points.forEach((p, i) => {
    if (!p) return;
    if (prev >= 0) {
      const crossesIntoEvening = prev < eveningFrom && i >= eveningFrom;
      legs.push({
        from: prev,
        to: i,
        km: haversineKm(points[prev]!, p),
        limit: crossesIntoEvening ? MAX_EVENING_LEG_KM : MAX_LEG_KM,
      });
    }
    prev = i;
  });
  return legs;
}

export function formatKm(km: number | null): string {
  if (km == null || !Number.isFinite(km)) return '';
  return km < 1 ? `${Math.round(km * 1000)}m` : `${km.toFixed(1)}km`;
}

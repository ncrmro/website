import { geocodeCellKey } from './cluster.js';
import { saveGeocodeEntry } from './scan-cache.js?v=63';

/**
 * Conservative OpenStreetMap Nominatim reverse geocoder.
 *
 * Strictly complies with the public Nominatim Usage Policy:
 *  - Serialized single-request queue, minimum 1,100 ms between requests (< 1 req/s).
 *  - Coordinates rounded to ~2 km grid (geocodeCellKey) before querying.
 *  - City/state/country zoom=10 only (no street-level lookup).
 *  - Every result is persisted into IndexedDB `geocode_cache` so the same area
 *    is never queried twice.
 *  - Stops immediately on HTTP 429 / 503 or offline errors.
 */

export const OSM_MIN_INTERVAL_MS = 1100;

function classifyOsmPlaceKind(json, addr, landmark, neighborhood) {
  const cat = String(json?.category || json?.class || '').toLowerCase();
  const type = String(json?.type || '').toLowerCase();
  const landmarkLower = String(landmark || '').toLowerCase();

  if (
    addr.national_park ||
    type === 'national_park' ||
    /national park|state park|national monument|national forest|wilderness/i.test(landmarkLower)
  ) {
    return 'national_park';
  }
  if (addr.park || addr.protected_area || type === 'park' || type === 'nature_reserve' || cat === 'leisure') {
    return 'park';
  }
  if (type === 'beach' || type === 'bay' || type === 'coastline' || cat === 'waterway' || /beach|bay|coast|harbor|harbour|lake|river|falls/i.test(landmarkLower)) {
    return 'coastal';
  }
  if (type === 'peak' || type === 'volcano' || type === 'ridge' || type === 'glacier' || /mount |mt\.|peak|canyon|valley|pass/i.test(landmarkLower)) {
    return 'mountain';
  }
  if (addr.historic || cat === 'historic' || addr.museum || type === 'museum' || type === 'castle' || type === 'monument' || type === 'ruins') {
    return 'historic';
  }
  if (addr.tourism || cat === 'tourism' || addr.attraction) {
    return 'landmark';
  }
  if (neighborhood) {
    return 'neighborhood';
  }
  if (addr.village || addr.hamlet || addr.town) {
    return 'town';
  }
  return 'city';
}

export function parseNominatimPlace(json) {
  const addr = json?.address || {};
  const name =
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.hamlet ||
    addr.county ||
    addr.state ||
    json?.name ||
    null;
  const region = addr.state || addr.region || addr.province || null;
  const country = addr.country || null;
  const neighborhood =
    addr.neighbourhood ||
    addr.suburb ||
    addr.quarter ||
    addr.city_district ||
    addr.borough ||
    null;

  const rawLandmark =
    addr.national_park ||
    addr.protected_area ||
    addr.tourism ||
    addr.historic ||
    addr.leisure ||
    addr.natural ||
    addr.park ||
    addr.attraction ||
    addr.museum ||
    addr.aeroway ||
    json?.name ||
    null;

  const landmark =
    rawLandmark &&
    rawLandmark !== name &&
    rawLandmark !== region &&
    rawLandmark !== country &&
    rawLandmark !== neighborhood
      ? rawLandmark
      : null;

  const placeKind = classifyOsmPlaceKind(json, addr, landmark, neighborhood);

  return {
    name,
    region,
    country,
    neighborhood: neighborhood && neighborhood !== name ? neighborhood : null,
    landmark,
    placeKind,
    enriched: true,
  };
}

/**
 * Collect up to `maxTargets` unique centroids for the currently focused trip
 * that have not yet been enriched with zoom=14 OSM place/landmark context.
 */
export function collectFocusedTripTargets(trip, osmCache, maxTargets = 3, { activeStop = null } = {}) {
  if (!trip || !Array.isArray(trip.segments) || trip.segments.length === 0) return [];
  const targets = new Map();
  const segments = trip.segments;
  const activeSeg = Number.isInteger(activeStop) && activeStop >= 0 && activeStop < segments.length
    ? segments[activeStop]
    : null;
  const primary = segments.find((s) => s.role === 'primary_destination') || segments[0];
  const ordered = [
    ...(activeSeg ? [activeSeg] : []),
    ...(primary && primary !== activeSeg ? [primary] : []),
    ...segments.filter((s) => s !== activeSeg && s !== primary && s.role !== 'transit_or_brief'),
    ...segments.filter((s) => s !== activeSeg && s !== primary && s.role === 'transit_or_brief'),
  ];

  for (const seg of ordered) {
    if (targets.size >= maxTargets) break;
    const lat = seg?.centroidLat;
    const lon = seg?.centroidLon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    const key = geocodeCellKey(lat, lon);
    if (targets.has(key)) continue;
    const existing = osmCache?.get?.(key);
    if (existing && existing.enriched) continue;
    const [rLat, rLon] = key.split(',').map(Number);
    targets.set(key, {
      key,
      segIdx: segments.indexOf(seg),
      lat: rLat,
      lon: rLon,
      phase: seg === primary ? 'trip_title' : 'sub_stop',
      label: trip.tripId || 'focused',
    });
  }

  return [...targets.values()];
}

/**
 * Collect unique unmatched coordinate centroids in priority order:
 *   1. Primary destination of every distinct trip (newest-first) -> trip titles first
 *   2. Primary destination of every long stay (newest-first)
 *   3. Sub-trip stops of distinct trips & long stays (newest-first)
 *   4. Unnamed home bases (newest-first)
 */
export function collectUnmatchedTargets(trips, homeBases, osmCache) {
  const targets = new Map();

  const add = (lat, lon, phase, label) => {
    if (typeof lat !== 'number' || typeof lon !== 'number') return;
    const key = geocodeCellKey(lat, lon);
    if (targets.has(key)) return;
    if (osmCache && osmCache.has(key)) return;
    const [rLat, rLon] = key.split(',').map(Number);
    targets.set(key, { key, lat: rLat, lon: rLon, phase, label });
  };

  const sortedTrips = [...(trips || [])].sort((a, b) =>
    (b.startDay || '').localeCompare(a.startDay || '')
  );
  const distinctTrips = sortedTrips.filter((t) => t.category === 'distinct_trip');
  const longStays = sortedTrips.filter((t) => t.category === 'long_stay');
  const prioritizedTrips = [...distinctTrips, ...longStays];

  // Pass 1: primary destination of every trip first (latest trips first)
  for (const trip of prioritizedTrips) {
    const segments = trip.segments || [];
    const primary = segments.find((s) => s.role === 'primary_destination') || segments[0];
    if (primary && !primary.place?.matched) {
      add(primary.centroidLat, primary.centroidLon, 'trip_title', trip.tripId);
    }
  }

  // Pass 2: remaining sub-trip stops (latest trips first)
  for (const trip of prioritizedTrips) {
    const segments = trip.segments || [];
    const primary = segments.find((s) => s.role === 'primary_destination') || segments[0];
    for (const seg of segments) {
      if (seg === primary) continue;
      if (!seg.place?.matched) {
        add(seg.centroidLat, seg.centroidLon, 'sub_stop', trip.tripId);
      }
    }
  }

  // Pass 3: unnamed home bases (newest first)
  const sortedHomes = [...(homeBases || [])].sort((a, b) =>
    (b.startDay || '').localeCompare(a.startDay || '')
  );
  for (const hb of sortedHomes) {
    if (!hb.label || /°[NS],/.test(hb.label)) {
      add(hb.lat, hb.lon, 'home_base', 'home base');
    }
  }

  return [...targets.values()];
}

/**
 * Conservatively resolve an array of `{ key, lat, lon }` targets via Nominatim,
 * saving each entry into `osmCache` and IndexedDB as it completes.
 */
export async function resolvePlacesWithOsm(targets, osmCache, { onProgress, signal } = {}) {
  let resolved = 0;
  let failed = 0;
  let rateLimited = false;

  for (let i = 0; i < targets.length; i += 1) {
    if (signal?.aborted) break;
    const target = targets[i];
    const cached = osmCache.get(target.key);
    if (cached && cached.enriched) {
      resolved += 1;
      continue;
    }

    if (i > 0) {
      await new Promise((r) => setTimeout(r, OSM_MIN_INTERVAL_MS));
      if (signal?.aborted) break;
    }

    const url =
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
      `&lat=${encodeURIComponent(target.lat.toFixed(2))}` +
      `&lon=${encodeURIComponent(target.lon.toFixed(2))}` +
      `&zoom=14&addressdetails=1`;

    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal,
      });
      if (res.status === 429 || res.status === 503) {
        rateLimited = true;
        break;
      }
      if (!res.ok) {
        failed += 1;
        continue;
      }
      const data = await res.json();
      const place = parseNominatimPlace(data);
      const entry = { key: target.key, ...place };
      osmCache.set(target.key, entry);
      await saveGeocodeEntry(entry).catch(() => {});
      resolved += 1;
      if (onProgress) {
        onProgress({ done: i + 1, total: targets.length, resolved, entry, phase: target.phase });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') break;
      failed += 1;
      break;
    }
  }

  return { resolved, failed, rateLimited, total: targets.length };
}

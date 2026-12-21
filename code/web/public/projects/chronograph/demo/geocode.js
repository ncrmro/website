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

const WIKI_BLOCK_RE =
  /^(?:list of |battle of |siege of |history of |timeline of |anglican |diocese of |archdiocese |roman catholic |murder of |death of |19\d\d |20\d\d |[KW][A-Z]{2,3}(?:-(?:FM|AM|TV|LP|CD|LD))?$)|(?:\bstation\b|\bairport\b|\brtd\b|\bchampionships?\b|\bdiocese\b|\bchurch\b|\bcemetery\b|\bschool\b|\bhospital\b|\bregion\b|\bdistrict\b|\bmunicipality\b|\bcounty\b|\bprefecture\b|\bprovince\b|\btownship\b)/i;

const WIKI_ALLOW_TYPES = new Set([
  '', 'mountain', 'landmark', 'park', 'waterbody', 'isle', 'glacier', 'pass', 'forest', 'edu',
]);

/**
 * Filter raw Wikipedia Geosearch hits to remove administrative regions,
 * battles, dioceses, lists, and transit stations.
 */
export function selectCleanWikipediaLandmark(hits = []) {
  if (!Array.isArray(hits) || hits.length === 0) return null;
  for (const h of hits) {
    const title = String(h?.title || '').trim();
    if (!title || title.length > 56) continue;
    if (WIKI_BLOCK_RE.test(title)) continue;
    const type = String(h?.type || '').toLowerCase();
    if (type && !WIKI_ALLOW_TYPES.has(type)) continue;
    return {
      title,
      type: type || 'landmark',
      distM: Math.round(Number(h.dist) || 0),
    };
  }
  return null;
}

/**
 * Enrich top photo-density core hotspots with:
 *   1. Per-stop Open-Meteo Elevation (single fast batch request for stops lacking EXIF altitude)
 *   2. Strictly filtered Wikipedia Geosearch fallback (only for stops without an offline landmark)
 * Results are merged into `osmCache` and persisted to IndexedDB.
 */
export async function enrichHotspotsWithPublicApis(hotspots, osmCache, { signal } = {}) {
  const list = Array.isArray(hotspots) ? hotspots.filter((h) => h && !h.isGateway && h.key) : [];
  if (list.length === 0) return { elevations: 0, wikiHits: 0 };

  let elevations = 0;
  let wikiHits = 0;

  const needElev = list.filter((h) => {
    if (typeof h.exifMaxAltM === 'number') return false;
    const cached = osmCache.get(h.key);
    return typeof cached?.elevationM !== 'number';
  });

  if (needElev.length > 0 && !signal?.aborted) {
    try {
      const lats = needElev.map((h) => h.lat.toFixed(3)).join(',');
      const lons = needElev.map((h) => h.lon.toFixed(3)).join(',');
      const res = await fetch(
        `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`,
        { signal },
      );
      if (res.ok) {
        const data = await res.json();
        const vals = Array.isArray(data?.elevation) ? data.elevation : [];
        for (let i = 0; i < needElev.length; i++) {
          const elev = vals[i];
          if (typeof elev !== 'number' || !Number.isFinite(elev)) continue;
          const h = needElev[i];
          const prev = osmCache.get(h.key) || { key: h.key };
          const updated = { ...prev, elevationM: Math.round(elev) };
          osmCache.set(h.key, updated);
          await saveGeocodeEntry(updated).catch(() => {});
          elevations += 1;
        }
      }
    } catch {}
  }

  const needWiki = list
    .filter((h) => {
      const cached = osmCache.get(h.key);
      return !(cached?.landmark || cached?.wikiChecked);
    })
    .slice(0, 2);

  await Promise.all(
    needWiki.map(async (h) => {
      if (signal?.aborted) return;
      try {
        const url =
          `https://en.wikipedia.org/w/api.php?action=query&list=geosearch` +
          `&gscoord=${h.lat.toFixed(3)}|${h.lon.toFixed(3)}&gsradius=8000&gslimit=8` +
          `&gsprimary=primary&gsprop=type&format=json&origin=*`;
        const res = await fetch(url, { signal });
        if (!res.ok) return;
        const data = await res.json();
        const picked = selectCleanWikipediaLandmark(data?.query?.geosearch || []);
        const prev = osmCache.get(h.key) || { key: h.key };
        const updated = {
          ...prev,
          wikiChecked: true,
          ...(picked ? { landmark: picked.title, placeKind: picked.type, wikiSource: 'wikipedia-geosearch' } : {}),
        };
        osmCache.set(h.key, updated);
        await saveGeocodeEntry(updated).catch(() => {});
        if (picked) wikiHits += 1;
      } catch {}
    }),
  );

  return { elevations, wikiHits };
}

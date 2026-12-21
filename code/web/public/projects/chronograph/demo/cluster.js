/**
 * Pure-JS photo EXIF trip & segment clustering module.
 * Zero DOM dependencies — importable by both browser ES modules and Node tests.
 *
 * Closely mirrors the heuristic in ncrmro/data-lake `analytics/trips.sql`:
 *   1. Coordinate validation (excludes NaN, out-of-range, and (0, 0)).
 *   2. Rolling ±90-day home base inference over 0.2° spatial cells pooled within
 *      `homeRadiusKm` (default 50 km), with ±360d wide-window and global fallbacks.
 *   3. Daily classification (`home`, `away`, `travel`, `unknown_home`) against
 *      `awayRadiusKm` (default 80 km).
 *   4. Trip sessionization merging consecutive away/travel days within `maxGapDays`
 *      (default 4 calendar days) with no intervening `home`-only day.
 *   5. Contiguous geographic segment clustering within each trip into ordered stops
 *      with date ranges, photo counts, roles, and itinerary strings
 *      ("Place (4d) -> Place (2d)").
 */

export const DEFAULT_OPTIONS = Object.freeze({
  homeRadiusKm: 50,
  awayRadiusKm: 80,
  windowDays: 90,
  minHomeDays: 5,
  maxGapDays: 4,
  segmentRadiusKm: 30,
  gazetteerRadiusKm: 55,
  longStayDays: 21,
  distinctTripMinKm: 120,
  previousHomeMinDays: 12,
  previousHomeMinSpanDays: 40,
  gazetteer: [],
  osmCache: null,
});

export const INTERPRETATION_NOTE =
  'Heuristic estimate from photo EXIF locations; does not prove travel or user presence.';

const EARTH_RADIUS_KM = 6371.0;
const DAY_MS = 86_400_000;
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Great-circle distance in kilometers between two WGS84 points.
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(Math.max(0, a))));
}

/**
 * Compute median of a non-empty numeric array.
 */
export function median(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Format coordinates cleanly when no gazetteer entry is nearby.
 */
export function formatCoords(lat, lon, decimals = 2) {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(decimals)}°${latDir}, ${Math.abs(lon).toFixed(decimals)}°${lonDir}`;
}

/**
 * Parse YYYY-MM-DD (or ISO timestamp) into canonical day string and UTC day integer.
 */
export function parseDay(input) {
  if (typeof input !== 'string') return null;
  const match = ISO_DAY_RE.exec(input.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    day: `${match[1]}-${match[2]}-${match[3]}`,
    dayNum: Math.floor(ms / DAY_MS),
  };
}

/**
 * Validate a coordinate pair (mirrors data-lake validation rules).
 */
export function isValidCoord(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false;
  if (lat === 0 && lon === 0) return false;
  return true;
}

function formatCountryCityLabel(name, region, country) {
  if (!name) return country || 'Unknown location';
  const cityPart =
    region && region !== name && country === 'United States'
      ? `${name}, ${region}`
      : name;
  return country ? `${country} — ${cityPart}` : cityPart;
}

/**
 * Canonical ~2 km grid key for caching reverse-geocoded coordinates.
 */
export function geocodeCellKey(lat, lon) {
  const rLat = (Math.round(lat * 50) / 50).toFixed(2);
  const rLon = (Math.round(lon * 50) / 50).toFixed(2);
  return `${rLat},${rLon}`;
}

const gazetteerIndexCache = new WeakMap();

function getIndexedGazetteer(gazetteer) {
  if (!gazetteer) return null;
  if (gazetteerIndexCache.has(gazetteer)) return gazetteerIndexCache.get(gazetteer);

  let sorted = null;
  if (gazetteer.v === 2 && Array.isArray(gazetteer.cities) && Array.isArray(gazetteer.countries)) {
    const countries = gazetteer.countries;
    // Already sorted ascending by lat in data/gazetteer.json
    sorted = {
      type: 'v2',
      countries,
      cities: gazetteer.cities,
    };
  } else if (Array.isArray(gazetteer) && gazetteer.length > 0) {
    sorted = {
      type: 'array',
      entries: [...gazetteer].sort((a, b) => a.lat - b.lat),
    };
  }

  if (sorted) gazetteerIndexCache.set(gazetteer, sorted);
  return sorted;
}

function lowerBoundLat(list, targetLat, getLat) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (getLat(list[mid]) < targetLat) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Best-effort nearest place lookup from an offline gazetteer (supports both
 * compact GeoNames v2 `{ v: 2, countries, cities }` and legacy object arrays),
 * with optional fallback to a cached OpenStreetMap reverse-geocode Map.
 * Uses O(log N) latitude binary search.
 */
/**
 * Offline public landmark / national park / mountain lookup from bundled `./data/landmarks.json`.
 * Tuple format: [lat, lon, name, kind, region, radiusKm]
 */
export function lookupOfflineLandmark(lat, lon, landmarks = []) {
  if (!isValidCoord(lat, lon) || !Array.isArray(landmarks) || landmarks.length === 0) return null;
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < landmarks.length; i++) {
    const entry = landmarks[i];
    if (!Array.isArray(entry) || entry.length < 6) continue;
    const [eLat, eLon, name, kind, region, radiusKm] = entry;
    const d = haversineKm(lat, lon, eLat, eLon);
    if (d <= radiusKm && d < bestDist) {
      bestDist = d;
      best = { name, kind, region, distanceKm: Math.round(d * 10) / 10, source: 'offline-landmark' };
    }
  }
  return best;
}

export function lookupPlace(lat, lon, gazetteer = [], maxRadiusKm = 55, osmCache = null) {
  if (!isValidCoord(lat, lon)) {
    return {
      matched: false,
      name: null,
      region: null,
      country: null,
      shortLabel: 'Unknown location',
      label: 'Unknown location',
      distanceToPlaceKm: null,
      source: null,
    };
  }

  let best = null;
  let bestDist = Infinity;

  const indexed = getIndexedGazetteer(gazetteer);
  if (indexed) {
    const latWindow = maxRadiusKm / 111.0 + 0.05;
    const minLat = lat - latWindow;
    const maxLat = lat + latWindow;

    if (indexed.type === 'v2') {
      const { cities, countries } = indexed;
      let bestScore = Infinity;
      let i = lowerBoundLat(cities, minLat, (c) => c[0]);
      for (; i < cities.length; i += 1) {
        const c = cities[i];
        if (c[0] > maxLat) break;
        const dist = haversineKm(lat, lon, c[0], c[1]);
        if (dist > maxRadiusKm) continue;
        // Prefer major metro centers over small suburbs within 25 km
        const popK = typeof c[4] === 'number' ? c[4] : 15;
        const metroBonus = dist <= 25 ? Math.min(18, Math.max(0, Math.log10(Math.max(15, popK)) - 1.1) * 7) : 0;
        const score = dist - metroBonus;
        if (score < bestScore || (score === bestScore && dist < bestDist)) {
          bestScore = score;
          bestDist = dist;
          best = {
            name: c[2],
            country: c[3] >= 0 ? countries[c[3]] : null,
            region: typeof c[5] === 'string' ? c[5] : null,
          };
        }
      }
    } else {
      const { entries } = indexed;
      let i = lowerBoundLat(entries, minLat, (e) => e.lat);
      for (; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry.lat > maxLat) break;
        const dist = haversineKm(lat, lon, entry.lat, entry.lon);
        if (dist <= maxRadiusKm && dist < bestDist) {
          bestDist = dist;
          best = entry;
        }
      }
    }
  }

  const osmCached =
    osmCache && typeof osmCache.get === 'function'
      ? osmCache.get(geocodeCellKey(lat, lon)) || null
      : null;

  if (best) {
    return {
      matched: true,
      name: best.name,
      region: best.region ?? null,
      country: best.country ?? null,
      shortLabel: best.name,
      label: formatCountryCityLabel(best.name, best.region ?? null, best.country ?? null),
      distanceToPlaceKm: round1(bestDist),
      source: 'gazetteer',
      osm: osmCached
        ? {
            name: osmCached.name ?? null,
            landmark: osmCached.landmark ?? null,
            neighborhood: osmCached.neighborhood ?? null,
            placeKind: osmCached.placeKind ?? null,
          }
        : null,
    };
  }

  if (osmCached && (osmCached.name || osmCached.landmark)) {
    const displayName = osmCached.name || osmCached.landmark;
    return {
      matched: true,
      name: displayName,
      region: osmCached.region ?? null,
      country: osmCached.country ?? null,
      shortLabel: displayName,
      label: formatCountryCityLabel(displayName, osmCached.region ?? null, osmCached.country ?? null),
      distanceToPlaceKm: 0,
      source: 'osm',
      osm: {
        name: osmCached.name ?? null,
        landmark: osmCached.landmark ?? null,
        neighborhood: osmCached.neighborhood ?? null,
        placeKind: osmCached.placeKind ?? null,
      },
    };
  }

  const coords = formatCoords(lat, lon, 2);
  return {
    matched: false,
    name: null,
    region: null,
    country: null,
    shortLabel: coords,
    label: coords,
    distanceToPlaceKm: null,
    source: null,
  };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function round5(n) {
  return Math.round(n * 100000) / 100000;
}

function cellKey(cellLat, cellLon) {
  return `${cellLat.toFixed(1)},${cellLon.toFixed(1)}`;
}

/**
 * Infer rolling home base for each observed geotagged day.
 * Mirrors `daily_anchor`, `cells`, `cell_pairs`, `primary_window`, `wide_window`,
 * `global_best`, and `home_base` in `analytics/trips.sql`.
 */
function inferHomeBases(dailyAnchors, opts) {
  const { homeRadiusKm, windowDays, minHomeDays, gazetteer, gazetteerRadiusKm, osmCache } = opts;

  // Group daily anchors into 0.2° spatial cells
  const cellMap = new Map();
  for (const anchor of dailyAnchors) {
    const key = anchor.cellKey;
    let cell = cellMap.get(key);
    if (!cell) {
      cell = {
        key,
        cellLat: anchor.cellLat,
        cellLon: anchor.cellLon,
        lats: [],
        lons: [],
        totalDays: 0,
      };
      cellMap.set(key, cell);
    }
    cell.lats.push(anchor.lat);
    cell.lons.push(anchor.lon);
    cell.totalDays += 1;
  }

  const cells = [];
  for (const cell of cellMap.values()) {
    cells.push({
      key: cell.key,
      cellLat: cell.cellLat,
      cellLon: cell.cellLon,
      clat: median(cell.lats),
      clon: median(cell.lons),
      totalDays: cell.totalDays,
    });
  }

  // Precompute neighbor cells within homeRadiusKm (symmetric)
  const neighborsByCell = new Map();
  for (const a of cells) {
    const neighbors = [];
    for (const b of cells) {
      if (Math.abs(a.clat - b.clat) > homeRadiusKm / 111.0 + 0.5) continue;
      if (haversineKm(a.clat, a.clon, b.clat, b.clon) <= homeRadiusKm) {
        neighbors.push(b);
      }
    }
    neighborsByCell.set(a.key, neighbors);
  }

  const pickBest = (windowAnchors) => {
    const stats = new Map();
    for (const anchor of windowAnchors) {
      const dstCells = neighborsByCell.get(anchor.cellKey) || [];
      for (const dst of dstCells) {
        let s = stats.get(dst.key);
        if (!s) {
          s = { count: 0, minDay: anchor.dayNum, maxDay: anchor.dayNum };
          stats.set(dst.key, s);
        }
        s.count += 1;
        if (anchor.dayNum < s.minDay) s.minDay = anchor.dayNum;
        if (anchor.dayNum > s.maxDay) s.maxDay = anchor.dayNum;
      }
    }

    const pickFrom = (requireSpan) => {
      let bestCell = null;
      let bestSupport = 0;
      let bestSpan = 0;
      for (const cell of cells) {
        const s = stats.get(cell.key);
        if (!s || s.count === 0) continue;
        const span = s.maxDay - s.minDay + 1;
        if (requireSpan && (s.count < minHomeDays || span < 30)) continue;
        if (
          !bestCell ||
          s.count > bestSupport ||
          (s.count === bestSupport && span > bestSpan) ||
          (s.count === bestSupport && span === bestSpan && cell.totalDays > bestCell.totalDays) ||
          (s.count === bestSupport &&
            span === bestSpan &&
            cell.totalDays === bestCell.totalDays &&
            (cell.cellLat < bestCell.cellLat ||
              (cell.cellLat === bestCell.cellLat && cell.cellLon < bestCell.cellLon)))
        ) {
          bestCell = cell;
          bestSupport = s.count;
          bestSpan = span;
        }
      }
      return bestCell ? { cell: bestCell, supportDays: bestSupport, spanDays: bestSpan } : null;
    };

    // Prefer a cell spanning >= 30 calendar days so a dense 2-week vacation
    // (taking photos every day) doesn't hijack the home base from a real residence.
    return pickFrom(true) || pickFrom(false);
  };

  const globalBest = pickBest(dailyAnchors);
  const placeCache = new Map();
  const getCellPlace = (cell) => {
    if (!placeCache.has(cell.key)) {
      placeCache.set(
        cell.key,
        lookupPlace(cell.clat, cell.clon, gazetteer, gazetteerRadiusKm, osmCache)
      );
    }
    return placeCache.get(cell.key);
  };

  const homeByDay = new Map();
  const wideSpan = windowDays * 4;

  // dailyAnchors is sorted ascending by dayNum, so we can slice windows efficiently
  for (const target of dailyAnchors) {
    const primarySlice = [];
    const wideSlice = [];
    for (const candidate of dailyAnchors) {
      const diff = Math.abs(candidate.dayNum - target.dayNum);
      if (diff <= wideSpan) {
        wideSlice.push(candidate);
        if (diff <= windowDays) {
          primarySlice.push(candidate);
        }
      }
    }

    const primary = pickBest(primarySlice);
    let chosen = null;
    let basis = 'unknown_home';

    if (primary && primary.supportDays >= minHomeDays) {
      chosen = primary;
      basis = 'rolling_window';
    } else {
      const wide = pickBest(wideSlice);
      if (wide && wide.supportDays >= minHomeDays) {
        chosen = wide;
        basis = 'wide_window';
      } else if (globalBest && globalBest.supportDays >= minHomeDays) {
        chosen = globalBest;
        basis = 'global_fallback';
      }
    }

    if (chosen) {
      const place = getCellPlace(chosen.cell);
      homeByDay.set(target.day, {
        homeLat: round5(chosen.cell.clat),
        homeLon: round5(chosen.cell.clon),
        homeSupportDays: chosen.supportDays,
        homeSpanDays: chosen.spanDays ?? 0,
        homeBasis: basis,
        homePlace: place,
      });
    } else {
      homeByDay.set(target.day, {
        homeLat: null,
        homeLon: null,
        homeSupportDays: primary ? primary.supportDays : 0,
        homeSpanDays: primary ? primary.spanDays ?? 0 : 0,
        homeBasis: 'unknown_home',
        homePlace: null,
      });
    }
  }

  return homeByDay;
}

/**
 * Summarize distinct inferred home-base periods chronologically.
 */
function summarizeHomeBases(dayRecords, homeRadiusKm) {
  const periods = [];
  for (const d of dayRecords) {
    if (d.homeBasis === 'unknown_home' || d.homeLat == null) continue;
    const prev = periods[periods.length - 1];
    const sameBase =
      prev &&
      haversineKm(prev.lat, prev.lon, d.homeLat, d.homeLon) <= homeRadiusKm;
    if (sameBase) {
      prev.endDay = d.day;
      prev.observedDays += 1;
      if (d.dayStatus === 'home') prev.homeOnlyDays += 1;
    } else {
      periods.push({
        label: d.homePlace ? d.homePlace.label : formatCoords(d.homeLat, d.homeLon),
        shortLabel: d.homePlace
          ? d.homePlace.shortLabel
          : formatCoords(d.homeLat, d.homeLon),
        country: d.homePlace ? d.homePlace.country : null,
        lat: d.homeLat,
        lon: d.homeLon,
        basis: d.homeBasis,
        startDay: d.day,
        endDay: d.day,
        observedDays: 1,
        homeOnlyDays: d.dayStatus === 'home' ? 1 : 0,
      });
    }
  }
  return periods;
}

/**
 * Cluster consecutive away days within a single trip into ordered geographic segments.
 */
function buildTripSegments(tripDays, opts) {
  const { segmentRadiusKm, gazetteer, gazetteerRadiusKm, osmCache } = opts;

  const rawSegments = [];

  for (const dayRec of tripDays) {
    const awayPhotos = dayRec.awayPhotoRecords;
    if (awayPhotos.length === 0) continue;

    const dayLat = median(awayPhotos.map((p) => p.lat));
    const dayLon = median(awayPhotos.map((p) => p.lon));
    const dayPlace = lookupPlace(dayLat, dayLon, gazetteer, gazetteerRadiusKm, osmCache);

    const current = rawSegments[rawSegments.length - 1];
    let shouldMerge = false;

    if (current) {
      const distKm = haversineKm(
        current.centroidLat,
        current.centroidLon,
        dayLat,
        dayLon
      );
      const sameMatchedPlace =
        current.place.matched &&
        dayPlace.matched &&
        current.place.name === dayPlace.name &&
        current.place.country === dayPlace.country;
      shouldMerge = distKm <= segmentRadiusKm || sameMatchedPlace;
    }

    if (shouldMerge) {
      current.days.push(dayRec);
      current.photos.push(...awayPhotos);
      current.centroidLat = median(current.photos.map((p) => p.lat));
      current.centroidLon = median(current.photos.map((p) => p.lon));
      current.place = lookupPlace(
        current.centroidLat,
        current.centroidLon,
        gazetteer,
        gazetteerRadiusKm,
        osmCache
      );
    } else {
      rawSegments.push({
        days: [dayRec],
        photos: [...awayPhotos],
        centroidLat: dayLat,
        centroidLon: dayLon,
        place: dayPlace,
      });
    }
  }

  // Finalize metrics per segment
  const segments = rawSegments.map((seg, idx) => {
    const first = seg.days[0];
    const last = seg.days[seg.days.length - 1];
    const spanDays = last.dayNum - first.dayNum + 1;
    const observedDays = seg.days.length;
    const dists = seg.photos.map((p) => p.distFromHomeKm);
    return {
      order: idx + 1,
      startDay: first.day,
      endDay: last.day,
      spanDays,
      observedDays,
      photoCount: seg.photos.length,
      photos: seg.photos.map((p) => ({
        id: p.id,
        path: p.path ?? null,
        filename: p.filename ?? null,
        day: p.day,
        timestamp: p.timestamp,
        lat: p.lat,
        lon: p.lon,
      })),
      centroidLat: round5(seg.centroidLat),
      centroidLon: round5(seg.centroidLon),
      distanceFromHomeKm: round1(median(dists)),
      place: seg.place,
      role: 'destination',
    };
  });

  if (segments.length === 0) return segments;

  // Pick primary destination by observedDays -> spanDays -> photoCount -> chronological order
  let primaryIdx = 0;
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i];
    const b = segments[primaryIdx];
    if (
      a.observedDays > b.observedDays ||
      (a.observedDays === b.observedDays && a.spanDays > b.spanDays) ||
      (a.observedDays === b.observedDays &&
        a.spanDays === b.spanDays &&
        a.photoCount > b.photoCount)
    ) {
      primaryIdx = i;
    }
  }

  for (let i = 0; i < segments.length; i++) {
    if (i === primaryIdx) {
      segments[i].role = 'primary_destination';
    } else if (
      segments.length > 1 &&
      segments[i].observedDays === 1 &&
      segments[i].photoCount <= 2
    ) {
      segments[i].role = 'transit_or_brief';
    } else {
      segments[i].role = 'destination';
    }
  }

  return segments;
}

/**
 * Derive a clean human-readable destination label and itinerary string from segments.
 */
function summarizeDestination(segments, homeCountry, observedAwayDays) {
  if (segments.length === 0) {
    return {
      destinationLabel: 'Unknown location',
      itinerary: '',
      destinationCountries: [],
      destinationPlaces: [],
      isInternational: null,
    };
  }

  const nonTransit = segments.filter((s) => s.role !== 'transit_or_brief');
  const activeSegments = nonTransit.length > 0 ? nonTransit : segments;

  const itinerary = activeSegments
    .map((s) => `${s.place.shortLabel} (${s.observedDays}d)`)
    .join(' -> ');

  // Aggregate days per country (excluding brief home-country transit on international trips)
  const countryStats = new Map();
  for (const seg of segments) {
    const country = seg.place.country;
    if (!country) continue;
    const prev = countryStats.get(country) || { country, days: 0, photos: 0, nonTransitDays: 0 };
    prev.days += seg.observedDays;
    prev.photos += seg.photoCount;
    if (seg.role !== 'transit_or_brief') prev.nonTransitDays += seg.observedDays;
    countryStats.set(country, prev);
  }

  const allCountries = [...countryStats.values()].sort(
    (a, b) => b.nonTransitDays - a.nonTransitDays || b.days - a.days || b.photos - a.photos
  );
  const hasForeignCountry =
    homeCountry != null && allCountries.some((c) => c.country !== homeCountry);

  const destinationCountries = allCountries
    .filter((c) => {
      if (hasForeignCountry && c.country === homeCountry && c.nonTransitDays === 0) {
        return false;
      }
      return c.nonTransitDays > 0 || allCountries.every((x) => x.nonTransitDays === 0);
    })
    .map((c) => c.country);

  // Unique places ordered by total observed days
  const placeStats = new Map();
  for (const seg of activeSegments) {
    const key = seg.place.shortLabel;
    const prev = placeStats.get(key) || {
      shortLabel: seg.place.shortLabel,
      label: seg.place.label,
      country: seg.place.country,
      days: 0,
      photos: 0,
    };
    prev.days += seg.observedDays;
    prev.photos += seg.photoCount;
    placeStats.set(key, prev);
  }
  const rankedPlaces = [...placeStats.values()].sort(
    (a, b) => b.days - a.days || b.photos - a.photos
  );

  const primarySeg =
    segments.find((s) => s.role === 'primary_destination') || segments[0];
  const primaryShare =
    observedAwayDays > 0 ? primarySeg.observedDays / observedAwayDays : 1;

  let destinationLabel;
  if (destinationCountries.length >= 2) {
    const head = destinationCountries.slice(0, 3).join(' & ');
    const extra =
      destinationCountries.length > 3 ? ` +${destinationCountries.length - 3}` : '';
    destinationLabel = `${head}${extra}`;
  } else if (primaryShare >= 0.6 || rankedPlaces.length <= 1) {
    destinationLabel = primarySeg.place.label;
  } else if (rankedPlaces.length === 2) {
    const prefix = primarySeg.place.country ? `${primarySeg.place.country} — ` : '';
    destinationLabel = `${prefix}${rankedPlaces[0].shortLabel} & ${rankedPlaces[1].shortLabel}`;
  } else {
    const prefix = primarySeg.place.country ? `${primarySeg.place.country} — ` : '';
    destinationLabel = `${prefix}${rankedPlaces[0].shortLabel}, ${rankedPlaces[1].shortLabel} +${rankedPlaces.length - 2}`;
  }

  return {
    destinationLabel,
    itinerary,
    destinationCountries,
    destinationPlaces: rankedPlaces.map((p) => p.shortLabel),
    isInternational: homeCountry == null ? null : hasForeignCountry,
  };
}

/**
 * Main entry point: reconstruct home bases, daily status, trips, and ordered segments
 * from an array of geotagged photo records `{ timestamp?, day?, lat, lon, filename?, id? }`.
 */
export function clusterPhotos(photos, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const inputList = Array.isArray(photos) ? photos : [];

  const validPhotos = [];
  let invalidCount = 0;

  for (let i = 0; i < inputList.length; i++) {
    const item = inputList[i];
    if (!item || !isValidCoord(item.lat, item.lon)) {
      invalidCount += 1;
      continue;
    }
    const parsedDay = parseDay(item.day || item.timestamp);
    if (!parsedDay) {
      invalidCount += 1;
      continue;
    }
    validPhotos.push({
      id: item.id ?? item.filename ?? `photo-${i}`,
      path: item.path ?? null,
      filename: item.filename ?? null,
      timestamp: item.timestamp ?? `${parsedDay.day}T12:00:00`,
      day: parsedDay.day,
      dayNum: parsedDay.dayNum,
      lat: item.lat,
      lon: item.lon,
    });
  }

  if (validPhotos.length === 0) {
    return {
      trips: [],
      days: [],
      homeBases: [],
      summary: {
        totalPhotos: inputList.length,
        validPhotos: 0,
        invalidPhotos: invalidCount,
        observedDays: 0,
        homeDays: 0,
        awayDays: 0,
        travelDays: 0,
        unknownHomeDays: 0,
        tripCount: 0,
        totalTripDays: 0,
      },
      options: {
        homeRadiusKm: opts.homeRadiusKm,
        awayRadiusKm: opts.awayRadiusKm,
        windowDays: opts.windowDays,
        minHomeDays: opts.minHomeDays,
        maxGapDays: opts.maxGapDays,
        segmentRadiusKm: opts.segmentRadiusKm,
        gazetteerRadiusKm: opts.gazetteerRadiusKm,
      },
      interpretation: INTERPRETATION_NOTE,
    };
  }

  // Group valid photos by calendar day
  const byDay = new Map();
  for (const p of validPhotos) {
    let arr = byDay.get(p.day);
    if (!arr) {
      arr = [];
      byDay.set(p.day, arr);
    }
    arr.push(p);
  }

  // Build daily spatial anchors sorted chronologically
  const dailyAnchors = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, list]) => {
      const medLat = median(list.map((p) => p.lat));
      const medLon = median(list.map((p) => p.lon));
      const cellLat = Math.round(medLat * 5) / 5;
      const cellLon = Math.round(medLon * 5) / 5;
      return {
        day,
        dayNum: list[0].dayNum,
        lat: medLat,
        lon: medLon,
        cellLat,
        cellLon,
        cellKey: cellKey(cellLat, cellLon),
        photos: list,
      };
    });

  const { lat: homeLat, lon: homeLon } = opts.manualHome ?? {};
  const manualHome = isValidCoord(homeLat, homeLon)
    ? {
        homeLat,
        homeLon,
        homeSupportDays: 0,
        homeBasis: 'manual',
        homePlace: lookupPlace(homeLat, homeLon, opts.gazetteer, opts.gazetteerRadiusKm, opts.osmCache),
      }
    : null;
  const homeByDay = inferHomeBases(dailyAnchors, opts);
  const prevHomeMinDays = Math.max(opts.minHomeDays, opts.previousHomeMinDays ?? 12);
  const prevHomeMinSpanDays = opts.previousHomeMinSpanDays ?? 40;

  // Resolve per-day home base first (honoring multi-week historical residences
  // even when a manual current home is set).
  const resolvedHomes = dailyAnchors.map((anchor) => {
    const inferred = homeByDay.get(anchor.day);
    if (manualHome) {
      const isStrongHistoricalHome =
        inferred &&
        inferred.homeBasis === 'rolling_window' &&
        inferred.homeLat != null &&
        inferred.homeSupportDays >= prevHomeMinDays &&
        (inferred.homeSpanDays ?? 0) >= prevHomeMinSpanDays &&
        haversineKm(manualHome.homeLat, manualHome.homeLon, inferred.homeLat, inferred.homeLon) >
          opts.awayRadiusKm;
      return isStrongHistoricalHome
        ? { ...inferred, homeBasis: 'previous_home' }
        : manualHome;
    }
    return inferred;
  });

  // Snap move-boundary edge days to the adjacent residence: a symmetric ±90d
  // rolling window switches home bases ~1–2 weeks before/after the actual move
  // date, which otherwise chops the first/last days of living in a city into a
  // phantom "trip" right next to that residence.
  const snapGap = Math.max(opts.maxGapDays, 7);
  const isAtHome = (anchor, hb) =>
    hb &&
    hb.homeLat != null &&
    haversineKm(hb.homeLat, hb.homeLon, anchor.lat, anchor.lon) <= opts.awayRadiusKm;

  // Forward pass: extend a residence across contiguous days still in that metro
  // (and not yet back at the next home).
  for (let i = 1; i < dailyAnchors.length; i += 1) {
    const prevHb = resolvedHomes[i - 1];
    const currHb = resolvedHomes[i];
    if (!prevHb || prevHb.homeLat == null || !currHb || currHb.homeLat == null) continue;
    if (haversineKm(prevHb.homeLat, prevHb.homeLon, currHb.homeLat, currHb.homeLon) <= opts.homeRadiusKm) {
      continue;
    }
    if (dailyAnchors[i].dayNum - dailyAnchors[i - 1].dayNum > snapGap) continue;
    if (isAtHome(dailyAnchors[i], prevHb) && !isAtHome(dailyAnchors[i], currHb)) {
      resolvedHomes[i] = prevHb;
    }
  }

  // Backward pass: extend a residence backward across contiguous arrival days
  // already in the new metro (and no longer at the old home).
  for (let i = dailyAnchors.length - 2; i >= 0; i -= 1) {
    const nextHb = resolvedHomes[i + 1];
    const currHb = resolvedHomes[i];
    if (!nextHb || nextHb.homeLat == null || !currHb || currHb.homeLat == null) continue;
    if (haversineKm(nextHb.homeLat, nextHb.homeLon, currHb.homeLat, currHb.homeLon) <= opts.homeRadiusKm) {
      continue;
    }
    if (dailyAnchors[i + 1].dayNum - dailyAnchors[i].dayNum > snapGap) continue;
    if (isAtHome(dailyAnchors[i], nextHb) && !isAtHome(dailyAnchors[i], currHb)) {
      resolvedHomes[i] = nextHb;
    }
  }

  // Classify each day as home / away / travel / unknown_home.
  const dayRecords = dailyAnchors.map((anchor, idx) => {
    const hb = resolvedHomes[idx];
    if (hb.homeBasis === 'unknown_home' || hb.homeLat == null) {
      return {
        day: anchor.day,
        dayNum: anchor.dayNum,
        dayStatus: 'unknown_home',
        tripId: null,
        geotaggedPhotos: anchor.photos.length,
        awayPhotos: 0,
        homePhotos: 0,
        maxDistanceFromHomeKm: null,
        medianDistanceFromHomeKm: null,
        homeLat: null,
        homeLon: null,
        homeSupportDays: hb.homeSupportDays,
        homeBasis: 'unknown_home',
        homePlace: null,
        awayPhotoRecords: [],
      };
    }

    const awayPhotoRecords = [];
    const dists = [];
    let homePhotos = 0;

    for (const p of anchor.photos) {
      const dist = haversineKm(hb.homeLat, hb.homeLon, p.lat, p.lon);
      dists.push(dist);
      if (dist >= opts.awayRadiusKm) {
        awayPhotoRecords.push({ ...p, distFromHomeKm: dist });
      } else {
        homePhotos += 1;
      }
    }

    let dayStatus = 'home';
    if (awayPhotoRecords.length > 0 && homePhotos === 0) {
      dayStatus = 'away';
    } else if (awayPhotoRecords.length > 0 && homePhotos > 0) {
      dayStatus = 'travel';
    }

    return {
      day: anchor.day,
      dayNum: anchor.dayNum,
      dayStatus,
      tripId: null,
      geotaggedPhotos: anchor.photos.length,
      awayPhotos: awayPhotoRecords.length,
      homePhotos,
      maxDistanceFromHomeKm: round1(Math.max(...dists)),
      medianDistanceFromHomeKm: round1(median(dists)),
      homeLat: hb.homeLat,
      homeLon: hb.homeLon,
      homeSupportDays: hb.homeSupportDays,
      homeBasis: hb.homeBasis,
      homePlace: hb.homePlace,
      awayPhotoRecords,
    };
  });

  // Collect home-only dayNums to detect intervening home days quickly
  const homeOnlyDayNums = dayRecords
    .filter((d) => d.dayStatus === 'home')
    .map((d) => d.dayNum);

  const hasHomeDayBetween = (prevDayNum, currDayNum) => {
    for (const h of homeOnlyDayNums) {
      if (h > prevDayNum && h < currDayNum) return true;
      if (h >= currDayNum) break;
    }
    return false;
  };

  // Sessionize away/travel days into trips
  const awayDayRecords = dayRecords.filter(
    (d) => d.dayStatus === 'away' || d.dayStatus === 'travel'
  );
  const rawTrips = [];

  for (const d of awayDayRecords) {
    const current = rawTrips[rawTrips.length - 1];
    if (!current) {
      rawTrips.push([d]);
      continue;
    }
    const prev = current[current.length - 1];
    const gap = d.dayNum - prev.dayNum;
    if (gap > opts.maxGapDays || hasHomeDayBetween(prev.dayNum, d.dayNum)) {
      rawTrips.push([d]);
    } else {
      current.push(d);
    }
  }

  // Build rich trip objects with ordered geographic segments
  const trips = rawTrips.map((tripDays) => {
    const first = tripDays[0];
    const last = tripDays[tripDays.length - 1];
    const tripId = `${first.day}_${last.day}`;
    for (const d of tripDays) d.tripId = tripId;

    const durationDays = last.dayNum - first.dayNum + 1;
    const observedAwayDays = tripDays.length;
    const missingPhotoDays = durationDays - observedAwayDays;
    const awayPhotoCount = tripDays.reduce((s, d) => s + d.awayPhotos, 0);
    const sameDayHomePhotoCount = tripDays.reduce((s, d) => s + d.homePhotos, 0);

    const allAwayDists = tripDays.flatMap((d) =>
      d.awayPhotoRecords.map((p) => p.distFromHomeKm)
    );

    const longStayThreshold = opts.longStayDays ?? 21;
    const distinctMinKm = opts.distinctTripMinKm ?? 120;
    const maxDistKm = round1(Math.max(...allAwayDists));
    const medDistKm = round1(median(allAwayDists));

    const tripKind =
      durationDays === 1
        ? 'day_trip'
        : durationDays <= longStayThreshold
        ? 'trip'
        : 'extended_stay';

    const confidence =
      observedAwayDays >= 2 ||
      (awayPhotoCount >= 3 && sameDayHomePhotoCount === 0)
        ? 'high'
        : awayPhotoCount >= 2
        ? 'medium'
        : 'low';

    const segments = buildTripSegments(tripDays, opts);
    const homeCountry = first.homePlace ? first.homePlace.country : null;
    const destSummary = summarizeDestination(
      segments,
      homeCountry,
      observedAwayDays
    );

    const category =
      tripKind === 'extended_stay'
        ? 'long_stay'
        : observedAwayDays >= 2 &&
          awayPhotoCount >= 3 &&
          (maxDistKm >= distinctMinKm || destSummary.isInternational === true)
        ? 'distinct_trip'
        : 'brief_or_local';

    return {
      tripId,
      startDay: first.day,
      endDay: last.day,
      durationDays,
      observedAwayDays,
      missingPhotoDays,
      awayPhotoCount,
      sameDayHomePhotoCount,
      tripKind,
      category,
      confidence,
      destinationLabel: destSummary.destinationLabel,
      itinerary: destSummary.itinerary,
      destinationCountries: destSummary.destinationCountries,
      destinationPlaces: destSummary.destinationPlaces,
      isInternational: destSummary.isInternational,
      maxDistanceFromHomeKm: maxDistKm,
      medianDistanceFromHomeKm: medDistKm,
      homeBase: {
        label: first.homePlace
          ? first.homePlace.label
          : formatCoords(first.homeLat, first.homeLon),
        shortLabel: first.homePlace
          ? first.homePlace.shortLabel
          : formatCoords(first.homeLat, first.homeLon),
        country: homeCountry,
        lat: first.homeLat,
        lon: first.homeLon,
        basis: first.homeBasis,
      },
      segments,
      interpretation: INTERPRETATION_NOTE,
    };
  });

  // Sort trips newest-first to match wiki/Index/trips.md and photo-trips.md
  trips.sort((a, b) => b.startDay.localeCompare(a.startDay));

  const homeBases = summarizeHomeBases(dayRecords, opts.homeRadiusKm);

  const summary = {
    totalPhotos: inputList.length,
    validPhotos: validPhotos.length,
    invalidPhotos: invalidCount,
    observedDays: dayRecords.length,
    homeDays: dayRecords.filter((d) => d.dayStatus === 'home').length,
    awayDays: dayRecords.filter((d) => d.dayStatus === 'away').length,
    travelDays: dayRecords.filter((d) => d.dayStatus === 'travel').length,
    unknownHomeDays: dayRecords.filter((d) => d.dayStatus === 'unknown_home').length,
    tripCount: trips.length,
    totalTripDays: trips.reduce((s, t) => s + t.durationDays, 0),
  };

  // Strip internal photo arrays from public day records
  const publicDays = dayRecords.map(({ awayPhotoRecords, dayNum, ...rest }) => rest);

  return {
    trips,
    days: publicDays,
    homeBases,
    summary,
    options: {
      homeRadiusKm: opts.homeRadiusKm,
      awayRadiusKm: opts.awayRadiusKm,
      windowDays: opts.windowDays,
      minHomeDays: opts.minHomeDays,
      maxGapDays: opts.maxGapDays,
      segmentRadiusKm: opts.segmentRadiusKm,
      gazetteerRadiusKm: opts.gazetteerRadiusKm,
    },
    interpretation: INTERPRETATION_NOTE,
  };
}

/**
 * Offline-first trip reflection prompt generator.
 *
 * - Default path (`generateHeuristicQuestions`): 0-byte, instant, deterministic
 *   prompts tailored to the trip's destination, stops, duration, photo density,
 *   and date span.
 * - Opt-in local AI path (`generateLocalAiQuestions`): ONLY runs when explicitly
 *   requested by the user. Checks Chrome Built-in AI first (0 MB download),
 *   otherwise lazily imports `@huggingface/transformers` v3 from jsDelivr and
 *   runs Qwen3 locally via WebGPU or WASM, falling back cleanly to heuristic
 *   prompts if offline or unsupported.
 */

import { geocodeCellKey } from './cluster.js';

const TRANSFORMERS_CDN_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
const MODEL_SMALL = 'onnx-community/Qwen3-0.6B-ONNX';
const MODEL_DESKTOP = 'onnx-community/Qwen3-1.7B-ONNX';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const SHORT_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const pipelineCache = new Map();

function placeName(seg) {
  if (!seg || !seg.place) return '';
  return seg.place.shortLabel || seg.place.label || '';
}

function formatMonthYear(isoDay) {
  if (!isoDay || typeof isoDay !== 'string') return '';
  const [y, m] = isoDay.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return isoDay;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

function formatShortDate(isoDay) {
  if (!isoDay || typeof isoDay !== 'string') return '';
  const [, m, d] = isoDay.split('-').map(Number);
  if (!m || !d || m < 1 || m > 12) return isoDay;
  return `${SHORT_MONTH_NAMES[m - 1]} ${d}`;
}

function findBusiestDay(trip) {
  const dayMap = new Map();
  for (const seg of trip?.segments || []) {
    const segPlace = placeName(seg);
    for (const p of seg.photos || []) {
      if (!p || !p.day) continue;
      const rec = dayMap.get(p.day) || { day: p.day, count: 0, place: segPlace };
      rec.count += 1;
      if (!rec.place && segPlace) rec.place = segPlace;
      dayMap.set(p.day, rec);
    }
  }
  let best = null;
  for (const rec of dayMap.values()) {
    if (!best || rec.count > best.count) best = rec;
  }
  return best;
}

function resolveSegmentOsm(seg, osmCache) {
  if (seg?.place?.osm && (seg.place.osm.landmark || seg.place.osm.neighborhood || seg.place.osm.name)) {
    return seg.place.osm;
  }
  if (
    osmCache &&
    typeof osmCache.get === 'function' &&
    typeof seg?.centroidLat === 'number' &&
    typeof seg?.centroidLon === 'number'
  ) {
    return osmCache.get(geocodeCellKey(seg.centroidLat, seg.centroidLon)) || null;
  }
  return null;
}

/**
 * Extract structured local geo + OpenStreetMap context for a trip.
 */
export function extractTripGeoContext(trip, osmCache = null) {
  const segments = Array.isArray(trip?.segments) ? trip.segments : [];
  const landmarks = [];
  const neighborhoods = [];
  const seenLandmarks = new Set();
  const seenNeighborhoods = new Set();
  let hasOsm = false;

  for (const seg of segments) {
    const osm = resolveSegmentOsm(seg, osmCache);
    if (!osm) continue;
    hasOsm = true;
    const city = placeName(seg) || osm.name || '';
    if (osm.landmark && !seenLandmarks.has(osm.landmark)) {
      seenLandmarks.add(osm.landmark);
      landmarks.push({
        name: osm.landmark,
        placeKind: osm.placeKind || 'landmark',
        city,
      });
    }
    if (osm.neighborhood && !seenNeighborhoods.has(osm.neighborhood)) {
      seenNeighborhoods.add(osm.neighborhood);
      neighborhoods.push({
        name: osm.neighborhood,
        city,
      });
    }
  }

  return {
    hasOsm,
    landmarks,
    neighborhoods,
    maxDistanceKm: Number(trip?.maxDistanceFromHomeKm || trip?.medianDistanceFromHomeKm || 0) || 0,
  };
}

function buildOsmSpecificQuestion(geo, destination) {
  const topLandmark = geo.landmarks[0];
  if (topLandmark) {
    const where =
      topLandmark.city && topLandmark.city !== topLandmark.name
        ? ` near ${topLandmark.city}`
        : '';
    switch (topLandmark.placeKind) {
      case 'national_park':
      case 'park':
        return `Spending time around ${topLandmark.name}${where} — what trail, view, or quiet stretch made you stop and take it in?`;
      case 'coastal':
        return `Down by the water around ${topLandmark.name}${where} — what moment or sound from that stretch still lingers?`;
      case 'mountain':
        return `Out around ${topLandmark.name}${where} — what view or shift in the weather stood out most?`;
      case 'historic':
        return `Visiting ${topLandmark.name}${where} — what detail or story from that place surprised you most?`;
      default:
        return `Stopping by ${topLandmark.name}${where} — what small detail caught your eye that photos couldn't quite hold?`;
    }
  }

  const topHood = geo.neighborhoods[0];
  if (topHood) {
    const cityPart = topHood.city && topHood.city !== topHood.name ? ` in ${topHood.city}` : '';
    return `Wandering through ${topHood.name}${cityPart} — what street corner, meal, or local rhythm stands out in memory?`;
  }

  if (geo.maxDistanceKm >= 800) {
    const dist = Math.round(geo.maxDistanceKm).toLocaleString();
    return `More than ${dist} km from home in ${destination} — what felt most different from your everyday rhythm?`;
  }

  return null;
}

/**
 * Generate 3-4 instant, zero-download heuristic reflection questions tailored to
 * a specific trip's local geo data (stops, duration, distance, photo density,
 * date span) and any enriched OpenStreetMap landmarks or neighborhoods.
 */
export function generateHeuristicQuestions(trip, osmCache = null) {
  if (!trip) {
    return [
      'What moment from this trip still feels clearest in your memory?',
      'What small detail or conversation did not make it into any photo?',
      'If you returned tomorrow, where would you go first?',
    ];
  }

  const segments = Array.isArray(trip.segments) ? trip.segments : [];
  const nonTransit = segments.filter((s) => s.role !== 'transit_or_brief');
  const activeStops = nonTransit.length > 0 ? nonTransit : segments;

  const destination = trip.destinationLabel || placeName(activeStops[0]) || 'this trip';
  const durationDays = Number(trip.durationDays) || 1;
  const photoCount = Number(trip.awayPhotoCount) || 0;
  const monthYear = formatMonthYear(trip.startDay);
  const geo = extractTripGeoContext(trip, osmCache);

  // Longest / primary stop
  const primaryStop =
    activeStops.find((s) => s.role === 'primary_destination') ||
    [...activeStops].sort(
      (a, b) => (b.observedDays || 0) - (a.observedDays || 0) || (b.photoCount || 0) - (a.photoCount || 0)
    )[0] ||
    null;
  const primaryPlace = placeName(primaryStop) || destination;

  // Distinct named stops in chronological order
  const distinctStops = [];
  const seenPlaces = new Set();
  for (const seg of activeStops) {
    const name = placeName(seg);
    if (!name || seenPlaces.has(name)) continue;
    seenPlaces.add(name);
    distinctStops.push({ name, seg });
  }

  const questions = [];

  // 1. Longest / primary stop anchor
  if (primaryStop && (primaryStop.observedDays || 0) >= 3) {
    questions.push(
      `You spent ${primaryStop.observedDays} days in ${primaryPlace} — what small daily routine or corner of the place still lingers with you?`
    );
  } else if (monthYear) {
    questions.push(
      `Thinking back to ${primaryPlace} in ${monthYear}, what moment feels most vivid when you close your eyes?`
    );
  } else {
    questions.push(
      `Thinking back to ${primaryPlace}, what moment feels most vivid when you close your eyes?`
    );
  }

  // 2. Multi-stop transition OR single-stop rhythm
  if (distinctStops.length >= 2) {
    const first = distinctStops[0].name;
    const second = distinctStops[1].name;
    questions.push(
      `Moving from ${first} to ${second}, how did the pace or atmosphere of the trip shift?`
    );
  } else if (durationDays >= 5) {
    questions.push(
      `Over ${durationDays} days in ${primaryPlace}, when did you feel yourself truly settle into the rhythm of the place?`
    );
  } else {
    questions.push(
      `For a ${durationDays}-day trip to ${primaryPlace}, what surprised you most about how it unfolded?`
    );
  }

  // 3. Photo-dense day OR busiest stop
  const busiestDay = findBusiestDay(trip);
  if (busiestDay && busiestDay.count >= 3) {
    const dateLabel = formatShortDate(busiestDay.day);
    const where = busiestDay.place ? ` in ${busiestDay.place}` : '';
    questions.push(
      `You took ${busiestDay.count} photos on ${dateLabel}${where} — what was happening right before or after you put the camera down?`
    );
  } else {
    const busiestStop = [...activeStops].sort((a, b) => (b.photoCount || 0) - (a.photoCount || 0))[0];
    if (busiestStop && (busiestStop.photoCount || 0) >= 5 && placeName(busiestStop)) {
      questions.push(
        `Your camera was busiest in ${placeName(busiestStop)} (${busiestStop.photoCount} photos) — what were you trying to hold onto there?`
      );
    } else if (photoCount > 0) {
      questions.push(
        `Looking past your ${photoCount.toLocaleString()} photos from ${destination}, what conversation or detail never made it into a frame?`
      );
    } else {
      questions.push(
        `What conversation or quiet moment from ${destination} never made it into a photo?`
      );
    }
  }

  // 4. OSM landmark / neighborhood / distance takeaway (falls back to multi-stop or sensory detail)
  const osmQuestion = buildOsmSpecificQuestion(geo, destination);
  if (osmQuestion) {
    questions.push(osmQuestion);
  } else if (distinctStops.length >= 3) {
    const stopList = distinctStops.slice(0, 3).map((s) => s.name).join(', ');
    questions.push(
      `Across ${distinctStops.length} stops (${stopList}), which place would you return to first — and why?`
    );
  } else {
    questions.push(
      `What is one sensory detail from ${destination} — a meal, a sound, or the weather — you don't want to forget?`
    );
  }

  return questions;
}

/**
 * Compute photo-density hotspot medoids, stop importance weights
 * (0.55 * photoShare + 0.45 * dayShare), gateway/layover classification,
 * and per-stop EXIF altitude bounds (0 ms offline).
 */
export function computeTripHotspots(trip) {
  const segments = Array.isArray(trip?.segments) ? trip.segments : [];
  if (segments.length === 0) return { core: [], gateways: [] };

  const totalPhotos = Math.max(1, segments.reduce((s, x) => s + (x.photoCount || x.photos?.length || 0), 0));
  const totalDays = Math.max(1, segments.reduce((s, x) => s + (x.observedDays || 1), 0));

  const scored = segments.map((seg, idx) => {
    const photos = Array.isArray(seg.photos) ? seg.photos : [];
    const photoCount = seg.photoCount || photos.length || 0;
    const observedDays = seg.observedDays || 1;
    const photoShare = photoCount / totalPhotos;
    const dayShare = observedDays / totalDays;
    const weight = Number((0.55 * photoShare + 0.45 * dayShare).toFixed(3));
    const isEdge = idx === 0 || idx >= segments.length - 2;
    const isGateway =
      segments.length >= 3 &&
      (seg.role === 'transit_or_brief' || (isEdge && photoShare < 0.08 && observedDays <= 1));

    // Density-weighted 1 km photo medoid (beats burst-skewed or camp-averaged mean)
    const cells = new Map();
    let minAlt = Infinity;
    let maxAlt = -Infinity;
    for (const p of photos) {
      if (typeof p.altitudeM === 'number' && Number.isFinite(p.altitudeM)) {
        if (p.altitudeM < minAlt) minAlt = p.altitudeM;
        if (p.altitudeM > maxAlt) maxAlt = p.altitudeM;
      }
      if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
      const cellKey = `${Math.round(p.lat * 100)}:${Math.round(p.lon * 100)}`;
      let c = cells.get(cellKey);
      if (!c) {
        c = { count: 0, latSum: 0, lonSum: 0, hours: new Set() };
        cells.set(cellKey, c);
      }
      c.count += 1;
      c.latSum += p.lat;
      c.lonSum += p.lon;
      if (p.timestamp && p.timestamp.length >= 13) {
        c.hours.add(p.timestamp.slice(11, 13));
      }
    }

    let bestCell = null;
    let bestScore = -1;
    for (const c of cells.values()) {
      const s = c.count * (1 + 0.5 * c.hours.size);
      if (s > bestScore) {
        bestScore = s;
        bestCell = c;
      }
    }

    const lat = bestCell ? Number((bestCell.latSum / bestCell.count).toFixed(4)) : seg.centroidLat;
    const lon = bestCell ? Number((bestCell.lonSum / bestCell.count).toFixed(4)) : seg.centroidLon;
    const key = typeof lat === 'number' && typeof lon === 'number' ? geocodeCellKey(lat, lon) : '';

    return {
      seg,
      segIdx: idx,
      name: placeName(seg) || 'Stop',
      lat,
      lon,
      key,
      photoCount,
      observedDays,
      photoSharePct: Math.round(photoShare * 100),
      weight,
      isGateway,
      exifMinAltM: Number.isFinite(minAlt) ? minAlt : null,
      exifMaxAltM: Number.isFinite(maxAlt) ? maxAlt : null,
    };
  });

  const nonGateways = scored.filter((s) => !s.isGateway);
  const core = (nonGateways.length > 0 ? nonGateways : scored).sort((a, b) => b.weight - a.weight);
  const gateways = nonGateways.length > 0 ? scored.filter((s) => s.isGateway) : [];
  return { core, gateways };
}

/**
 * Build a concise (~140-token) trip summary suitable for a small on-device LLM.
 */
export function buildTripSummary(trip, osmCache = null) {
  if (!trip) return 'Trip with no details.';
  const { core, gateways } = computeTripHotspots(trip);
  const stops = core.slice(0, 5);
  const geo = extractTripGeoContext(trip, osmCache);

  const dateSpan =
    trip.startDay && trip.endDay && trip.startDay !== trip.endDay
      ? `${trip.startDay} to ${trip.endDay}`
      : trip.startDay || 'unknown dates';

  const lines = [
    `Destination: ${trip.destinationLabel || formatCleanTripTitle(trip) || 'Unknown'}`,
    `Dates: ${dateSpan} (${trip.durationDays || 1} days, ${trip.awayPhotoCount || 0} photos)`,
  ];

  if (stops.length > 0) {
    const primary = stops[0];
    const pCache = osmCache?.get?.(primary.key) || resolveSegmentOsm(primary.seg, osmCache);
    const pElev =
      primary.exifMaxAltM != null
        ? primary.exifMinAltM != null && primary.exifMaxAltM - primary.exifMinAltM >= 300
          ? `, elevation ${primary.exifMinAltM}–${primary.exifMaxAltM}m`
          : `, elevation ${primary.exifMaxAltM}m`
        : typeof pCache?.elevationM === 'number' && pCache.elevationM >= 1500
        ? `, elevation ~${pCache.elevationM}m`
        : '';
    const pLm = pCache?.landmark && !primary.name.toLowerCase().includes(pCache.landmark.toLowerCase())
      ? ` (${pCache.landmark})`
      : '';
    lines.push(`Primary focus: ${primary.name}${pLm} — ${primary.photoSharePct}% of photos across ${primary.observedDays}d${pElev}`);

    const stopParts = stops.map((s) => {
      const cached = osmCache?.get?.(s.key) || resolveSegmentOsm(s.seg, osmCache);
      const elev =
        s.exifMaxAltM != null
          ? ` [${s.exifMinAltM != null && s.exifMaxAltM - s.exifMinAltM >= 300 ? `${s.exifMinAltM}–${s.exifMaxAltM}m` : `${s.exifMaxAltM}m`}]`
          : typeof cached?.elevationM === 'number' && cached.elevationM >= 1500
          ? ` [~${cached.elevationM}m]`
          : '';
      return `${s.name} (${s.observedDays}d, ${s.photoCount} photos)${elev}`;
    });
    lines.push(`Stops: ${stopParts.join(' -> ')}`);
  }

  if (gateways.length > 0) {
    lines.push(`Transit/layovers (ignore in title): ${gateways.map((g) => g.name).join(', ')}`);
  }

  if (geo.landmarks.length > 0) {
    lines.push(`Landmarks/Parks (OSM): ${geo.landmarks.slice(0, 3).map((l) => l.name).join(', ')}`);
  }
  if (geo.neighborhoods.length > 0) {
    lines.push(`Neighborhoods (OSM): ${geo.neighborhoods.slice(0, 3).map((n) => n.name).join(', ')}`);
  }
  if (geo.maxDistanceKm >= 100) {
    lines.push(`Distance from home: ~${Math.round(geo.maxDistanceKm)} km`);
  }

  const busiest = findBusiestDay(trip);
  if (busiest && busiest.count >= 3) {
    lines.push(
      `Busiest photo day: ${busiest.day}${busiest.place ? ` in ${busiest.place}` : ''} (${busiest.count} photos)`
    );
  }

  return lines.join('\n');
}

/**
 * Non-blocking probe of the browser's on-device LLM readiness for the calm init screen.
 * Never triggers a heavy network download on its own unless Chrome Built-in AI is built-in.
 */
export async function probeLocalAiRuntime(env = globalThis.navigator) {
  const spec = selectLocalModel(env);
  try {
    const LM = globalThis.LanguageModel;
    if (LM && typeof LM.availability === 'function') {
      const avail = await LM.availability();
      if (avail === 'available' || avail === 'readily') {
        return {
          ready: true,
          kind: 'chrome-ai',
          label: 'Local LLM ready · Chrome Built-in AI (on-device)',
        };
      }
      if (avail === 'downloadable' || avail === 'downloading' || avail === 'after-download') {
        return {
          ready: false,
          kind: 'chrome-ai',
          label: 'Preparing Chrome Built-in AI on-device…',
        };
      }
    }
  } catch {
    // Fall through to ONNX spec
  }

  return {
    ready: true,
    kind: 'transformers-js',
    label: `Local LLM ready on demand · ${spec.shortName} (${spec.device.toUpperCase()}) + offline geo`,
    spec,
  };
}

/**
 * Auto-select the local ONNX model and execution device for the current hardware.
 */
export function selectLocalModel(env = globalThis.navigator) {
  const ua = String(env?.userAgent || '');
  const deviceMemory = Number(env?.deviceMemory || 0);
  const maxTouchPoints = Number(env?.maxTouchPoints || 0);
  const isMobileOrIos =
    /iPhone|iPad|iPod|Android|Mobile/i.test(ua) ||
    (maxTouchPoints > 1 && /Mac/i.test(ua));
  const isSmallMemory = deviceMemory > 0 && deviceMemory <= 4;

  const useSmall = isMobileOrIos || isSmallMemory;
  const modelId = useSmall ? MODEL_SMALL : MODEL_DESKTOP;
  const shortName = useSmall ? 'Qwen3-0.6B' : 'Qwen3-1.7B';
  const approxSizeLabel = useSmall ? '~400 MB' : '~1.1 GB';
  const device = env?.gpu ? 'webgpu' : 'wasm';

  return {
    modelId,
    shortName,
    approxSizeLabel,
    dtype: 'q4f16',
    device,
  };
}

/**
 * Parse 3-5 clean, concise reflection questions from raw LLM output.
 */
export function parseQuestionLines(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  // Strip Qwen3 <think>...</think> reasoning blocks (closed or unclosed)
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();

  const lines = cleaned.split(/\r?\n/);
  const seen = new Set();
  const questions = [];

  for (const rawLine of lines) {
    let line = rawLine
      .trim()
      .replace(/^(?:[-*•·]+|\d+[.)]|Q\d+[:.)]?)\s*/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();

    if (line.length < 18 || line.length > 220) continue;
    // Skip preamble lines like "Here are 4 reflection questions:"
    if (/^(here are|sure|certainly|below are|reflection questions)/i.test(line) && !line.endsWith('?')) {
      continue;
    }
    if (!line.endsWith('?')) continue;

    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    questions.push(line);
    if (questions.length >= 5) break;
  }

  return questions;
}

const SYSTEM_PROMPT =
  'You write brief, personal, non-generic travel journal reflection questions. ' +
  'Given a trip summary, reply with exactly 4 distinct, thoughtful questions (one per line, no numbering, no intro, no outro). ' +
  'Reference specific places, transitions, durations, or photo-dense days from the trip.';

async function tryChromeBuiltInAi(summary, onProgress) {
  // 1. Modern Chrome Prompt API (`self.LanguageModel`)
  const LM = globalThis.LanguageModel;
  if (LM && typeof LM.availability === 'function' && typeof LM.create === 'function') {
    const avail = await LM.availability();
    if (avail && avail !== 'unavailable' && avail !== 'no') {
      onProgress?.({
        stage: 'chrome-ai',
        progress: null,
        message: 'Generating with Chrome Built-in AI…',
      });
      const session = await LM.create({
        initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }],
        monitor(m) {
          m?.addEventListener?.('downloadprogress', (e) => {
            const pct = typeof e.loaded === 'number' ? Math.round(e.loaded * 100) : null;
            onProgress?.({
              stage: 'download',
              progress: pct,
              message: pct != null ? `Preparing Chrome Built-in AI (${pct}%)…` : 'Preparing Chrome Built-in AI…',
            });
          });
        },
      });
      try {
        const out = await session.prompt(summary);
        const questions = parseQuestionLines(out);
        if (questions.length >= 2) {
          return { questions, source: 'chrome-ai', model: 'Chrome Built-in AI' };
        }
      } finally {
        session.destroy?.();
      }
    }
  }

  // 2. Legacy Chrome Prompt API (`window.ai?.languageModel`)
  const legacy = globalThis.ai?.languageModel;
  if (legacy && typeof legacy.capabilities === 'function' && typeof legacy.create === 'function') {
    const caps = await legacy.capabilities();
    if (caps && caps.available && caps.available !== 'no') {
      onProgress?.({
        stage: 'chrome-ai',
        progress: null,
        message: 'Generating with Chrome Built-in AI…',
      });
      const session = await legacy.create({ systemPrompt: SYSTEM_PROMPT });
      try {
        const out = await session.prompt(summary);
        const questions = parseQuestionLines(out);
        if (questions.length >= 2) {
          return { questions, source: 'chrome-ai', model: 'Chrome Built-in AI' };
        }
      } finally {
        session.destroy?.();
      }
    }
  }

  return null;
}

async function getTransformersPipeline(spec, onProgress) {
  const cacheKey = `${spec.modelId}:${spec.device}:${spec.dtype}`;
  let load = pipelineCache.get(cacheKey);
  if (!load) {
    load = { listeners: new Set(), latest: {
      stage: 'import',
      progress: 0,
      message: `Loading local AI runtime (${spec.shortName}, ${spec.approxSizeLabel})…`,
    } };
    const current = load;
    const report = (progress) => {
      current.latest = progress;
      for (const listener of current.listeners) listener(progress);
    };
    load.promise = import(/* @vite-ignore */ TRANSFORMERS_CDN_URL)
      .then(({ pipeline }) => pipeline('text-generation', spec.modelId, {
        dtype: spec.dtype,
        device: spec.device,
        progress_callback: (info) => {
          if (info?.status === 'progress' && typeof info.progress === 'number') {
            const pct = Math.max(0, Math.min(100, Math.round(info.progress)));
            const file = info.file?.split('/').at(-1) || spec.shortName;
            report({ stage: 'download', progress: pct, message: `Downloading ${file} · ${pct}%` });
          } else if (info?.status === 'initiate' || info?.status === 'loading') {
            report({ stage: 'load', progress: null, message: `Initializing ${spec.shortName} (${spec.device})…` });
          }
        },
      }))
      .then((generator) => {
        current.latest = null;
        return generator;
      })
      .catch((err) => {
        pipelineCache.delete(cacheKey);
        throw err;
      });
    pipelineCache.set(cacheKey, load);
  }

  if (onProgress && load.latest) {
    load.listeners.add(onProgress);
    onProgress(load.latest);
  }
  try {
    return await load.promise;
  } finally {
    load.listeners.delete(onProgress);
  }
}

/**
 * Prefetch and warm the local AI model in parallel with onboarding/scanning.
 * Must be triggered from a user gesture when Chrome Built-in AI needs download.
 */
export async function prefetchLocalModel({ onProgress, allowOnnxDownload = false } = {}) {
  const LM = globalThis.LanguageModel;
  if (LM && typeof LM.availability === 'function' && typeof LM.create === 'function') {
    try {
      const avail = await Promise.race([
        LM.availability(),
        new Promise((resolve) => setTimeout(() => resolve('unavailable'), 1500)),
      ]);
      if (avail && avail !== 'unavailable' && avail !== 'no') {
        if (avail === 'available' || avail === 'readily') {
          onProgress?.({ stage: 'ready', progress: 100, message: 'Chrome Built-in AI ready' });
          return { ready: true, source: 'chrome-ai', model: 'Chrome Built-in AI' };
        }
        onProgress?.({ stage: 'load', progress: null, message: 'Preparing Chrome Built-in AI…' });
        const session = await LM.create({
          monitor(m) {
            m?.addEventListener?.('downloadprogress', (e) => {
              const pct = typeof e.loaded === 'number' ? Math.max(0, Math.min(100, Math.round(e.loaded * 100))) : null;
              onProgress?.({
                stage: 'download',
                progress: pct,
                message: pct != null ? `Downloading Chrome Built-in AI · ${pct}%` : 'Downloading Chrome Built-in AI…',
              });
            });
          },
        });
        session?.destroy?.();
        onProgress?.({ stage: 'ready', progress: 100, message: 'Chrome Built-in AI ready' });
        return { ready: true, source: 'chrome-ai', model: 'Chrome Built-in AI' };
      }
    } catch {
      // Fall through to Transformers.js if allowed
    }
  }

  if (!allowOnnxDownload || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    const msg = typeof navigator !== 'undefined' && navigator.onLine === false
      ? 'Offline — local AI download skipped'
      : 'Local AI model disabled';
    onProgress?.({ stage: 'skipped', progress: null, message: msg });
    return { ready: false, source: 'skipped', model: null };
  }

  const spec = selectLocalModel();
  try {
    await getTransformersPipeline(spec, onProgress);
    onProgress?.({ stage: 'ready', progress: 100, message: `${spec.shortName} ready offline` });
    return { ready: true, source: 'transformers-js', model: spec.shortName };
  } catch {
    onProgress?.({ stage: 'error', progress: null, message: 'Local AI unavailable — using offline geography' });
    return { ready: false, source: 'error', model: null };
  }
}

/**
 * Opt-in local AI reflection question generator.
 *
 * Always falls back cleanly to `generateHeuristicQuestions(trip)` on offline,
 * unsupported devices, or generation errors.
 */
export async function generateLocalAiQuestions(trip, { onProgress, osmCache = null, allowOnnxDownload = true } = {}) {
  const summary = buildTripSummary(trip, osmCache);

  // 1. Prefer zero-download Chrome Built-in AI when available
  try {
    const chromeResult = await tryChromeBuiltInAi(summary, onProgress);
    if (chromeResult) {
      return chromeResult;
    }
  } catch {
    // Fall through to Transformers.js local model
  }

  if (!allowOnnxDownload || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return {
      questions: generateHeuristicQuestions(trip, osmCache),
      source: 'heuristic',
      model: null,
    };
  }

  // 2. Lazy-load Transformers.js + Qwen3 ONNX
  const spec = selectLocalModel();
  try {
    const generator = await getTransformersPipeline(spec, onProgress);

    onProgress?.({
      stage: 'generate',
      progress: null,
      message: `Writing prompts with ${spec.shortName}…`,
    });

    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `${summary}\n\n/no_think` },
    ];

    const output = await generator(messages, {
      max_new_tokens: 220,
      temperature: 0.7,
      do_sample: true,
      return_full_text: false,
    });

    const first = Array.isArray(output) ? output[0] : output;
    const generated = first?.generated_text;
    const text = Array.isArray(generated)
      ? generated[generated.length - 1]?.content || ''
      : String(generated || '');

    const questions = parseQuestionLines(text);
    if (questions.length >= 2) {
      return {
        questions,
        source: 'transformers-js',
        model: `${spec.shortName} (${spec.device})`,
      };
    }

    throw new Error('Could not parse questions from local model output');
  } catch (err) {
    return {
      questions: generateHeuristicQuestions(trip, osmCache),
      source: 'heuristic-fallback',
      model: null,
      error: err?.message || 'Local AI unavailable',
    };
  }
}

const NARRATIVE_SYSTEM_PROMPT = `You are a quiet editorial assistant helping a traveler draft a short first-person trip narrative from their photo archive and map stops.
Write 1 to 2 concise paragraphs of warm, grounded prose using ONLY the places, dates, landmarks, and traveler notes provided.
Rules:
- Never mention photo counts, kilometer distances, or "concentrated photo output".
- Never invent specific meals, companions, or events not present in the notes; if a detail is missing, keep it understated or leave one short [bracketed] cue.
- Plain paragraphs only. No title, no bullets, no hashtags.`;

export function buildOfflineNarrativeDraft(trip, { osmCache = null, savedNotes = [], grainInfo = null } = {}) {
  const geo = extractTripGeoContext(trip, osmCache);
  const segments = Array.isArray(trip?.segments) ? trip.segments : [];
  const activeStops = segments.filter((s) => s.role !== 'transit_or_brief');
  const stops = activeStops.length > 0 ? activeStops : segments;
  const stopNames = [...new Set(stops.map((s) => placeName(s)).filter(Boolean))];
  const landmarkNames = [...new Set([...geo.landmarks.map((l) => l.name), ...geo.neighborhoods.map((n) => n.name)])].slice(0, 3);

  const scopeLabel =
    grainInfo?.grain === 'day'
      ? `${grainInfo.dayLabel || grainInfo.day} in ${grainInfo.stopLabel || trip?.destinationLabel || 'the trip'}`
      : grainInfo?.grain === 'stop'
      ? grainInfo.label
      : trip?.destinationLabel || 'this journey';

  const dateSpan =
    grainInfo?.grain === 'day'
      ? grainInfo.dayLabel || grainInfo.day
      : trip?.startDay && trip?.endDay && trip.startDay !== trip.endDay
      ? `${formatShortDate(trip.startDay)} to ${formatShortDate(trip.endDay)}`
      : formatShortDate(trip?.startDay) || '';

  const parts = [];
  if (grainInfo?.grain === 'day') {
    const landmarkBit = landmarkNames.length > 0 ? ` around ${landmarkNames[0]}` : '';
    parts.push(
      `On ${scopeLabel}${landmarkBit}, the camera lingered on [what caught your eye first].`,
    );
  } else if (stopNames.length >= 2) {
    const route = stopNames.slice(0, 4).join(', then ');
    const landmarkBit = landmarkNames.length > 0 ? `, passing through ${landmarkNames.join(' and ')}` : '';
    parts.push(
      `${dateSpan ? `From ${dateSpan}, the` : 'The'} route moved through ${route}${landmarkBit}. Each stop carried its own pace — [what shifted between ${stopNames[0]} and ${stopNames[1]}].`,
    );
  } else {
    const place = stopNames[0] || scopeLabel;
    const landmarkBit = landmarkNames.length > 0 ? ` near ${landmarkNames.join(' and ')}` : '';
    parts.push(
      `${dateSpan ? `Between ${dateSpan}, time` : 'Time'} in ${place}${landmarkBit} settled around [the moment or corner you want to remember most].`,
    );
  }

  const userNotes = savedNotes
    .map((n) => (typeof n === 'string' ? n : n?.text || '').trim())
    .filter(Boolean);
  if (userNotes.length > 0) {
    parts.push(userNotes.join(' '));
  }

  return parts.join('\n\n');
}

const AI_SLOP_RE = /\b(sun-kissed|hues of|quiet charm|scent of salt|tapestry|symphony of|nestled in|vibrant wildflowers|nature's resilience|fleeting beauty)\b/i;
const STATS_SPEAK_RE = /\b\d+\s*(photos?|images?|pictures?|km|kilometers?|miles?)\b|photo output|concentrated photo|travel distance/i;

/**
 * Derive a clean, concise editorial display title for a trip without
 * raw coordinates, domestic country prefixes ("United States — "), or "+3" suffixes.
 */
export function formatCleanTripTitle(trip) {
  if (!trip) return 'Journey';
  const segments = Array.isArray(trip.segments) ? trip.segments : [];
  const active = segments.filter((s) => s.role !== 'transit_or_brief');
  const pool = active.length > 0 ? active : segments;

  const cleanStop = (s) =>
    String(s || '')
      .trim()
      .replace(/-shi$/i, '')
      .replace(/\s+/g, ' ');
  const isRawCoord = (s) => /[°]|^-?\d+\.\d+/.test(s);

  const ranked = [...pool]
    .sort((a, b) => (b.observedDays || 0) - (a.observedDays || 0) || (b.photoCount || 0) - (a.photoCount || 0))
    .map((seg) => ({
      short: cleanStop(seg.place?.shortLabel),
      label: cleanStop(seg.place?.label),
      country: cleanStop(seg.place?.country),
    }))
    .filter((p) => p.short && !isRawCoord(p.short));

  const seen = new Set();
  const unique = [];
  for (const p of ranked) {
    const k = p.short.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(p);
  }

  const isForeign = Boolean(trip.isInternational);
  const country = unique[0]?.country || (Array.isArray(trip.destinationCountries) ? trip.destinationCountries[0] : '');

  if (unique.length >= 2) {
    const pair = `${unique[0].short} & ${unique[1].short}`;
    if (isForeign && country && !pair.toLowerCase().includes(country.toLowerCase()) && pair.length + country.length + 2 <= 38) {
      return `${pair}, ${country}`;
    }
    return pair;
  }
  if (unique.length === 1) {
    // Strip domestic "United States — " prefix from place.label while preserving "City, ST"
    const stripped = unique[0].label.replace(/^(?:United States|USA)\s*[—-]\s*/i, '');
    if (stripped && !isRawCoord(stripped) && stripped.length <= 38) {
      return stripped;
    }
    if (isForeign && country && !unique[0].short.toLowerCase().includes(country.toLowerCase())) {
      return `${unique[0].short}, ${country}`;
    }
    return unique[0].short;
  }

  const fallback = String(trip.destinationLabel || 'Journey')
    .replace(/^(?:United States|USA)\s*[—-]\s*/i, '')
    .replace(/\s*&\s*-?\d+\.\d+°[NS],\s*-?\d+\.\d+°[EW]/gi, '')
    .replace(/\s*\+\d+$/g, '')
    .trim();
  return fallback || 'Journey';
}

export function screenNarrativeDraft(draft, trip, opts = {}) {
  const cleaned = String(draft || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[#*\-\s]+/gm, '')
    .trim();
  const words = cleaned ? cleaned.split(/\s+/).length : 0;
  const fails =
    !cleaned ||
    words < 18 ||
    words > 120 ||
    STATS_SPEAK_RE.test(cleaned) ||
    AI_SLOP_RE.test(cleaned) ||
    /[°]/.test(cleaned);
  if (fails) {
    return buildOfflineNarrativeDraft(trip, opts);
  }
  return cleaned;
}

/**
 * Synthesize a first-person narrative draft from map stops, photo timeline, OSM places, and saved notes.
 * Uses Chrome Built-in AI when available, with a clean offline geo-narrative fallback and runtime screener.
 */
export async function generateNarrativeDraft(trip, { osmCache = null, savedNotes = [], grainInfo = null } = {}) {
  const summary = buildTripSummary(trip, osmCache);
  const notesBlock = savedNotes
    .map((n) => (typeof n === 'string' ? n : n?.text || '').trim())
    .filter(Boolean)
    .slice(0, 6)
    .join('\n- ');

  const focusLine =
    grainInfo?.grain === 'day'
      ? `Focus grain: single day (${grainInfo.dayLabel || grainInfo.day} in ${grainInfo.stopLabel || ''})`
      : grainInfo?.grain === 'stop'
      ? `Focus grain: single stop (${grainInfo.label})`
      : 'Focus grain: full trip';

  const promptBody = [
    focusLine,
    summary,
    notesBlock ? `Traveler notes:\n- ${notesBlock}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const api = typeof globalThis !== 'undefined' ? globalThis.LanguageModel : null;
    if (api && typeof api.availability === 'function' && typeof api.create === 'function') {
      const avail = await api.availability();
      if (avail && avail !== 'unavailable') {
        const session = await api.create({ systemPrompt: NARRATIVE_SYSTEM_PROMPT });
        try {
          const raw = await session.prompt(promptBody);
          const screened = screenNarrativeDraft(raw, trip, { osmCache, savedNotes, grainInfo });
          return { draft: screened, source: 'chrome-ai', model: 'Chrome Built-in AI' };
        } finally {
          if (typeof session?.destroy === 'function') session.destroy();
        }
      }
    }
  } catch {
    // Fall back cleanly to offline geo-narrative synthesis
  }

  return {
    draft: buildOfflineNarrativeDraft(trip, { osmCache, savedNotes, grainInfo }),
    source: 'offline-geo',
    model: null,
  };
}

const TRIP_SYNTHESIS_PROMPT = `Write a grounded title, two to three short sentences of narrative, and two reflection questions from the trip summary. Use only supplied details. Omit photo counts, distances, imagined events, and placeholder text.
Return the title as "Title: <title>" on its own line, followed by narrative prose, followed by two questions on separate lines ending in question marks. Include a named stop in the title. No headings or numbering otherwise.`;

export function buildTripPreview(trip, osmCache = null) {
  const geo = extractTripGeoContext(trip, osmCache);
  const stops = [...new Set((trip.segments || []).map(placeName))]
    .filter((name) => name && !name.includes('°'));
  const landmarks = [...new Set(geo.landmarks.map((place) => place.name))].slice(0, 2);
  const dates = [trip.startDay, trip.endDay].filter(Boolean).map(formatShortDate);
  const when = dates.length > 1 && dates[0] !== dates[1] ? `${dates[0]} to ${dates[1]}` : dates[0];
  const route = stops.slice(0, 4).join(' → ') || formatCleanTripTitle(trip);
  return [when && `${when} · ${route}.`, landmarks.length && `Mapped landmarks include ${landmarks.join(' and ')}.`]
    .filter(Boolean).join(' ');
}

async function checkChromeAiAvailability(api, timeoutMs = 1500) {
  if (typeof api?.create !== 'function' || typeof api.availability !== 'function') return 'unavailable';
  try {
    return await Promise.race([
      api.availability(),
      new Promise((resolve) => setTimeout(() => resolve('unavailable'), timeoutMs)),
    ]);
  } catch {
    return 'unavailable';
  }
}

export async function generateTripSynthesis(trip, { osmCache, online = true, allowOnnxDownload = false, signal, onProgress } = {}) {
  const opts = { osmCache };
  const fallback = {
    title: formatCleanTripTitle(trip),
    draft: buildTripPreview(trip, osmCache),
    questions: generateHeuristicQuestions(trip, osmCache),
    source: 'offline-geo',
  };
  const summary = buildTripSummary(trip, osmCache);
  const parse = (raw) => {
    const lines = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim().split(/\r?\n/);
    const title = (lines[0]?.match(/^Title:\s*(.+)$/i)?.[1] || '').trim();
    if (title) lines.shift();
    const prose = lines.filter((line) => !line.trim().endsWith('?')).join('\n').trim();
    const draft = screenNarrativeDraft(prose, trip, opts);
    if (draft === buildOfflineNarrativeDraft(trip, opts) || /[\[\]]/.test(draft)) return null;

    const places = (trip.segments || []).map(placeName).filter((name) => name && !name.includes('°'));
    const validTitle = title.length >= 3 && title.length <= 70 && !/[°\[\]]/.test(title) &&
      !STATS_SPEAK_RE.test(title) && !AI_SLOP_RE.test(title) &&
      places.some((place) => title.toLowerCase().includes(place.toLowerCase()));
    const questions = parseQuestionLines(lines.join('\n'));
    return { title: validTitle ? title : fallback.title, draft, questions: questions.length ? questions : fallback.questions };
  };

  const api = globalThis.LanguageModel;
  try {
    if (!signal?.aborted) {
      const availability = await checkChromeAiAvailability(api);
      if (availability === 'available' || availability === 'readily') {
        const session = await api.create({
          initialPrompts: [{ role: 'system', content: TRIP_SYNTHESIS_PROMPT }],
          signal,
        });
        try {
          onProgress?.({ message: 'Writing with Chrome Built-in AI…' });
          const result = parse(await session.prompt(summary, { signal }));
          if (result) return { ...result, source: 'chrome-ai', model: 'Chrome Built-in AI' };
        } finally {
          session.destroy?.();
        }
      }
    }
  } catch {
    // Try the browser's local ONNX runtime when model assets are reachable.
  }

  if (!allowOnnxDownload || !online || signal?.aborted) return fallback;
  const spec = selectLocalModel();
  try {
    const generator = await getTransformersPipeline(spec, onProgress);
    if (signal?.aborted) return fallback;
    onProgress?.({ message: `Writing with ${spec.shortName}…` });
    const output = await generator([
      { role: 'system', content: TRIP_SYNTHESIS_PROMPT },
      { role: 'user', content: `${summary}\n\n/no_think` },
    ], { max_new_tokens: 240, do_sample: false, return_full_text: false });
    const generated = output?.[0]?.generated_text;
    const result = parse(Array.isArray(generated) ? generated.at(-1)?.content : generated);
    if (result) return { ...result, source: 'transformers-js', model: `${spec.shortName} (${spec.device})` };
  } catch {
    // The map and draft remain available when local inference is unavailable.
  }
  return fallback;
}

export function formatCleanSubTripTitle(segment, osmCache = null) {
  const place = segment?.place || null;
  const shortName = place?.shortLabel || place?.label || 'Stop';
  if (!osmCache || typeof segment?.centroidLat !== 'number' || typeof segment?.centroidLon !== 'number') {
    return shortName;
  }
  const key = `${segment.centroidLat.toFixed(2)},${segment.centroidLon.toFixed(2)}`;
  const cached = osmCache.get(key);
  const hood = cached?.neighbourhood || cached?.suburb || cached?.tourism || cached?.natural || null;
  if (hood && /^[\x20-\x7E\u00C0-\u024F]+$/.test(hood) && !shortName.toLowerCase().includes(hood.toLowerCase())) {
    return `${shortName} · ${hood}`;
  }
  return shortName;
}

const SUB_SECTION_SYNTHESIS_PROMPT = `You write concise section titles and quiet travel journal narrations for a single stop or single day within a trip.
Return:
Line 1: Title: <2-5 word grounded title using the place name or local neighborhood>
Line 2: <1-2 plain, grounded sentences describing this stop or day based ONLY on the facts provided>
Rules:
- Never invent people, meals, weather, or events not in the facts.
- Never use raw coordinates, photo-count stats-speak ("concentrated output"), or AI clichés ("tapestry", "unforgettable", "vibrant", "delve").
- Keep it calm, specific, and human.`;

function computeTimeSpanNote(photos = []) {
  const times = photos
    .map((p) => {
      const m = String(p.timestamp || '').match(/[T ](\d{2}:\d{2})/);
      return m ? m[1] : null;
    })
    .filter(Boolean)
    .sort();
  if (times.length < 2) return null;
  const first = times[0];
  const last = times[times.length - 1];
  if (first === last) return null;
  return `${first}–${last}`;
}

export function buildSubSectionSummary(trip, segment, { day = null, dayLabel = null, photos = [], osmCache = null } = {}) {
  const place = segment?.place?.shortLabel || segment?.place?.label || 'Stop';
  const region = segment?.place?.label || place;
  const osmKey =
    typeof segment?.centroidLat === 'number' && typeof segment?.centroidLon === 'number'
      ? `${segment.centroidLat.toFixed(2)},${segment.centroidLon.toFixed(2)}`
      : null;
  const cached = osmKey && osmCache ? osmCache.get(osmKey) : null;
  const localArea = [cached?.neighbourhood, cached?.suburb, cached?.tourism, cached?.natural]
    .filter((v) => v && /^[\x20-\x7E\u00C0-\u024F]+$/.test(v) && !place.toLowerCase().includes(v.toLowerCase()))
    .slice(0, 2);
  const timeSpan = computeTimeSpanNote(photos);
  const lines = [
    `Trip: ${formatCleanTripTitle(trip)} (${trip.startDay} to ${trip.endDay})`,
    `Focus: ${day ? `Single day ${dayLabel || day} (${day})` : `Stop ${segment.startDay} to ${segment.endDay} (${segment.observedDays || 1}d)`}`,
    `Place: ${region}`,
  ];
  if (localArea.length) lines.push(`Local context: ${localArea.join(', ')}`);
  lines.push(`Frames captured: ${photos.length}${timeSpan ? ` (${timeSpan})` : ''}`);
  return lines.join('\n');
}

export function buildSubSectionOfflineDraft(trip, segment, { day = null, dayLabel = null, photos = [], osmCache = null } = {}) {
  const place = segment?.place?.shortLabel || segment?.place?.label || 'this stop';
  const osmKey =
    typeof segment?.centroidLat === 'number' && typeof segment?.centroidLon === 'number'
      ? `${segment.centroidLat.toFixed(2)},${segment.centroidLon.toFixed(2)}`
      : null;
  const cached = osmKey && osmCache ? osmCache.get(osmKey) : null;
  const hood = cached?.neighbourhood || cached?.suburb || cached?.tourism || cached?.natural || null;
  const cleanHood =
    hood && /^[\x20-\x7E\u00C0-\u024F]+$/.test(hood) && !place.toLowerCase().includes(hood.toLowerCase())
      ? hood
      : null;
  const timeSpan = computeTimeSpanNote(photos);
  const where = cleanHood ? `${place}, around ${cleanHood}` : place;
  if (day) {
    const spanPart = timeSpan ? ` between ${timeSpan}` : '';
    return `${dayLabel || day} in ${where}${spanPart}.`;
  }
  const daysNote = segment?.observedDays > 1 ? `${segment.observedDays} days in ${where}` : `A stop in ${where}`;
  return `${daysNote} (${segment.startDay}${segment.endDay && segment.endDay !== segment.startDay ? ` to ${segment.endDay}` : ''}).`;
}

export async function generateSubSectionSynthesis(
  trip,
  segment,
  { day = null, dayLabel = null, photos = [], osmCache = null, online = true, allowOnnxDownload = false, signal, onProgress } = {},
) {
  const place = segment?.place?.shortLabel || segment?.place?.label || 'Stop';
  const fallbackTitle = day ? `${place} · ${dayLabel || day}` : (segment?.place?.label || place);
  const fallback = {
    title: fallbackTitle,
    narration: buildSubSectionOfflineDraft(trip, segment, { day, dayLabel, photos, osmCache }),
    source: 'offline-geo',
  };

  const summary = buildSubSectionSummary(trip, segment, { day, dayLabel, photos, osmCache });
  const parse = (raw) => {
    const lines = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return null;
    const titleMatch = lines[0].match(/^Title:\s*(.+)$/i);
    const titleCandidate = (titleMatch?.[1] || '').replace(/^["']|["']$/g, '').trim();
    if (titleMatch) lines.shift();
    const prose = lines.filter((l) => !l.endsWith('?')).join(' ').trim();
    const validNarration =
      prose.length >= 16 && prose.length <= 280 &&
      !/[°\[\]]/.test(prose) && !STATS_SPEAK_RE.test(prose) && !AI_SLOP_RE.test(prose);
    const validTitle =
      titleCandidate.length >= 3 && titleCandidate.length <= 64 &&
      !/[°\[\]]/.test(titleCandidate) && !STATS_SPEAK_RE.test(titleCandidate) && !AI_SLOP_RE.test(titleCandidate);
    if (!validNarration && !validTitle) return null;
    return {
      title: validTitle ? titleCandidate : fallback.title,
      narration: validNarration ? prose : fallback.narration,
    };
  };

  const api = globalThis.LanguageModel;
  try {
    if (!signal?.aborted) {
      const availability = await checkChromeAiAvailability(api);
      if (availability === 'available' || availability === 'readily') {
        const session = await api.create({
          initialPrompts: [{ role: 'system', content: SUB_SECTION_SYNTHESIS_PROMPT }],
          signal,
        });
        try {
          onProgress?.({ message: `Writing ${dayLabel || place} with Chrome Built-in AI…` });
          const result = parse(await session.prompt(summary, { signal }));
          if (result) return { ...result, source: 'chrome-ai', model: 'Chrome Built-in AI' };
        } finally {
          session.destroy?.();
        }
      }
    }
  } catch {
    // Fall through to ONNX or offline fallback
  }

  if (!allowOnnxDownload || !online || signal?.aborted) return fallback;
  const spec = selectLocalModel();
  try {
    const generator = await getTransformersPipeline(spec, onProgress);
    if (signal?.aborted) return fallback;
    onProgress?.({ message: `Writing ${dayLabel || place} with ${spec.shortName}…` });
    const output = await generator([
      { role: 'system', content: SUB_SECTION_SYNTHESIS_PROMPT },
      { role: 'user', content: `${summary}\n\n/no_think` },
    ], { max_new_tokens: 140, do_sample: false, return_full_text: false });
    const generated = output?.[0]?.generated_text;
    const result = parse(Array.isArray(generated) ? generated.at(-1)?.content : generated);
    if (result) return { ...result, source: 'transformers-js', model: `${spec.shortName} (${spec.device})` };
  } catch {
    // Keep offline fallback
  }
  return fallback;
}

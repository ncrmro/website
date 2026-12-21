/**
 * Minimalist theme engine supporting 4 variants:
 *   - `japanese-glass`: Warm Washi paper, Sumi ink, delicate hairlines, frosted glass header/sheets
 *   - `adaptive`: Perceptual OKLab/OKLCH palette averaged from the focused trip's loaded photos
 *                 (chroma-clamped, WCAG AA >= 4.5:1 safe, smooth 400ms crossfade)
 *   - `swiss-mono`: High-contrast Dieter Rams / Swiss architectural monochrome
 *   - `sumi-dark`: Quiet dark charcoal ink for night reading
 */

const THEME_STORAGE_KEY = 'browser-trip-clustering.theme';
export const VALID_THEMES = ['japanese-glass', 'adaptive', 'swiss-mono', 'sumi-dark'];
const CHROMA_NEUTRAL_FLOOR = 0.018;
const SECTION_HUE_DELTA_MIN_DEG = 40;

let activeTheme = 'japanese-glass';
const tripHueCache = new Map();
const tripProfileCache = new Map();

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function rgbToOklab(r, g, b) {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/**
 * Sample up to 6 loaded <img> elements onto a tiny 32x32 canvas and compute
 * the chroma-weighted mean OKLab color, returning `{ hue, chroma }` or null.
 */
export function extractTripColorFromImages(imgElements) {
  const imgs = (imgElements || []).filter(
    (img) => img && img.complete && img.naturalWidth > 0
  ).slice(0, 6);
  if (imgs.length === 0) return null;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  let aSum = 0;
  let bSum = 0;
  let weightSum = 0;

  for (const img of imgs) {
    try {
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] < 128) continue;
        const lab = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        // Exclude near-black and near-white highlights so sky/shadows don't wash out hue
        if (lab.L < 0.14 || lab.L > 0.92) continue;
        const chroma = Math.hypot(lab.a, lab.b);
        const weight = 0.25 + chroma * 4;
        aSum += lab.a * weight;
        bSum += lab.b * weight;
        weightSum += weight;
      }
    } catch {
      // ignore tainted or unreadable images
    }
  }

  if (weightSum === 0) return null;
  const meanA = aSum / weightSum;
  const meanB = bSum / weightSum;
  const meanChroma = Math.hypot(meanA, meanB);
  if (meanChroma < 0.018) return null; // neutral photo set -> stay calm neutral

  let hue = (Math.atan2(meanB, meanA) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return { hue: Math.round(hue * 10) / 10, chroma: meanChroma };
}

function clearAdaptiveOverrides() {
  const root = document.documentElement.style;
  for (const prop of [
    '--bg',
    '--surface',
    '--surface-2',
    '--glass',
    '--glass-opaque',
    '--text',
    '--muted',
    '--accent',
    '--accent-ink',
    '--hairline',
    '--border',
    '--border-strong',
  ]) {
    root.removeProperty(prop);
  }
}

/**
 * Apply safe WCAG-AA-compliant OKLCH tokens derived from a single trip hue.
 * Locks lightness L and caps chroma within sRGB gamut so contrast stays >= 4.5:1.
 */
export function applyAdaptiveHue(hue) {
  const root = document.documentElement.style;
  if (activeTheme !== 'adaptive' || typeof hue !== 'number') {
    clearAdaptiveOverrides();
    return;
  }
  const h = hue.toFixed(1);
  root.setProperty('--bg', `oklch(96.5% 0.010 ${h})`);
  root.setProperty('--surface', `oklch(93.5% 0.014 ${h})`);
  root.setProperty('--surface-2', `oklch(90.5% 0.018 ${h})`);
  root.setProperty('--glass', `oklch(97% 0.008 ${h} / 0.78)`);
  root.setProperty('--glass-opaque', `oklch(96.5% 0.010 ${h})`);
  root.setProperty('--text', `oklch(21% 0.020 ${h})`);
  root.setProperty('--muted', `oklch(45% 0.020 ${h})`);
  root.setProperty('--accent', `oklch(44% 0.090 ${h})`);
  root.setProperty('--accent-ink', `oklch(98% 0.005 ${h})`);
  root.setProperty('--hairline', `oklch(24% 0.018 ${h} / 0.12)`);
  root.setProperty('--border', `oklch(24% 0.018 ${h} / 0.14)`);
  root.setProperty('--border-strong', `oklch(24% 0.018 ${h} / 0.26)`);
}

function labToLch(L, a, b) {
  const C = Math.hypot(a, b);
  let h = C < 0.001 ? null : (Math.atan2(b, a) * 180) / Math.PI;
  if (h !== null && h < 0) h += 360;
  return [
    Number(L.toFixed(4)),
    Number(C.toFixed(4)),
    h === null ? null : Number(h.toFixed(1)),
  ];
}

function classifyTemperature(hue) {
  if (hue === null || typeof hue !== 'number') return 'neutral';
  if ((hue >= 0 && hue < 110) || hue >= 330) return 'warm';
  if (hue >= 170 && hue <= 290) return 'cool';
  return 'neutral';
}

export function hueDistanceDeg(h1, h2) {
  if (typeof h1 !== 'number' || typeof h2 !== 'number') return 0;
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Deterministically aggregate per-photo worker OKLab payloads into a portable
 * structured color & theme-candidate profile (usable per photo, day, stop, trip,
 * and ncrmro.com post frontmatter).
 */
export function aggregateColorProfile(photoColors, { expectedPhotoCount = null, override = null } = {}) {
  const valid = (photoColors || []).filter((c) => c && Array.isArray(c.meanLab) && c.sampleCount > 0);
  if (valid.length === 0) return null;

  const mergedBins = Array.from({ length: 8 }, (_, id) => ({ id, weight: 0, sumLab: [0, 0, 0] }));
  let meanL = 0;
  let meanA = 0;
  let meanB = 0;

  for (const photo of valid) {
    meanL += photo.meanLab[0];
    meanA += photo.meanLab[1];
    meanB += photo.meanLab[2];
    const photoWeight = (photo.bins || []).reduce((acc, bin) => acc + (bin.weight || 0), 0);
    if (photoWeight <= 0) continue;
    for (const bin of photo.bins || []) {
      const slot = mergedBins[bin.id];
      if (!slot || !bin.weight) continue;
      // Normalize each photo to equal unit weight so resolution/saturation never skews rollup
      const norm = 1 / photoWeight;
      slot.weight += bin.weight * norm;
      slot.sumLab[0] += bin.sumLab[0] * norm;
      slot.sumLab[1] += bin.sumLab[1] * norm;
      slot.sumLab[2] += bin.sumLab[2] * norm;
    }
  }

  meanL /= valid.length;
  meanA /= valid.length;
  meanB /= valid.length;
  const meanOklch = labToLch(meanL, meanA, meanB);

  const totalBinWeight = mergedBins.reduce((acc, b) => acc + b.weight, 0) || 1;
  const palette = mergedBins
    .filter((b) => b.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((b) => {
      const L = b.sumLab[0] / b.weight;
      const a = b.sumLab[1] / b.weight;
      const bb = b.sumLab[2] / b.weight;
      return {
        oklch: labToLch(L, a, bb),
        share: Number((b.weight / totalBinWeight).toFixed(3)),
      };
    });

  // Dominant chromatic swatch (fallback to mean if chromatic)
  const chromaticSwatches = palette.filter((s) => s.oklch[1] >= CHROMA_NEUTRAL_FLOOR && s.oklch[2] !== null);
  const neutral = chromaticSwatches.length === 0 && meanOklch[1] < CHROMA_NEUTRAL_FLOOR;
  const primaryHue = chromaticSwatches[0]?.oklch[2] ?? meanOklch[2];
  const temperature = neutral ? 'neutral' : classifyTemperature(primaryHue);

  const candidates = [];
  for (const swatch of chromaticSwatches.slice(0, 2)) {
    const h = swatch.oklch[2];
    const c = Number(Math.min(0.09, Math.max(0.03, swatch.oklch[1])).toFixed(3));
    const temp = classifyTemperature(h);
    const id = candidates.length === 0 ? (temp === 'cool' ? 'ink' : temp) : (temp === candidates[0].id ? 'accent-2' : temp);
    candidates.push({ id, h, c });
  }
  const chosen = override === 'off' ? null : (candidates[0]?.id || null);

  return {
    v: 1,
    sample: {
      photos: valid.length,
      expected: expectedPhotoCount ?? valid.length,
      method: 'oklab-bins-8',
    },
    mean: {
      oklab: [Number(meanL.toFixed(4)), Number(meanA.toFixed(4)), Number(meanB.toFixed(4))],
      oklch: meanOklch,
    },
    palette,
    temperature,
    neutral,
    candidates,
    chosen,
    override,
  };
}

/**
 * Enforce the visual restraint contract for per-section color:
 * - Returns `{ hue, chroma, inherited }` for `.focus-segment` CSS custom properties.
 * - Section inherits the trip hue unless it differs by > 40° and clears the chroma floor.
 */
export function resolveSectionColorVars(sectionProfile, tripProfile) {
  const tripCand = tripProfile && !tripProfile.neutral ? tripProfile.candidates?.[0] : null;
  const secCand = sectionProfile && !sectionProfile.neutral ? sectionProfile.candidates?.[0] : null;

  if (sectionProfile?.override === 'off') return null;
  if (typeof sectionProfile?.override === 'number') {
    return { hue: sectionProfile.override, chroma: 0.08, inherited: false };
  }
  if (!secCand && !tripCand) return null;
  if (!secCand) {
    return { hue: tripCand.h, chroma: tripCand.c, inherited: true };
  }
  if (!tripCand || hueDistanceDeg(secCand.h, tripCand.h) > SECTION_HUE_DELTA_MIN_DEG) {
    return { hue: secCand.h, chroma: secCand.c, inherited: false };
  }
  return { hue: tripCand.h, chroma: tripCand.c, inherited: true };
}

export function getTripColorProfile(tripKey) {
  return tripProfileCache.get(tripKey) || null;
}

export function setTripColorProfile(tripKey, profile) {
  if (!tripKey || !profile) return;
  tripProfileCache.set(tripKey, profile);
  const h = !profile.neutral ? profile.candidates?.[0]?.h : null;
  if (typeof h === 'number') {
    tripHueCache.set(tripKey, h);
    if (activeTheme === 'adaptive') applyAdaptiveHue(h);
  }
}

export function getSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && VALID_THEMES.includes(saved)) return saved;
  } catch {}
  return 'japanese-glass';
}

export function setTheme(themeName, tripKey = null) {
  activeTheme = VALID_THEMES.includes(themeName) ? themeName : 'japanese-glass';
  document.documentElement.dataset.theme = activeTheme;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
  } catch {}
  if (activeTheme === 'adaptive' && tripKey && tripHueCache.has(tripKey)) {
    applyAdaptiveHue(tripHueCache.get(tripKey));
  } else {
    clearAdaptiveOverrides();
  }
  return activeTheme;
}

export function getActiveTheme() {
  return activeTheme;
}

/**
 * Lock one stable adaptive hue per trip once enough thumbnails have loaded.
 */
export function updateAdaptiveThemeForTrip(tripKey, imgElements) {
  if (!tripKey) return;
  if (!tripHueCache.has(tripKey)) {
    const extracted = extractTripColorFromImages(imgElements);
    if (extracted) {
      tripHueCache.set(tripKey, extracted.hue);
    }
  }
  if (activeTheme === 'adaptive') {
    applyAdaptiveHue(tripHueCache.get(tripKey) ?? null);
  }
}

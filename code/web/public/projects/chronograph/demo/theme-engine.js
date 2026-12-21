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

let activeTheme = 'japanese-glass';
const tripHueCache = new Map();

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
    a: 1.9779984951 * l - 2.428592205 * m + 0.0505937099 * s,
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
 * Locks lightness L so text contrast is always >= 7:1 on bg/surface and >= 4.5:1 on accent.
 */
export function applyAdaptiveHue(hue) {
  const root = document.documentElement.style;
  if (activeTheme !== 'adaptive' || typeof hue !== 'number') {
    clearAdaptiveOverrides();
    return;
  }
  const h = hue.toFixed(1);
  root.setProperty('--bg', `oklch(96.5% 0.012 ${h})`);
  root.setProperty('--surface', `oklch(93.5% 0.016 ${h})`);
  root.setProperty('--surface-2', `oklch(90.5% 0.020 ${h})`);
  root.setProperty('--glass', `oklch(97% 0.010 ${h} / 0.78)`);
  root.setProperty('--text', `oklch(21% 0.022 ${h})`);
  root.setProperty('--muted', `oklch(45% 0.022 ${h})`);
  root.setProperty('--accent', `oklch(44% 0.115 ${h})`);
  root.setProperty('--accent-ink', `oklch(98% 0.005 ${h})`);
  root.setProperty('--hairline', `oklch(24% 0.02 ${h} / 0.12)`);
  root.setProperty('--border', `oklch(24% 0.02 ${h} / 0.14)`);
  root.setProperty('--border-strong', `oklch(24% 0.02 ${h} / 0.26)`);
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

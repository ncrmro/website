/**
 * On-device PII / OCR sensitivity gate (business cards, conference badges,
 * other people's names, emails, phones, and sensitive documents).
 * Runs 100% locally via the browser's native TextDetector API when available.
 */

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RE = /(?:\+?\d{1,2}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/;
const BADGE_OR_CARD_RE = /\b(symposium|attendee|conference|exhibitor|speaker|keynote|business card|direct:|tel:|cell:|mobile:|fax:|ext\.|linkedin\.com|www\.|inc\.|llc|corp\.|director|vice president|manager|engineer|founder|ceo|cto|cfo|passport|driver'?s?\s+license|boarding\s+pass|confirmation\s+#?)\b/i;
const PERSON_NAME_LINE_RE = /^[A-Z][a-z]{1,18}(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]{1,20}$/;
const SENSITIVE_PATH_RE = /(?:^|[\/_\s.-])(nsfw|nude|nudity|salacious|intimate|boudoir|explicit)(?:$|[\/_\s.-])/i;

const piiResultCache = new Map();
const safetyResultCache = new Map();
let textDetectorInstance = undefined;
let faceDetectorInstance = undefined;

function getTextDetector() {
  if (textDetectorInstance !== undefined) return textDetectorInstance;
  if (typeof globalThis.TextDetector === 'function') {
    try {
      textDetectorInstance = new globalThis.TextDetector();
      return textDetectorInstance;
    } catch {}
  }
  textDetectorInstance = null;
  return null;
}

function getFaceDetector() {
  if (faceDetectorInstance !== undefined) return faceDetectorInstance;
  if (typeof globalThis.FaceDetector === 'function') {
    try {
      faceDetectorInstance = new globalThis.FaceDetector({ fastMode: true, maxDetectedFaces: 4 });
      return faceDetectorInstance;
    } catch {}
  }
  faceDetectorInstance = null;
  return null;
}

function isSkinPixel(r, g, b) {
  if (r <= 95 || g <= 40 || b <= 20) return false;
  if (r <= g || r <= b) return false;
  if (Math.max(r, g, b) - Math.min(r, g, b) <= 15) return false;
  if (Math.abs(r - g) <= 15) return false;
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 60 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/**
 * Pure pixel-space skin-exposure heuristic for on-device salacious / nudity auto-hide.
 * Excludes any detected face bounding boxes (normalized 0..1) so close-up portraits
 * are not falsely hidden while bare torso / high exposed skin is caught.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {Array<{x:number,y:number,width:number,height:number}>} [faceBoxes]
 * @returns {{ autoHide: boolean, skinRatio: number, torsoSkinRatio: number, reasons: string[] }}
 */
export function analyzeSkinExposure(rgba, width, height, faceBoxes = []) {
  if (!rgba || !width || !height || rgba.length < width * height * 4) {
    return { autoHide: false, skinRatio: 0, torsoSkinRatio: 0, reasons: [] };
  }

  let totalPixels = 0;
  let skinPixels = 0;
  let torsoPixels = 0;
  let torsoSkinPixels = 0;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const inTorsoY = ny >= 0.28 && ny <= 0.92;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      let insideFace = false;
      for (let f = 0; f < faceBoxes.length; f++) {
        const box = faceBoxes[f];
        if (nx >= box.x && nx <= box.x + box.width && ny >= box.y && ny <= box.y + box.height) {
          insideFace = true;
          break;
        }
      }
      if (insideFace) continue;

      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const a = rgba[idx + 3];
      if (a < 128) continue;

      totalPixels++;
      const skin = isSkinPixel(r, g, b);
      if (skin) skinPixels++;

      if (inTorsoY && nx >= 0.18 && nx <= 0.82) {
        torsoPixels++;
        if (skin) torsoSkinPixels++;
      }
    }
  }

  const skinRatio = totalPixels > 0 ? skinPixels / totalPixels : 0;
  const torsoSkinRatio = torsoPixels > 0 ? torsoSkinPixels / torsoPixels : 0;
  const reasons = [];
  if (torsoSkinRatio >= 0.44) reasons.push('exposed_torso');
  if (skinRatio >= 0.56) reasons.push('high_skin_exposure');

  return {
    autoHide: reasons.length > 0,
    skinRatio: Number(skinRatio.toFixed(3)),
    torsoSkinRatio: Number(torsoSkinRatio.toFixed(3)),
    reasons,
  };
}

/**
 * Inspect a path/filename for explicit sensitive/NSFW naming cues.
 */
export function isSensitivePath(photoPath = '') {
  return SENSITIVE_PATH_RE.test(String(photoPath || ''));
}

/**
 * Inspect OCR text lines for PII, business cards, conference badges, or third-party names.
 * @param {string} rawText
 * @returns {{ hold: boolean, reasons: string[] }}
 */
export function scanTextForPii(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { hold: false, reasons: [] };

  const reasons = [];
  if (EMAIL_RE.test(text)) reasons.push('email');
  if (PHONE_RE.test(text)) reasons.push('phone');
  if (BADGE_OR_CARD_RE.test(text)) reasons.push('badge_or_card');

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const hasNameLine = lines.some((line) => PERSON_NAME_LINE_RE.test(line));
  // Flag capitalized person names when accompanied by card/badge/contact text or multi-line badge layout
  if (hasNameLine && (reasons.length > 0 || lines.length >= 2)) {
    reasons.push('person_name');
  }

  return { hold: reasons.length > 0, reasons };
}

/**
 * Run on-device OCR check on a loaded thumbnail <img> using native TextDetector if supported.
 * Never makes any network calls.
 */
export async function screenImageForPii(imgEl, cacheKey = null) {
  if (cacheKey && piiResultCache.has(cacheKey)) {
    return piiResultCache.get(cacheKey);
  }
  const detector = getTextDetector();
  if (!detector || !imgEl || !imgEl.naturalWidth) {
    return { hold: false, reasons: [], ocrAvailable: Boolean(detector) };
  }
  try {
    const blocks = await detector.detect(imgEl);
    const joined = (blocks || []).map((b) => b.rawValue || '').filter(Boolean).join('\n');
    const verdict = { ...scanTextForPii(joined), ocrAvailable: true };
    if (cacheKey) piiResultCache.set(cacheKey, verdict);
    return verdict;
  } catch {
    return { hold: false, reasons: [], ocrAvailable: true };
  }
}

let safetyCanvas = null;

/**
 * Combined 100% local safety screen for a loaded thumbnail:
 * - Salacious / nudity / sensitive skin exposure or explicit path -> autoHide: true
 * - PII (business cards, conference badges, emails, phone numbers, person names) -> holdPii: true
 * Never makes any network calls.
 */
export async function screenImageSafety(imgEl, cacheKey = null) {
  if (cacheKey && safetyResultCache.has(cacheKey)) {
    return safetyResultCache.get(cacheKey);
  }
  const reasons = [];
  let autoHide = false;
  let skinRatio = 0;
  let torsoSkinRatio = 0;

  if (cacheKey && isSensitivePath(cacheKey)) {
    autoHide = true;
    reasons.push('sensitive_path');
  }

  if (!autoHide && imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0 && typeof document !== 'undefined') {
    try {
      const size = 64;
      if (!safetyCanvas) {
        safetyCanvas = document.createElement('canvas');
        safetyCanvas.width = size;
        safetyCanvas.height = size;
      }
      const ctx = safetyCanvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(imgEl, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let faceBoxes = [];
        const faceDetector = getFaceDetector();
        if (faceDetector) {
          try {
            const faces = await faceDetector.detect(imgEl);
            const nw = imgEl.naturalWidth || 1;
            const nh = imgEl.naturalHeight || 1;
            faceBoxes = (faces || []).map((f) => ({
              x: Math.max(0, (f.boundingBox?.x || 0) / nw - 0.04),
              y: Math.max(0, (f.boundingBox?.y || 0) / nh - 0.04),
              width: Math.min(1, ((f.boundingBox?.width || 0) / nw) + 0.08),
              height: Math.min(1, ((f.boundingBox?.height || 0) / nh) + 0.08),
            }));
          } catch {}
        }
        const skin = analyzeSkinExposure(data, size, size, faceBoxes);
        skinRatio = skin.skinRatio;
        torsoSkinRatio = skin.torsoSkinRatio;
        if (skin.autoHide) {
          autoHide = true;
          reasons.push(...skin.reasons);
        }
      }
    } catch {
      // Cross-origin or canvas read failure: fail open safely
    }
  }

  let holdPii = false;
  if (!autoHide) {
    const pii = await screenImageForPii(imgEl, cacheKey);
    if (pii?.hold) {
      holdPii = true;
      reasons.push(...(pii.reasons || []));
    }
  }

  const verdict = { autoHide, holdPii, reasons, skinRatio, torsoSkinRatio };
  if (cacheKey) safetyResultCache.set(cacheKey, verdict);
  return verdict;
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
  // Avoid raw non-Latin building/apartment names; prefer clean Latin neighborhood/park context if distinct
  if (hood && /^[\x20-\x7E\u00C0-\u024F]+$/.test(hood) && !shortName.toLowerCase().includes(hood.toLowerCase())) {
    return `${shortName} · ${hood}`;
  }
  return shortName;
}

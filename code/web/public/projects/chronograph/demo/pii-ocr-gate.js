/**
 * On-device PII / OCR sensitivity gate (business cards, conference badges,
 * other people's names, emails, phones, and sensitive documents).
 * Runs 100% locally via the browser's native TextDetector API when available.
 */

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RE = /(?:\+?\d{1,2}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/;
const BADGE_OR_CARD_RE = /\b(symposium|attendee|conference|exhibitor|speaker|keynote|business card|direct:|tel:|cell:|mobile:|fax:|ext\.|linkedin\.com|www\.|inc\.|llc|corp\.|director|vice president|manager|engineer|founder|ceo|cto|cfo|passport|driver'?s?\s+license|boarding\s+pass|confirmation\s+#?)\b/i;
const PERSON_NAME_LINE_RE = /^[A-Z][a-z]{1,18}(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]{1,20}$/;

const piiResultCache = new Map();
let textDetectorInstance = undefined;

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

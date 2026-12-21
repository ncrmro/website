/**
 * Self-contained, zero-dependency EXIF parser for JPEG, WebP, and TIFF images,
 * PNG images (eXIf chunk), and HEIC/HEIF/AVIF images (ISOBMFF Exif item via an
 * in-repo box reader — no demuxer dependency). Extracts DateTimeOriginal (with
 * DateTimeDigitized / DateTime fallbacks) and GPS latitude/longitude. Pure JS —
 * works identically in browsers and Node.
 */

import { isValidCoord, parseDay } from './cluster.js';

const SUPPORTED_EXTS = new Set([
  'jpg',
  'jpeg',
  'jpe',
  'tif',
  'tiff',
  'webp',
  'png',
  'heic',
  'heif',
  'avif',
]);
const KNOWN_UNSUPPORTED_IMAGE_EXTS = new Set([
  'gif',
  'bmp',
  'avif',
  'raw',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'dng',
]);

const FAST_SLICE_BYTES = 65536; // 64 KB covers JPEG EXIF and 99.9% of HEIC meta+Exif items in 1 read
const MAX_PNG_CHUNKS = 8192;
const MAX_PNG_EXIF_BYTES = 8 * 1024 * 1024;

export function classifyFileExtension(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return 'non_image';
  const ext = filename.slice(dot + 1).toLowerCase();
  if (SUPPORTED_EXTS.has(ext)) return 'supported_image';
  if (KNOWN_UNSUPPORTED_IMAGE_EXTS.has(ext)) return 'unsupported_format';
  return 'non_image';
}

function readAscii(view, offset, length) {
  if (offset < 0 || length < 0 || offset + length > view.byteLength) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(offset + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function parseExifTimestamp(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  // Standard EXIF format: "YYYY:MM:DD HH:MM:SS" (also tolerate '-' date separators)
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(trimmed);
  if (!m) return null;
  const dayStr = `${m[1]}-${m[2]}-${m[3]}`;
  if (!parseDay(dayStr)) return null;
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = Number(m[6]);
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return {
    day: dayStr,
    timestamp: `${dayStr}T${m[4]}:${m[5]}:${m[6]}`,
  };
}

function readRational(view, offset, littleEndian) {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return null;
  return num / den;
}

function readIfdString(view, tiffStart, entryOffset, count, littleEndian) {
  if (count <= 0) return null;
  if (count <= 4) {
    return readAscii(view, entryOffset + 8, count);
  }
  const valueOffset = view.getUint32(entryOffset + 8, littleEndian);
  return readAscii(view, tiffStart + valueOffset, count);
}

function readGpsDms(view, tiffStart, entryOffset, count, littleEndian) {
  if (count < 3) return null;
  const valueOffset = view.getUint32(entryOffset + 8, littleEndian);
  const base = tiffStart + valueOffset;
  if (base < tiffStart || base + 24 > view.byteLength) return null;
  const deg = readRational(view, base, littleEndian);
  const min = readRational(view, base + 8, littleEndian);
  const sec = readRational(view, base + 16, littleEndian);
  if (deg === null || min === null || sec === null) return null;
  return deg + min / 60 + sec / 3600;
}

function parseIfdEntries(view, tiffStart, ifdRelOffset, littleEndian, handler) {
  const absOffset = tiffStart + ifdRelOffset;
  if (absOffset < tiffStart || absOffset + 2 > view.byteLength) return;
  const count = view.getUint16(absOffset, littleEndian);
  for (let i = 0; i < count; i++) {
    const entryOffset = absOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const valueCount = view.getUint32(entryOffset + 4, littleEndian);
    handler(tag, type, valueCount, entryOffset);
  }
}

/**
 * Parse a TIFF header starting at `tiffStart` inside `view`.
 */
function parseTiffExif(view, tiffStart) {
  if (tiffStart + 8 > view.byteLength) {
    return { ok: false, reason: 'no_exif' };
  }

  const endian = view.getUint16(tiffStart, false);
  let littleEndian;
  if (endian === 0x4949) {
    littleEndian = true; // "II" Intel
  } else if (endian === 0x4d4d) {
    littleEndian = false; // "MM" Motorola
  } else {
    return { ok: false, reason: 'no_exif' };
  }

  const magic = view.getUint16(tiffStart + 2, littleEndian);
  if (magic !== 0x002a) {
    return { ok: false, reason: 'no_exif' };
  }

  const ifd0Offset = view.getUint32(tiffStart + 4, littleEndian);
  let exifIfdOffset = null;
  let gpsIfdOffset = null;
  let dateTimeIfd0 = null;
  let dateTimeOriginal = null;
  let dateTimeDigitized = null;

  parseIfdEntries(view, tiffStart, ifd0Offset, littleEndian, (tag, type, count, entryOffset) => {
    if (tag === 0x0132 && type === 2) {
      dateTimeIfd0 = readIfdString(view, tiffStart, entryOffset, count, littleEndian);
    } else if (tag === 0x8769) {
      exifIfdOffset = view.getUint32(entryOffset + 8, littleEndian);
    } else if (tag === 0x8825) {
      gpsIfdOffset = view.getUint32(entryOffset + 8, littleEndian);
    }
  });

  if (exifIfdOffset !== null) {
    parseIfdEntries(view, tiffStart, exifIfdOffset, littleEndian, (tag, type, count, entryOffset) => {
      if (tag === 0x9003 && type === 2) {
        dateTimeOriginal = readIfdString(view, tiffStart, entryOffset, count, littleEndian);
      } else if (tag === 0x9004 && type === 2) {
        dateTimeDigitized = readIfdString(view, tiffStart, entryOffset, count, littleEndian);
      }
    });
  }

  let latRef = null;
  let lonRef = null;
  let latVal = null;
  let lonVal = null;
  let altRef = 0;
  let altVal = null;

  if (gpsIfdOffset !== null) {
    parseIfdEntries(view, tiffStart, gpsIfdOffset, littleEndian, (tag, type, count, entryOffset) => {
      if (tag === 0x0001 && type === 2) {
        latRef = readIfdString(view, tiffStart, entryOffset, count, littleEndian);
      } else if (tag === 0x0002 && type === 5) {
        latVal = readGpsDms(view, tiffStart, entryOffset, count, littleEndian);
      } else if (tag === 0x0003 && type === 2) {
        lonRef = readIfdString(view, tiffStart, entryOffset, count, littleEndian);
      } else if (tag === 0x0004 && type === 5) {
        lonVal = readGpsDms(view, tiffStart, entryOffset, count, littleEndian);
      } else if (tag === 0x0005 && (type === 1 || type === 3)) {
        altRef = view.getUint8(entryOffset + 8);
      } else if (tag === 0x0006 && type === 5 && count >= 1) {
        const valOff = view.getUint32(entryOffset + 8, littleEndian);
        const abs = tiffStart + valOff;
        if (abs >= tiffStart && abs + 8 <= view.byteLength) {
          altVal = readRational(view, abs, littleEndian);
        }
      }
    });
  }

  const parsedTime =
    parseExifTimestamp(dateTimeOriginal) ||
    parseExifTimestamp(dateTimeDigitized) ||
    parseExifTimestamp(dateTimeIfd0);

  if (latVal === null || lonVal === null) {
    return {
      ok: false,
      reason: parsedTime ? 'no_gps' : 'no_gps_or_timestamp',
    };
  }

  if (!parsedTime) {
    return { ok: false, reason: 'no_timestamp' };
  }

  const latSign = latRef && latRef.trim().toUpperCase().startsWith('S') ? -1 : 1;
  const lonSign = lonRef && lonRef.trim().toUpperCase().startsWith('W') ? -1 : 1;
  const lat = Math.round(latVal * latSign * 1e6) / 1e6;
  const lon = Math.round(lonVal * lonSign * 1e6) / 1e6;

  if (!isValidCoord(lat, lon)) {
    return { ok: false, reason: 'invalid_gps' };
  }

  let altitudeM = null;
  if (typeof altVal === 'number' && Number.isFinite(altVal)) {
    const signedAlt = altRef === 1 ? -altVal : altVal;
    if (signedAlt >= -500 && signedAlt <= 9000) {
      altitudeM = Math.round(signedAlt);
    }
  }

  return {
    ok: true,
    timestamp: parsedTime.timestamp,
    day: parsedTime.day,
    lat,
    lon,
    ...(altitudeM !== null ? { altitudeM } : {}),
  };
}

/**
 * Locate the TIFF payload inside a JPEG, WebP, or raw TIFF buffer.
 * Returns `{ tiffStart, truncated? }`.
 */
function findTiffOffset(view) {
  const len = view.byteLength;
  if (len < 12) return { tiffStart: -1, format: 'unknown' };

  // Raw TIFF ("II\x2A\x00" or "MM\x00\x2A")
  const b0 = view.getUint16(0, false);
  if (
    (b0 === 0x4949 && view.getUint16(2, true) === 0x002a) ||
    (b0 === 0x4d4d && view.getUint16(2, false) === 0x002a)
  ) {
    return { tiffStart: 0, format: 'tiff' };
  }

  // JPEG (0xFFD8)
  if (b0 === 0xffd8) {
    let offset = 2;
    while (offset + 4 <= len) {
      if (view.getUint8(offset) !== 0xff) {
        return { tiffStart: -1, format: 'jpeg' };
      }
      // Skip fill 0xFF bytes
      while (offset < len && view.getUint8(offset) === 0xff) {
        offset += 1;
      }
      if (offset >= len) return { tiffStart: -1, format: 'jpeg', truncated: true };

      const marker = view.getUint8(offset);
      offset += 1;

      // Start of Scan (0xDA) or End of Image (0xD9) -> no EXIF before image data
      if (marker === 0xda || marker === 0xd9) {
        return { tiffStart: -1, format: 'jpeg' };
      }
      // Standalone markers without length
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }

      if (offset + 2 > len) return { tiffStart: -1, format: 'jpeg', truncated: true };
      const segLen = view.getUint16(offset, false);
      if (segLen < 2) return { tiffStart: -1, format: 'jpeg' };

      if (offset + segLen > len) {
        return { tiffStart: -1, format: 'jpeg', truncated: true };
      }

      // APP1 (0xE1) starting with "Exif\0\0"
      if (marker === 0xe1 && segLen >= 8) {
        const header = readAscii(view, offset + 2, 6);
        if (
          header === 'Exif' &&
          view.getUint8(offset + 6) === 0x00 &&
          view.getUint8(offset + 7) === 0x00
        ) {
          return { tiffStart: offset + 8, format: 'jpeg' };
        }
      }

      offset += segLen;
    }
    return { tiffStart: -1, format: 'jpeg', truncated: offset >= len };
  }

  // WebP ("RIFF" .... "WEBP")
  if (readAscii(view, 0, 4) === 'RIFF' && readAscii(view, 8, 4) === 'WEBP') {
    let offset = 12;
    while (offset + 8 <= len) {
      const chunkId = readAscii(view, offset, 4);
      const chunkSize = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      if (chunkId === 'EXIF') {
        if (dataStart + chunkSize > len) {
          return { tiffStart: -1, format: 'webp', truncated: true };
        }
        // WebP EXIF chunk may optionally begin with "Exif\0\0"
        if (readAscii(view, dataStart, 4) === 'Exif') {
          return { tiffStart: dataStart + 6, format: 'webp' };
        }
        return { tiffStart: dataStart, format: 'webp' };
      }
      offset = dataStart + chunkSize + (chunkSize % 2);
    }
    return { tiffStart: -1, format: 'webp', truncated: offset >= len };
  }

  return { tiffStart: -1, format: 'unknown' };
}

// --------------------------------------------------------------------------
// ISOBMFF (HEIC/HEIF/AVIF) Exif item location
//
// ISO 14496-12 box structure: a `meta` FullBox holds `iinf` (item infos, one
// `infe` entry per item, identifying the `Exif` item) and `iloc` (item
// location: base/extent offsets). The Exif item payload begins with a 4-byte
// `exif_tiff_header_offset`, then the TIFF header. On real iPhone files the
// `meta` box often sits AFTER the huge `mdat`, so `extractExifFromFile` walks
// top-level box headers on demand instead of assuming everything fits in the
// fast slice.
// --------------------------------------------------------------------------

const MAX_META_BOX_BYTES = 4 * 1024 * 1024; // corrupt-file guard
const MAX_EXIF_ITEM_BYTES = 8 * 1024 * 1024;

function boxHeader(view, offset) {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const rawSize = view.getUint32(offset, false);
  let size = rawSize;
  const type = readAscii(view, offset + 4, 4);
  let headerSize = 8;
  if (size === 1) {
    // 64-bit largesize
    if (offset + 16 > view.byteLength) return null;
    const hi = view.getUint32(offset + 8, false);
    const lo = view.getUint32(offset + 12, false);
    size = hi * 4294967296 + lo;
    headerSize = 16;
  } else if (size === 0) {
    size = view.byteLength - offset; // extends to end of buffer
  }
  if (size < headerSize) return null;
  return { rawSize, size, type, headerSize, dataStart: offset + headerSize, dataEnd: offset + size };
}

function walkBoxes(view, start, end, cb) {
  let offset = start;
  while (offset + 8 <= end) {
    const h = boxHeader(view, offset);
    if (!h || h.dataEnd > end) break;
    cb(h);
    if (h.size <= 0) break;
    offset += h.size;
  }
}

function readUintBE(view, offset, size) {
  let value = 0;
  for (let i = 0; i < size; i += 1) {
    value = value * 256 + view.getUint8(offset + i);
  }
  return value;
}

function isTiffHeader(view, offset) {
  if (offset < 0 || offset + 4 > view.byteLength) return false;
  const b0 = view.getUint16(offset, false);
  return (
    (b0 === 0x4949 && view.getUint16(offset + 2, true) === 0x002a) ||
    (b0 === 0x4d4d && view.getUint16(offset + 2, false) === 0x002a)
  );
}

function findTiffHeaderInItem(view, itemStart, itemLength) {
  if (isTiffHeader(view, itemStart)) return 0;
  if (isTiffHeader(view, itemStart + 4)) return 4;
  const scanEnd = Math.min(itemStart + 64, view.byteLength - 4);
  for (let o = itemStart; o <= scanEnd; o += 1) {
    if (isTiffHeader(view, o)) return o - itemStart;
  }
  return -1;
}

/** Parse one `infe` item-info entry; return item_ID when its type is `Exif`. */
function parseInfe(view, h) {
  const s = h.dataStart;
  if (s + 4 > h.dataEnd) return null;
  const version = view.getUint8(s);
  let o = s + 4;
  if (version >= 2) {
    if (o + 8 > h.dataEnd) return null;
    const itemId = view.getUint16(o, false); // u16 for infe v2 (v3+ would be u32)
    const itemType = readAscii(view, o + 4, 4);
    if (itemType === 'Exif') return itemId;
  }
  return null; // v0/v1 entries carry no item_type; cannot identify reliably
}

/** Parse the `iinf` container; return the item_ID of the `Exif` item. */
function parseIinfForExifItem(view, h) {
  const s = h.dataStart;
  if (s + 4 > h.dataEnd) return null;
  const version = view.getUint8(s);
  let o = s + 4;
  let entryCount;
  if (version === 0) {
    if (o + 2 > h.dataEnd) return null;
    entryCount = view.getUint16(o, false);
    o += 2;
  } else {
    if (o + 4 > h.dataEnd) return null;
    entryCount = view.getUint32(o, false);
    o += 4;
  }
  let exifItemId = null;
  let seen = 0;
  walkBoxes(view, o, h.dataEnd, (bh) => {
    if (seen >= entryCount) return;
    seen += 1;
    if (bh.type === 'infe' && exifItemId === null) {
      exifItemId = parseInfe(view, bh);
    }
  });
  return exifItemId;
}

/** Parse the `iloc` entry for `wantedId` into an absolute-file extent plan. */
function parseIlocEntry(view, h, wantedId) {
  const s = h.dataStart;
  if (s + 6 > h.dataEnd) return null;
  const version = view.getUint8(s);
  const offsetSize = view.getUint8(s + 4) >> 4;
  const lengthSize = view.getUint8(s + 4) & 0x0f;
  const baseOffsetSize = view.getUint8(s + 5) >> 4;
  const indexSize = version >= 1 ? view.getUint8(s + 5) & 0x0f : 0;
  let o = s + 6;
  let itemCount;
  if (version < 2) {
    if (o + 2 > h.dataEnd) return null;
    itemCount = view.getUint16(o, false);
    o += 2;
  } else {
    if (o + 4 > h.dataEnd) return null;
    itemCount = view.getUint32(o, false);
    o += 4;
  }
  for (let i = 0; i < itemCount; i += 1) {
    let itemId;
    if (version < 2) {
      if (o + 2 > h.dataEnd) return null;
      itemId = view.getUint16(o, false);
      o += 2;
    } else {
      if (o + 4 > h.dataEnd) return null;
      itemId = view.getUint32(o, false);
      o += 4;
    }
    let constructionMethod = 0;
    if (version >= 1) {
      if (o + 2 > h.dataEnd) return null;
      constructionMethod = view.getUint16(o, false) & 0x0f;
      o += 2;
    }
    if (o + 2 > h.dataEnd) return null; // data_reference_index
    o += 2;
    let baseOffset = 0;
    if (baseOffsetSize > 0) {
      if (o + baseOffsetSize > h.dataEnd) return null;
      baseOffset = readUintBE(view, o, baseOffsetSize);
      o += baseOffsetSize;
    }
    if (o + 2 > h.dataEnd) return null;
    const extentCount = view.getUint16(o, false);
    o += 2;
    for (let j = 0; j < extentCount; j += 1) {
      if (indexSize > 0) o += indexSize; // extent_index (unused)
      if (o + offsetSize + lengthSize > h.dataEnd) return null;
      const extentOffset = readUintBE(view, o, offsetSize);
      const extentLength = readUintBE(view, o + offsetSize, lengthSize);
      o += offsetSize + lengthSize;
      if (itemId === wantedId) {
        return { constructionMethod, baseOffset, extentOffset, extentLength };
      }
    }
    if (o > h.dataEnd) return null;
  }
  return null;
}

/**
 * Parse the `meta` box contents found in `view` at `metaHeader`.
 * Returns `{ exifItemId, idatDataStart }` or null.
 */
function parseMetaContents(view, metaHeader) {
  const childrenStart = metaHeader.dataStart + 4; // FullBox version+flags
  let exifItemId = null;
  let iloc = null;
  let idatDataStart = null;
  walkBoxes(view, childrenStart, metaHeader.dataEnd, (h) => {
    if (h.type === 'iinf' && exifItemId === null) {
      exifItemId = parseIinfForExifItem(view, h);
    } else if (h.type === 'iloc' && !iloc) {
      iloc = h;
    } else if (h.type === 'idat' && idatDataStart === null) {
      idatDataStart = h.dataStart;
    }
  });
  if (exifItemId === null || !iloc) return null;
  return { exifItemId, iloc, idatDataStart };
}

/**
 * Locate the Exif item extent plan from a buffer that contains (at least) the
 * ftyp + meta boxes. Returns `{ itemStart, itemLength, tiffOffset }` where
 * itemStart is an absolute offset into the FILE (view offsets are file
 * offsets whenever the view starts at file position 0), or null when this is
 * not an ISOBMFF stream, or `{ itemStart: null }` when it is but no readable
 * Exif item exists inside this buffer.
 */
function locateHeicExif(view) {
  const first = boxHeader(view, 0);
  if (!first || first.type !== 'ftyp') return null;
  let metaHeader = null;
  let lastCompleteEnd = 0;
  walkBoxes(view, 0, view.byteLength, (h) => {
    if (h.type === 'meta' && !metaHeader) metaHeader = h;
    if (h.rawSize !== 0) {
      lastCompleteEnd = h.dataEnd;
    }
  });
  if (!metaHeader) return { itemStart: null, lastCompleteEnd };
  const meta = parseMetaContents(view, metaHeader);
  if (!meta) return { itemStart: null, lastCompleteEnd };
  const entry = parseIlocEntry(view, meta.iloc, meta.exifItemId);
  if (!entry || entry.extentLength <= 0 || entry.extentLength > MAX_EXIF_ITEM_BYTES) {
    return { itemStart: null, lastCompleteEnd };
  }
  let itemStart;
  if (entry.constructionMethod === 0) {
    itemStart = entry.baseOffset + entry.extentOffset;
  } else if (entry.constructionMethod === 1) {
    if (meta.idatDataStart === null) return { itemStart: null, lastCompleteEnd };
    itemStart = meta.idatDataStart + entry.baseOffset + entry.extentOffset;
  } else {
    return { itemStart: null, lastCompleteEnd }; // cm=2 (item store) unsupported
  }
  if (itemStart < 0 || itemStart + entry.extentLength > view.byteLength) {
    return {
      itemStart: null,
      lastCompleteEnd,
      extent: { itemStart, itemLength: entry.extentLength },
    };
  }
  const tiffOffset = findTiffHeaderInItem(view, itemStart, entry.extentLength);
  if (tiffOffset < 0) return { itemStart: null, lastCompleteEnd };
  return { itemStart, itemLength: entry.extentLength, tiffOffset, lastCompleteEnd };
}

// --------------------------------------------------------------------------
// PNG eXIf chunk
// --------------------------------------------------------------------------

const PNG_TRUNCATED = -2;
const PNG_NOT_PNG = -3;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPngSignature(view) {
  if (view.byteLength < 8) return false;
  for (let i = 0; i < 8; i += 1) {
    if (view.getUint8(i) !== PNG_SIG[i]) return false;
  }
  return true;
}

function findPngExifOffset(view) {
  if (!isPngSignature(view)) return PNG_NOT_PNG;
  let offset = 8;
  while (offset + 8 <= view.byteLength) {
    const size = view.getUint32(offset, false);
    const type = readAscii(view, offset + 4, 4);
    const dataStart = offset + 8;
    if (type === 'eXIf') {
      if (size <= 0 || dataStart + size > view.byteLength) return PNG_TRUNCATED;
      return dataStart;
    }
    if (type === 'IEND') return -1;
    if (dataStart + size + 4 > view.byteLength) return PNG_TRUNCATED;
    offset = dataStart + size + 4; // skip chunk data + CRC
  }
  return -1; // valid PNG, no eXIf chunk
}

/**
 * Parse EXIF timestamp and GPS coordinates from an ArrayBuffer or Uint8Array.
 */
export function parseExifBuffer(buffer, meta = {}) {
  const view =
    buffer instanceof DataView
      ? buffer
      : ArrayBuffer.isView(buffer)
      ? new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new DataView(buffer);

  const located = findTiffOffset(view);
  let tiffStart;
  if (located.format !== 'unknown') {
    if (located.tiffStart < 0) {
      return {
        ok: false,
        reason: 'no_exif',
        truncated: Boolean(located.truncated),
      };
    }
    tiffStart = located.tiffStart;
  } else {
    // Not JPEG/WebP/TIFF by magic: try PNG (eXIf chunk), then HEIC/HEIF/AVIF
    // (ISOBMFF Exif item located via box parsing).
    const pngStart = findPngExifOffset(view);
    if (pngStart === PNG_TRUNCATED) {
      return { ok: false, reason: 'no_exif', truncated: true };
    }
    if (pngStart === -1) {
      // Valid PNG without an eXIf chunk.
      return { ok: false, reason: 'no_exif' };
    }
    if (pngStart >= 0) {
      tiffStart = pngStart;
    } else {
      const heic = locateHeicExif(view);
      if (!heic) {
        return { ok: false, reason: 'unsupported_format' };
      }
      if (
        heic.itemStart === null ||
        heic.itemStart + (heic.itemLength ?? 0) > view.byteLength
      ) {
        // Exif item lives outside this buffer (e.g. past the fast slice).
        return {
          ok: false,
          reason: 'no_exif',
          truncated: true,
          truncatedExtent: heic.extent ?? null,
        };
      }
      tiffStart = heic.itemStart + heic.tiffOffset;
    }
  }

  const parsed = parseTiffExif(view, tiffStart);
  if (!parsed.ok) return parsed;

  const filename = meta.filename ?? 'photo.jpg';
  const path = meta.path ?? filename;
  return {
    ok: true,
    record: {
      id: meta.id ?? path,
      filename,
      path,
      timestamp: parsed.timestamp,
      day: parsed.day,
      lat: parsed.lat,
      lon: parsed.lon,
      ...(typeof parsed.altitudeM === 'number' ? { altitudeM: parsed.altitudeM } : {}),
    },
  };
}

/**
 * Extract EXIF metadata from a browser `File` object. JPEG/WebP/TIFF read the
 * first 64 KB slice (falling back to the full file when truncated). PNG walks
 * chunk headers without reading `IDAT` payloads. HEIC/HEIF/AVIF locates the
 * Exif item via ISOBMFF boxes — parsing directly from `headView` when already
 * buffered, or walking top-level box headers on demand when `meta` sits after
 * `mdat`.
 */
export async function extractExifFromFile(file, path = file.name) {
  const kind = classifyFileExtension(file.name);
  if (kind !== 'supported_image') {
    return { ok: false, reason: kind };
  }

  const meta = { filename: file.name, path };
  const fastEnd = Math.min(file.size, FAST_SLICE_BYTES);
  const headBuf = await file.slice(0, fastEnd).arrayBuffer();
  const headView = new DataView(headBuf);

  const heicLocated = locateHeicExif(headView);
  if (heicLocated !== null) {
    return extractHeicExifFromFile(file, headView, meta, heicLocated);
  }

  if (isPngSignature(headView)) {
    return extractPngExifFromFile(file, headView, meta);
  }

  let result = parseExifBuffer(headBuf, meta);

  if (!result.ok && result.truncated && file.size > fastEnd) {
    const fullBuf = await file.arrayBuffer();
    result = parseExifBuffer(fullBuf, meta);
  }

  return result;
}

/**
 * PNG chunk-header walker: scans chunks already buffered in `headView`, then
 * walks remaining chunks using 8-byte header slices to skip `IDAT` payloads
 * without reading the whole file. Fetches only the `eXIf` payload if found.
 */
async function extractPngExifFromFile(file, headView, meta) {
  let offset = 8;
  let exifStart = -1;
  let exifSize = 0;
  let inHead = false;
  let chunks = 0;

  while (offset + 8 <= headView.byteLength && chunks < MAX_PNG_CHUNKS) {
    chunks += 1;
    const size = headView.getUint32(offset, false);
    const type = readAscii(headView, offset + 4, 4);
    const dataStart = offset + 8;

    if (type === 'eXIf') {
      if (size <= 0 || size > MAX_PNG_EXIF_BYTES || dataStart + size > file.size) {
        return { ok: false, reason: 'no_exif' };
      }
      exifStart = dataStart;
      exifSize = size;
      inHead = dataStart + size <= headView.byteLength;
      break;
    }
    if (type === 'IEND') {
      return { ok: false, reason: 'no_exif' };
    }

    const nextOffset = dataStart + size + 4;
    if (nextOffset <= offset || nextOffset > file.size) {
      return { ok: false, reason: 'no_exif' };
    }
    offset = nextOffset;
    if (offset > headView.byteLength) {
      break;
    }
  }

  while (exifStart < 0 && offset + 8 <= file.size && chunks < MAX_PNG_CHUNKS) {
    chunks += 1;
    const hdrBuf = await file.slice(offset, offset + 8).arrayBuffer();
    if (hdrBuf.byteLength < 8) break;
    const hv = new DataView(hdrBuf);
    const size = hv.getUint32(0, false);
    const type = readAscii(hv, 4, 4);
    const dataStart = offset + 8;

    if (type === 'eXIf') {
      if (size <= 0 || size > MAX_PNG_EXIF_BYTES || dataStart + size > file.size) {
        return { ok: false, reason: 'no_exif' };
      }
      exifStart = dataStart;
      exifSize = size;
      break;
    }
    if (type === 'IEND') {
      return { ok: false, reason: 'no_exif' };
    }

    const nextOffset = dataStart + size + 4;
    if (nextOffset <= offset || nextOffset > file.size) {
      return { ok: false, reason: 'no_exif' };
    }
    offset = nextOffset;
  }

  if (exifStart < 0) {
    return { ok: false, reason: 'no_exif' };
  }

  let parsed;
  if (inHead) {
    parsed = parseTiffExif(headView, exifStart);
  } else {
    const exifBuf = await file.slice(exifStart, exifStart + exifSize).arrayBuffer();
    parsed = parseTiffExif(new DataView(exifBuf), 0);
  }
  if (!parsed.ok) return parsed;

  const filename = meta.filename ?? 'photo.jpg';
  const recordPath = meta.path ?? filename;
  return {
    ok: true,
    record: {
      id: meta.id ?? recordPath,
      filename,
      path: recordPath,
      timestamp: parsed.timestamp,
      day: parsed.day,
      lat: parsed.lat,
      lon: parsed.lon,
      ...(typeof parsed.altitudeM === 'number' ? { altitudeM: parsed.altitudeM } : {}),
    },
  };
}

/**
 * HEIC/HEIF/AVIF path: reuses `initialLocated` from `extractExifFromFile`,
 * parses directly from `headView` whenever the Exif item is already buffered,
 * and otherwise walks top-level box headers starting from `lastCompleteEnd`.
 */
async function extractHeicExifFromFile(file, headView, meta, initialLocated) {
  let located = initialLocated;

  if (located.itemStart === null && !located.extent) {
    let metaBytes = null;
    let offset = located.lastCompleteEnd ?? 0;
    let guard = 0;
    while (offset + 8 <= file.size && guard < 1024) {
      guard += 1;
      let h;
      if (offset + 16 <= headView.byteLength) {
        const rawSize = headView.getUint32(offset, false);
        if (rawSize === 0) break;
        h = boxHeader(headView, offset);
      } else {
        const headerBytes = await file.slice(offset, offset + 16).arrayBuffer();
        const hv = new DataView(headerBytes);
        h = boxHeader(hv, 0);
      }
      if (!h) break;
      if (h.type === 'meta') {
        if (h.size > MAX_META_BOX_BYTES) return { ok: false, reason: 'no_exif' };
        metaBytes = await file.slice(offset, offset + h.size).arrayBuffer();
        break;
      }
      if (h.size <= 0) break;
      offset += h.size;
    }
    if (!metaBytes) return { ok: false, reason: 'no_exif' };
    const mv = new DataView(metaBytes);
    const mh = boxHeader(mv, 0);
    if (!mh || mh.type !== 'meta') return { ok: false, reason: 'no_exif' };
    const metaContents = parseMetaContents(mv, mh);
    if (!metaContents) return { ok: false, reason: 'no_exif' };
    const entry = parseIlocEntry(mv, metaContents.iloc, metaContents.exifItemId);
    if (!entry || entry.extentLength <= 0 || entry.extentLength > MAX_EXIF_ITEM_BYTES) {
      return { ok: false, reason: 'no_exif' };
    }
    let itemStart;
    if (entry.constructionMethod === 0) {
      itemStart = entry.baseOffset + entry.extentOffset;
    } else if (entry.constructionMethod === 1 && metaContents.idatDataStart !== null) {
      // meta box buffer starts at file offset `offset`, so an idat-relative
      // position converts straight: fileOffset = offset + idatDataStart + rel.
      itemStart =
        offset + metaContents.idatDataStart + entry.baseOffset + entry.extentOffset;
    } else {
      return { ok: false, reason: 'no_exif' };
    }
    located = {
      itemStart,
      itemLength: entry.extentLength,
      tiffOffset: null,
    };
  } else if (located.itemStart === null && located.extent) {
    located = { itemStart: located.extent.itemStart, itemLength: located.extent.itemLength, tiffOffset: null };
  }

  const { itemStart, itemLength } = located;
  if (
    typeof itemStart !== 'number' ||
    !(itemLength > 0) ||
    itemStart < 0 ||
    itemStart + itemLength > file.size
  ) {
    return { ok: false, reason: 'no_exif' };
  }

  let itemView;
  let tiffOffset;
  if (itemStart + itemLength <= headView.byteLength) {
    itemView = new DataView(headView.buffer, headView.byteOffset + itemStart, itemLength);
    tiffOffset =
      typeof located.tiffOffset === 'number'
        ? located.tiffOffset
        : findTiffHeaderInItem(itemView, 0, itemLength);
  } else {
    const itemBuf = await file.slice(itemStart, itemStart + itemLength).arrayBuffer();
    itemView = new DataView(itemBuf);
    tiffOffset = findTiffHeaderInItem(itemView, 0, itemLength);
  }
  if (tiffOffset < 0) return { ok: false, reason: 'no_exif' };

  const parsed = parseTiffExif(itemView, tiffOffset);
  if (!parsed.ok) return parsed;

  const filename = meta.filename ?? 'photo.jpg';
  const recordPath = meta.path ?? filename;
  return {
    ok: true,
    record: {
      id: meta.id ?? recordPath,
      filename,
      path: recordPath,
      timestamp: parsed.timestamp,
      day: parsed.day,
      lat: parsed.lat,
      lon: parsed.lon,
      ...(typeof parsed.altitudeM === 'number' ? { altitudeM: parsed.altitudeM } : {}),
    },
  };
}

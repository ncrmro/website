/**
 * Dedicated Web Worker for off-main-thread image thumbnail decoding.
 *
 * Native-first feature detection (zero UA sniffing):
 *   1. Tries browser-native `createImageBitmap(file)` first for ALL formats,
 *      including `.heic`/`.heif`. On macOS/iOS Safari (and any browser with
 *      native HEIC), this succeeds in hardware (~5–15 ms) and never loads WASM.
 *   2. If native HEIC fails once, caches `nativeHeicSupported = false` for the
 *      worker's lifetime and falls straight through to lazy-loaded `libheif-js`
 *      WASM (`./vendor/libheif-bundle.mjs`), freeing WASM buffers immediately.
 */

const MAX_THUMB_PX = 400;
let libheifPromise = null;
let nativeHeicSupported = null; // null = untested, true/false = cached capability

async function getLibheif() {
  if (!libheifPromise) {
    libheifPromise = import('./vendor/libheif-bundle.mjs').then((mod) => {
      const factory = mod.default || mod;
      return typeof factory === 'function' ? factory() : factory;
    });
  }
  return libheifPromise;
}

function fitDimensions(w, h, maxPx = MAX_THUMB_PX) {
  if (w <= maxPx && h <= maxPx) return { width: w, height: h };
  const scale = maxPx / Math.max(w, h);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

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
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.0505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/**
 * Extract deterministic per-photo OKLab summary + 8 additive bins from the
 * already-decoded oriented thumbnail canvas (zero second decode).
 */
function sampleCanvasOklab(canvas) {
  const sampleSize = 24;
  const sCanvas = new OffscreenCanvas(sampleSize, sampleSize);
  const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;
  sCtx.drawImage(canvas, 0, 0, sampleSize, sampleSize);
  const data = sCtx.getImageData(0, 0, sampleSize, sampleSize).data;

  // Bin 0 = neutral; Bins 1..7 = 7 hue wedges around the OKLab color wheel
  const bins = Array.from({ length: 8 }, (_, id) => ({ id, weight: 0, sumLab: [0, 0, 0] }));
  let sampleCount = 0;
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [L, a, b] = rgbToOklab(data[i], data[i + 1], data[i + 2]);
    if (L < 0.08 || L > 0.96) continue;
    sampleCount += 1;
    sumL += L;
    sumA += a;
    sumB += b;
    const C = Math.hypot(a, b);
    let binId = 0;
    if (C >= 0.022) {
      let h = (Math.atan2(b, a) * 180) / Math.PI;
      if (h < 0) h += 360;
      binId = 1 + (Math.floor((h / 360) * 7) % 7);
    }
    const w = binId === 0 ? 0.5 : 0.5 + C * 4;
    bins[binId].weight += w;
    bins[binId].sumLab[0] += L * w;
    bins[binId].sumLab[1] += a * w;
    bins[binId].sumLab[2] += b * w;
  }

  if (sampleCount === 0) return null;
  return {
    v: 1,
    sampleCount,
    meanLab: [
      Number((sumL / sampleCount).toFixed(4)),
      Number((sumA / sampleCount).toFixed(4)),
      Number((sumB / sampleCount).toFixed(4)),
    ],
    bins: bins
      .filter((b) => b.weight > 0)
      .map((b) => ({
        id: b.id,
        weight: Number(b.weight.toFixed(4)),
        sumLab: b.sumLab.map((v) => Number(v.toFixed(4))),
      })),
  };
}

async function decodeNative(file) {
  const bmp = await createImageBitmap(file);
  try {
    const { width, height } = fitDimensions(bmp.width, bmp.height);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
    const color = sampleCanvasOklab(canvas);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
    return { blob, color };
  } finally {
    bmp.close();
  }
}

async function decodeHeicWasm(file) {
  const libheif = await getLibheif();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  if (!images || images.length === 0) {
    throw new Error('No HEIC image found');
  }
  const image = images[0];
  try {
    const srcW = image.get_width();
    const srcH = image.get_height();
    const srcCanvas = new OffscreenCanvas(srcW, srcH);
    const srcCtx = srcCanvas.getContext('2d');
    const imageData = srcCtx.createImageData(srcW, srcH);
    await new Promise((resolve, reject) => {
      image.display(imageData, (out) => (out ? resolve(out) : reject(new Error('HEIC display failed'))));
    });
    srcCtx.putImageData(imageData, 0, 0);

    const { width, height } = fitDimensions(srcW, srcH);
    const dstCanvas = new OffscreenCanvas(width, height);
    dstCanvas.getContext('2d').drawImage(srcCanvas, 0, 0, width, height);
    const color = sampleCanvasOklab(dstCanvas);
    const blob = await dstCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
    return { blob, color };
  } finally {
    if (typeof image.free === 'function') {
      image.free();
    }
  }
}

self.onmessage = async (event) => {
  const { id, file, path } = event.data;
  try {
    const isHeic = /\.(heic|heif)$/i.test(path || file?.name || '');
    let decoded;

    if (!isHeic || nativeHeicSupported !== false) {
      try {
        decoded = await decodeNative(file);
        if (isHeic) nativeHeicSupported = true;
      } catch {
        if (isHeic) nativeHeicSupported = false;
        decoded = await decodeHeicWasm(file);
      }
    } else {
      decoded = await decodeHeicWasm(file);
    }

    self.postMessage({ id, ok: true, blob: decoded.blob, color: decoded.color || null });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};

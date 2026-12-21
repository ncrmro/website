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

async function decodeNative(file) {
  const bmp = await createImageBitmap(file);
  try {
    const { width, height } = fitDimensions(bmp.width, bmp.height);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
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
    return await dstCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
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
    let blob;

    if (!isHeic || nativeHeicSupported !== false) {
      try {
        blob = await decodeNative(file);
        if (isHeic) nativeHeicSupported = true;
      } catch {
        if (isHeic) nativeHeicSupported = false;
        blob = await decodeHeicWasm(file);
      }
    } else {
      blob = await decodeHeicWasm(file);
    }

    self.postMessage({ id, ok: true, blob });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};

import { readThumbEntry, saveThumbBlob } from './scan-cache.js?v=63';

/**
 * Strictly viewport-driven, off-main-thread, IndexedDB-cached thumbnail decoder.
 *
 * - `rootMargin: '0px'`: ONLY requests/decodes tiles currently visible on screen.
 * - Cancels queued (not-yet-started) tiles immediately when they scroll out of
 *   the viewport so workers always decode what the user is looking at right now.
 * - Lookup order: RAM ObjectURL (0 ms) -> IndexedDB `thumb_cache` (~1–2 ms) ->
 *   4-worker parallel pool (`./thumb-worker.js`, libheif-js WASM / OffscreenCanvas).
 */

const WORKER_COUNT =
  typeof navigator !== 'undefined' && navigator.hardwareConcurrency
    ? Math.min(4, Math.max(2, navigator.hardwareConcurrency - 1))
    : 4;

const thumbUrlCache = new Map();
const thumbColorCache = new Map();
const colorListeners = new Set();
const pendingCallbacks = new Map();

export function getCachedPhotoColor(path) {
  return thumbColorCache.get(path) || null;
}

export function onPhotoColorReady(listener) {
  colorListeners.add(listener);
  return () => colorListeners.delete(listener);
}

function notifyPhotoColor(path, color) {
  if (!path || !color) return;
  thumbColorCache.set(path, color);
  for (const fn of colorListeners) {
    try {
      fn(path, color);
    } catch {}
  }
}
const decodeQueue = [];
const workers = [];
const idleWorkers = [];
const inFlightJobs = new Map();
let nextJobId = 1;
let workersInitialized = false;

function releaseWorker(worker) {
  if (worker && !idleWorkers.includes(worker)) {
    idleWorkers.push(worker);
  }
  pumpQueue();
}

function initWorkerPool() {
  if (workersInitialized) return workers.length > 0;
  workersInitialized = true;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return false;
  }
  try {
    for (let i = 0; i < WORKER_COUNT; i += 1) {
      const w = new Worker(new URL('./thumb-worker.js?v=63', import.meta.url), { type: 'module' });
      w.onmessage = (event) => {
        const { id, ok, blob, color, error } = event.data;
        const job = inFlightJobs.get(id);
        inFlightJobs.delete(id);
        releaseWorker(w);
        if (job) {
          if (ok && blob) {
            job.resolve({ blob, color: color || null });
          } else {
            job.reject(new Error(error || 'Thumbnail decode failed'));
          }
        }
      };
      w.onerror = (err) => {
        for (const [id, job] of inFlightJobs.entries()) {
          if (job.worker === w) {
            inFlightJobs.delete(id);
            job.reject(new Error(err?.message || 'Worker error'));
          }
        }
        releaseWorker(w);
      };
      workers.push(w);
      idleWorkers.push(w);
    }
    return true;
  } catch {
    return false;
  }
}

function finishCallbacks(path, err, url) {
  const cbs = pendingCallbacks.get(path) || [];
  pendingCallbacks.delete(path);
  for (const cb of cbs) cb(err, url);
}

function dispatchToWorker(worker, file, path) {
  return new Promise((resolve, reject) => {
    const id = nextJobId++;
    inFlightJobs.set(id, { worker, resolve, reject });
    worker.postMessage({ id, file, path });
  });
}

async function resolveFileHandle(fileOrHandle, path) {
  if (!fileOrHandle) throw new Error('No file handle');
  if (typeof fileOrHandle.getFile === 'function') {
    return fileOrHandle.getFile();
  }
  if (typeof fileOrHandle.getDirectoryHandle === 'function' && path) {
    // Direct path lookup on a FileSystemDirectoryHandle (zero full-folder walk!)
    const parts = path.split('/').filter(Boolean);
    if (fileOrHandle.name && parts[0] === fileOrHandle.name) {
      parts.shift();
    }
    let dir = fileOrHandle;
    for (let i = 0; i < parts.length - 1; i += 1) {
      dir = await dir.getDirectoryHandle(parts[i]);
    }
    const fh = await dir.getFileHandle(parts[parts.length - 1]);
    return fh.getFile();
  }
  return fileOrHandle;
}

function pumpQueue() {
  if (!initWorkerPool()) return;
  while (idleWorkers.length > 0 && decodeQueue.length > 0) {
    const worker = idleWorkers.pop();
    const job = decodeQueue.shift();
    if (!worker || !job) {
      if (worker) releaseWorker(worker);
      break;
    }
    (async () => {
      let handedToWorker = false;
      try {
        const file = await resolveFileHandle(job.fileOrHandle, job.path);
        handedToWorker = true;
        const { blob, color } = await dispatchToWorker(worker, file, job.path);
        const url = URL.createObjectURL(blob);
        thumbUrlCache.set(job.path, url);
        if (color) notifyPhotoColor(job.path, color);
        saveThumbBlob(job.path, blob, color).catch(() => {});
        finishCallbacks(job.path, null, url);
      } catch (err) {
        if (!handedToWorker) {
          releaseWorker(worker);
        }
        finishCallbacks(job.path, err, null);
      }
    })();
  }
}

export function cancelQueuedThumb(path) {
  const idx = decodeQueue.findIndex((j) => j.path === path);
  if (idx >= 0) {
    decodeQueue.splice(idx, 1);
    pendingCallbacks.delete(path);
    return true;
  }
  return false;
}

export function requestPhotoThumb(path, fileOrHandle, callback) {
  if (thumbUrlCache.has(path)) {
    callback(null, thumbUrlCache.get(path));
    return;
  }
  const existing = pendingCallbacks.get(path);
  if (existing) {
    existing.push(callback);
    return;
  }
  pendingCallbacks.set(path, [callback]);

  readThumbEntry(path)
    .then((cached) => {
      if (!pendingCallbacks.has(path)) return; // cancelled while checking IDB
      if (cached?.blob instanceof Blob) {
        const url = URL.createObjectURL(cached.blob);
        thumbUrlCache.set(path, url);
        if (cached.color) notifyPhotoColor(path, cached.color);
        finishCallbacks(path, null, url);
        return;
      }
      if (!fileOrHandle) {
        finishCallbacks(path, new Error('No file handle'), null);
        return;
      }
      decodeQueue.push({ path, fileOrHandle });
      pumpQueue();
    })
    .catch(() => {
      if (!pendingCallbacks.has(path)) return;
      if (!fileOrHandle) {
        finishCallbacks(path, new Error('No file handle'), null);
        return;
      }
      decodeQueue.push({ path, fileOrHandle });
      pumpQueue();
    });
}

export function clearPhotoThumbCache() {
  for (const url of thumbUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  thumbUrlCache.clear();
  thumbColorCache.clear();
  pendingCallbacks.clear();
  decodeQueue.length = 0;
}

/**
 * Strictly on-screen IntersectionObserver (`rootMargin: '0px'`).
 * Cancels queued tiles if they leave the viewport before decoding starts,
 * and unobserves each tile only after it finishes loading.
 */
export function createMosaicObserver(getFileOrHandle, { onUnavailable } = {}) {
  if (typeof IntersectionObserver === 'undefined') return null;
  return new IntersectionObserver(
    (entries, observer) => {
      for (const entry of entries) {
        const tile = entry.target;
        const photoPath = tile.dataset.photoPath;
        const img = tile.querySelector('img');
        if (!photoPath || !img) continue;

        if (!entry.isIntersecting) {
          if (!img.src && cancelQueuedThumb(photoPath)) {
            tile.classList.remove('mosaic-tile-loading');
          }
          continue;
        }

        if (img.src || tile.classList.contains('mosaic-tile-loaded')) {
          observer.unobserve(tile);
          continue;
        }

        const handle = getFileOrHandle(photoPath);
        tile.classList.add('mosaic-tile-loading');
        requestPhotoThumb(photoPath, handle, (err, url) => {
          tile.classList.remove('mosaic-tile-loading');
          if (err || !url) {
            tile.classList.add('mosaic-tile-unavailable');
            const msg = err?.message || 'Unavailable';
            tile.dataset.thumbError = msg;
            if (msg === 'No file handle' || err?.name === 'NotAllowedError') {
              tile.dataset.thumbNeedsReconnect = '1';
            }
            onUnavailable?.(photoPath, err || new Error(msg));
            observer.unobserve(tile);
            return;
          }
          const markLoaded = () => {
            tile.classList.add('mosaic-tile-loaded');
            delete tile.dataset.thumbError;
            delete tile.dataset.thumbNeedsReconnect;
            observer.unobserve(tile);
          };
          img.onload = markLoaded;
          img.onerror = () => {
            tile.classList.add('mosaic-tile-unavailable');
            tile.dataset.thumbError = 'Image decode failed';
            onUnavailable?.(photoPath, new Error('Image decode failed'));
            observer.unobserve(tile);
          };
          img.src = url;
          if (img.complete && img.naturalWidth > 0) {
            markLoaded();
          }
        });
      }
    },
    { rootMargin: '0px', threshold: 0.01 }
  );
}

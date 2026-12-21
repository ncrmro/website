const DB_NAME = 'browser-trip-clustering';
const DB_VERSION = 5;
const STORE = 'scans';
const FILE_STORE = 'file_cache';
const GEOCODE_STORE = 'geocode_cache';
const THUMB_STORE = 'thumb_cache';
const REFLECTION_STORE = 'reflections';
const LAST_SCAN = 'last';
const IN_PROGRESS_SCAN = 'in_progress';
const FOLDER_HANDLE = 'folder_handle';
const LAST_ATIF_TRACE = 'last_atif_trace';
const LAST_COLD_ATIF_TRACE = 'last_cold_atif_trace';

function openDb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        const fileStore = db.createObjectStore(FILE_STORE, { keyPath: 'key' });
        fileStore.createIndex('by_source', 'sourceLabel', { unique: false });
      }
      if (!db.objectStoreNames.contains(GEOCODE_STORE)) {
        db.createObjectStore(GEOCODE_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(THUMB_STORE)) {
        db.createObjectStore(THUMB_STORE);
      }
      if (!db.objectStoreNames.contains(REFLECTION_STORE)) {
        const refStore = db.createObjectStore(REFLECTION_STORE, { keyPath: 'id' });
        refStore.createIndex('by_trip', 'tripKey', { unique: false });
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
}

async function withDb(stores, mode, operation) {
  const db = await openDb();
  db.onversionchange = () => db.close();

  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(stores, mode);
      let result;
      let hasResult = false;
      const request = operation(transaction, (val) => {
        result = val;
        hasResult = true;
      });
      transaction.oncomplete = () => resolve(hasResult ? result : request?.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export function readScan() {
  return withDb(STORE, 'readonly', (tx) => tx.objectStore(STORE).get(LAST_SCAN));
}

export function readScanProgress() {
  return withDb(STORE, 'readonly', (tx) => tx.objectStore(STORE).get(IN_PROGRESS_SCAN));
}

export async function saveScan({ records, sourceLabel, scanMeta }) {
  const locations = records.map(({ path, filename, day, timestamp, lat, lon }) => ({
    path: path ?? null,
    filename: filename ?? null,
    day,
    timestamp: timestamp ?? null,
    lat,
    lon,
  }));
  const savedAt = Date.now();
  await withDb(STORE, 'readwrite', (tx) => {
    const store = tx.objectStore(STORE);
    store.put({ records: locations, sourceLabel, scanMeta, savedAt }, LAST_SCAN);
    store.delete(IN_PROGRESS_SCAN);
  });
  return savedAt;
}

export function clearScanProgress() {
  return withDb(STORE, 'readwrite', (tx) => tx.objectStore(STORE).delete(IN_PROGRESS_SCAN));
}

export function deleteScan() {
  return withDb([STORE, FILE_STORE, THUMB_STORE], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE);
    store.delete(LAST_SCAN);
    store.delete(IN_PROGRESS_SCAN);
    store.delete(FOLDER_HANDLE);
    tx.objectStore(FILE_STORE).clear();
    tx.objectStore(THUMB_STORE).clear();
  });
}

export async function readThumbEntry(path) {
  const raw = await withDb(THUMB_STORE, 'readonly', (tx) => tx.objectStore(THUMB_STORE).get(path));
  if (!raw) return null;
  if (raw instanceof Blob) return { blob: raw, color: null };
  if (raw.blob instanceof Blob) return { blob: raw.blob, color: raw.color || null };
  return null;
}

export async function readThumbBlob(path) {
  const entry = await readThumbEntry(path);
  return entry?.blob || null;
}

export function saveThumbBlob(path, blob, color = null) {
  const payload = color ? { blob, color, savedAt: Date.now() } : blob;
  return withDb(THUMB_STORE, 'readwrite', (tx) => tx.objectStore(THUMB_STORE).put(payload, path));
}

export function saveReflection(entry) {
  return withDb(REFLECTION_STORE, 'readwrite', (tx) =>
    tx.objectStore(REFLECTION_STORE).put({
      id: entry.id,
      tripKey: entry.tripKey,
      kind: entry.kind, // 'audio' | 'video'
      mimeType: entry.mimeType || '',
      durationSec: entry.durationSec || 0,
      note: entry.note || '',
      blob: entry.blob,
      createdAt: entry.createdAt || Date.now(),
    })
  );
}

export function loadReflectionsForTrip(tripKey) {
  return withDb(REFLECTION_STORE, 'readonly', (tx, setResult) => {
    const req = tx.objectStore(REFLECTION_STORE).index('by_trip').getAll(IDBKeyRange.only(tripKey));
    req.onsuccess = () => {
      const rows = (req.result || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setResult(rows);
    };
    return req;
  });
}

export function deleteReflection(id) {
  return withDb(REFLECTION_STORE, 'readwrite', (tx) => tx.objectStore(REFLECTION_STORE).delete(id));
}

export function loadReflectionCounts() {
  return withDb(REFLECTION_STORE, 'readonly', (tx, setResult) => {
    const counts = new Map();
    const req = tx.objectStore(REFLECTION_STORE).getAll();
    req.onsuccess = () => {
      for (const r of req.result || []) {
        counts.set(r.tripKey, (counts.get(r.tripKey) || 0) + 1);
      }
      setResult(counts);
    };
    return req;
  });
}

export function saveFolderHandle(dirHandle) {
  return withDb(STORE, 'readwrite', (tx) => tx.objectStore(STORE).put(dirHandle, FOLDER_HANDLE));
}

export function readFolderHandle() {
  return withDb(STORE, 'readonly', (tx) => tx.objectStore(STORE).get(FOLDER_HANDLE));
}

export function saveAtifTrace(trajectory, kind = 'latest') {
  const key = kind === 'cold' ? LAST_COLD_ATIF_TRACE : LAST_ATIF_TRACE;
  return withDb(STORE, 'readwrite', (tx) => tx.objectStore(STORE).put(trajectory, key));
}

export function readAtifTrace(kind = 'latest') {
  const key = kind === 'cold' ? LAST_COLD_ATIF_TRACE : LAST_ATIF_TRACE;
  return withDb(STORE, 'readonly', (tx) => tx.objectStore(STORE).get(key));
}

export async function loadPartialScanFromCache(sourceLabel) {
  const map = await loadCachedFiles(sourceLabel);
  if (map.size === 0) return null;
  const records = [];
  const skipReasons = {};
  let skipped = 0;
  for (const entry of map.values()) {
    if (entry.ok && entry.record) {
      records.push(entry.record);
    } else {
      skipped += 1;
      const reason = entry.reason || 'no_exif';
      skipReasons[reason] = (skipReasons[reason] || 0) + 1;
    }
  }
  return {
    records,
    sourceLabel,
    scanMeta: { scanned: map.size, skipped, skipReasons },
  };
}

export async function loadLatestCachedScan(preferredSourceLabel = null) {
  if (preferredSourceLabel) {
    const preferred = await loadPartialScanFromCache(preferredSourceLabel);
    if (preferred && preferred.records.length > 0) return preferred;
  }
  const sourceLabel = await withDb(FILE_STORE, 'readonly', (tx, setResult) => {
    const req = tx.objectStore(FILE_STORE).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      setResult(cursor?.value?.sourceLabel || null);
    };
    return req;
  });
  if (!sourceLabel || sourceLabel === preferredSourceLabel) return null;
  return loadPartialScanFromCache(sourceLabel);
}

export function loadCachedFiles(sourceLabel) {
  return withDb(FILE_STORE, 'readonly', (tx, setResult) => {
    const map = new Map();
    const index = tx.objectStore(FILE_STORE).index('by_source');
    const req = index.getAll(IDBKeyRange.only(sourceLabel));
    req.onsuccess = () => {
      for (const entry of req.result || []) {
        map.set(entry.path, entry);
      }
      setResult(map);
    };
    return req;
  });
}

export function saveScanProgressBatch(sourceLabel, entries, progressMeta) {
  const updatedAt = Date.now();
  return withDb([STORE, FILE_STORE], 'readwrite', (tx) => {
    const fileStore = tx.objectStore(FILE_STORE);
    for (const entry of entries) {
      fileStore.put({
        key: `${sourceLabel}\0${entry.path}`,
        sourceLabel,
        path: entry.path,
        size: entry.size ?? null,
        lastModified: entry.lastModified ?? null,
        ok: Boolean(entry.ok),
        record: entry.ok
          ? {
              path: entry.path,
              filename: entry.record.filename ?? null,
              day: entry.record.day,
              timestamp: entry.record.timestamp ?? null,
              lat: entry.record.lat,
              lon: entry.record.lon,
            }
          : null,
        reason: entry.ok ? null : entry.reason,
      });
    }
    if (progressMeta) {
      tx.objectStore(STORE).put(
        {
          sourceLabel,
          scanned: progressMeta.scanned,
          total: progressMeta.total,
          geotagged: progressMeta.geotagged,
          updatedAt,
        },
        IN_PROGRESS_SCAN
      );
    }
  });
}

export function loadGeocodeCache() {
  return withDb(GEOCODE_STORE, 'readonly', (tx, setResult) => {
    const map = new Map();
    const req = tx.objectStore(GEOCODE_STORE).getAll();
    req.onsuccess = () => {
      for (const entry of req.result || []) {
        map.set(entry.key, entry);
      }
      setResult(map);
    };
    return req;
  });
}

export function saveGeocodeEntry(entry) {
  return withDb(GEOCODE_STORE, 'readwrite', (tx) => {
    tx.objectStore(GEOCODE_STORE).put({
      ...entry,
      key: entry.key,
      name: entry.name ?? null,
      region: entry.region ?? null,
      country: entry.country ?? null,
      enriched: Boolean(entry.enriched),
      savedAt: Date.now(),
    });
  });
}

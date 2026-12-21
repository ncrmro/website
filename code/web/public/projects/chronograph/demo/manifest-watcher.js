/**
 * Opt-in RustFS / static JSON lineage manifest watcher using HTTP ETag / If-None-Match.
 *
 * - Zero network requests unless the user configures a manifest URL and is online
 *   outside Strict offline mode.
 * - Sends `If-None-Match` so unchanged manifests return 304 Not Modified (0 bytes).
 * - Diffs `appVersion`, `recipes`, and per-trip `entries` so the PWA Service Worker
 *   and route-weighted compute DAG (`compute-graph.js`) only re-run changed lineage.
 */

const STORAGE_PREFIX = 'chronograph.manifestWatcher.';

export function diffLineageManifest(prev, next) {
  if (!next || typeof next !== 'object') {
    return { changed: false, appVersionChanged: false, changedRecipes: [], changedTrips: [] };
  }
  const appVersionChanged = Boolean(prev?.appVersion && next.appVersion && prev.appVersion !== next.appVersion);

  const prevRecipes = prev?.recipes || {};
  const nextRecipes = next?.recipes || {};
  const recipeKeys = new Set([...Object.keys(prevRecipes), ...Object.keys(nextRecipes)]);
  const changedRecipes = [];
  for (const k of recipeKeys) {
    if (prevRecipes[k] !== nextRecipes[k]) changedRecipes.push(k);
  }

  const prevEntries = prev?.entries || {};
  const nextEntries = next?.entries || {};
  const tripKeys = new Set([...Object.keys(prevEntries), ...Object.keys(nextEntries)]);
  const changedTrips = [];
  for (const tripKey of tripKeys) {
    const a = prevEntries[tripKey];
    const b = nextEntries[tripKey];
    if (!a || !b || a.inputsHash !== b.inputsHash || a.photoCount !== b.photoCount) {
      changedTrips.push(tripKey);
    }
  }

  const changed = !prev || appVersionChanged || changedRecipes.length > 0 || changedTrips.length > 0;
  return { changed, appVersionChanged, changedRecipes, changedTrips };
}

export function createManifestWatcher({
  getUrl,
  isEnabled = () => true,
  isDevPoll = () => false,
  intervalMs = 15000,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  storage = globalThis.localStorage,
  onDelta = null,
  onStatus = null,
} = {}) {
  let timer = null;
  let inFlight = false;
  let lastEtag = null;
  let lastManifest = null;

  try {
    lastEtag = storage?.getItem(`${STORAGE_PREFIX}etag`) || null;
    const saved = storage?.getItem(`${STORAGE_PREFIX}manifest`);
    if (saved) lastManifest = JSON.parse(saved);
  } catch {}

  function setStatus(msg) {
    if (typeof onStatus === 'function') {
      try {
        onStatus(msg);
      } catch {}
    }
  }

  async function checkNow({ force = false } = {}) {
    const url = String(getUrl?.() || '').trim();
    if (!url) {
      setStatus('Not configured (optional).');
      return { status: 'unconfigured' };
    }
    if (!isEnabled()) {
      setStatus('Paused (offline or Strict offline mode).');
      return { status: 'paused' };
    }
    if (inFlight || typeof fetchImpl !== 'function') {
      return { status: 'busy' };
    }

    inFlight = true;
    try {
      const headers = {};
      if (lastEtag && !force) headers['If-None-Match'] = lastEtag;
      const res = await fetchImpl(url, { method: 'GET', headers, cache: 'no-cache' });
      const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      if (res.status === 304) {
        setStatus(`Up to date (304) · checked ${timeLabel}`);
        return { status: 'not_modified', etag: lastEtag };
      }
      if (!res.ok) {
        setStatus(`Manifest fetch failed (HTTP ${res.status}) · ${timeLabel}`);
        return { status: 'error', httpStatus: res.status };
      }

      const nextManifest = await res.json();
      const etag = res.headers?.get?.('etag') || res.headers?.get?.('last-modified') || null;
      const delta = diffLineageManifest(lastManifest, nextManifest);
      lastEtag = etag;
      lastManifest = nextManifest;
      try {
        if (etag) storage?.setItem(`${STORAGE_PREFIX}etag`, etag);
        storage?.setItem(`${STORAGE_PREFIX}manifest`, JSON.stringify(nextManifest));
      } catch {}

      if (delta.changed) {
        const parts = [];
        if (delta.appVersionChanged) parts.push(`app ${nextManifest.appVersion}`);
        if (delta.changedRecipes.length) parts.push(`recipes: ${delta.changedRecipes.join(', ')}`);
        if (delta.changedTrips.length) parts.push(`${delta.changedTrips.length} trip(s)`);
        setStatus(`Updated (${parts.join(' · ') || 'initial sync'}) · ${timeLabel}`);
        onDelta?.(delta, nextManifest);
        return { status: 'updated', delta, etag, manifest: nextManifest };
      }

      setStatus(`Up to date · checked ${timeLabel}`);
      return { status: 'unchanged', delta, etag, manifest: nextManifest };
    } catch (err) {
      setStatus(`Manifest check error: ${err?.message || 'network failed'}`);
      return { status: 'error', error: String(err?.message || err) };
    } finally {
      inFlight = false;
    }
  }

  function syncTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    const url = String(getUrl?.() || '').trim();
    if (url && isDevPoll() && intervalMs >= 2000) {
      timer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void checkNow();
        }
      }, intervalMs);
    }
  }

  function start() {
    syncTimer();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && String(getUrl?.() || '').trim()) {
          void checkNow();
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (String(getUrl?.() || '').trim()) void checkNow();
      });
    }
    if (String(getUrl?.() || '').trim()) {
      void checkNow();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { checkNow, syncTimer, start, stop };
}

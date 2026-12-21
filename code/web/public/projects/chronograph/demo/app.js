import {
  DEFAULT_OPTIONS,
  clusterPhotos,
  formatCoords,
  geocodeCellKey,
  isValidCoord,
  lookupOfflineLandmark,
  lookupPlace,
} from './cluster.js';
import { classifyFileExtension, extractExifFromFile } from './exif.js';
import {
  collectFocusedTripTargets,
  collectUnmatchedTargets,
  enrichHotspotsWithPublicApis,
  resolvePlacesWithOsm,
} from './geocode.js?v=83';
import {
  buildSubSectionOfflineDraft,
  buildTripPreview,
  buildTripSummary,
  computeTripHotspots,
  formatCleanSubTripTitle,
  formatCleanTripTitle,
  generateHeuristicQuestions,
  generateSubSectionSynthesis,
  generateTripSynthesis,
  prefetchLocalModel,
} from './prompt-suggester.js?v=83';
import {
  clearPhotoThumbCache,
  createMosaicObserver,
  getCachedPhotoColor,
  onPhotoColorReady,
  requestPhotoThumb,
} from './photo-thumbs.js?v=73';
import { createReflectionSection, stableTripKey } from './reflections.js?v=83';
import {
  clearScanProgress,
  deleteScan,
  loadCachedFiles,
  loadGeocodeCache,
  loadLatestCachedScan,
  loadPartialScanFromCache,
  loadReflectionCounts,
  readAtifTrace,
  readFolderHandle,
  readScan,
  readScanProgress,
  saveAtifTrace,
  saveFolderHandle,
  saveScan,
  saveScanProgressBatch,
} from './scan-cache.js?v=63';
import { createAtifRecorder, formatDurationCompact } from './atif-recorder.js?v=56';
import { createComputeGraph } from './compute-graph.js?v=63';
import { evaluatePublishGate } from './semantic-index.js?v=63';
import { createManifestWatcher } from './manifest-watcher.js?v=64';
import { extractTopoPolygons, renderVectorMapCanvas } from './vector-map.js?v=69';
import { createMapLibreController } from './maplibre-map.js?v=81';
import { layoutTiledMosaic } from './tiled-mosaic.js?v=86';
import {
  aggregateColorProfile,
  getSavedTheme,
  getTripColorProfile,
  resolveSectionColorVars,
  setTheme,
  setTripColorProfile,
  updateAdaptiveThemeForTrip,
} from './theme-engine.js?v=63';
import { parseUrlState, serializeUrlState } from './url-state.js?v=49';

const HOME_STORAGE_KEY = 'browser-trip-clustering.home';
const LOCAL_FIRST_STORAGE_KEY = 'browser-trip-clustering.localFirstMode';
const ONBOARDING_CONFIRMED_KEY = 'chronograph.homeConfirmedArchive';
const STORAGE_MIGRATION_KEY = 'chronograph.migrationVersion';
const STORAGE_MIGRATION_VERSION = 83;
const LLM_RECIPE_VERSION = 'v3-hotspots';
const LOCAL_FIRST_DESCRIPTIONS = {
  strict: 'Zero external requests. Uses only the bundled offline 31,857-city gazetteer and local device storage.',
  places: 'Sends only rounded ~1 km stop coordinates to OpenStreetMap Nominatim (cached locally). No model downloads.',
  full: 'Uses OpenStreetMap Nominatim plus opt-in one-time download of a local Qwen3 ONNX model (jsDelivr + Hugging Face).',
};
const HW_CORES = Math.max(4, Number(navigator.hardwareConcurrency) || 8);
const WALK_CONCURRENCY = Math.min(48, Math.max(24, HW_CORES * 3));
const SCAN_CONCURRENCY = Math.min(64, Math.max(32, HW_CORES * 4));
const CHECKPOINT_BATCH_SIZE = 250;
const CHECKPOINT_INTERVAL_MS = 3000;
const LIVE_CLUSTER_INTERVAL_MS = 1800;

const HOME_BASIS_LABELS = {
  manual: 'manually set',
  previous_home: 'previous home / residence',
  rolling_window: 'inferred home',
  wide_window: 'inferred home',
  global_fallback: 'inferred home',
  unknown_home: 'unknown home',
};

const ROLE_LABELS = {
  primary_destination: 'primary destination',
  destination: 'destination',
  transit_or_brief: 'transit / brief',
};

const els = {
  navHomeBase: document.getElementById('nav-home-base'),
  navHomeLabel: document.getElementById('nav-home-label'),
  navHomeSince: document.getElementById('nav-home-since'),
  offlineNotice: document.getElementById('offline-notice'),
  pwaInitScreen: document.getElementById('pwa-init-screen'),
  pwaInitFill: document.getElementById('pwa-init-fill'),
  pwaInitStatus: document.getElementById('pwa-init-status'),
  onboardingCard: document.getElementById('onboarding-card'),
  onboardingDot1: document.getElementById('onboarding-dot-1'),
  onboardingDot2: document.getElementById('onboarding-dot-2'),
  onboardingDismissBtn: document.getElementById('onboarding-dismiss-btn'),
  onboardingStepConnect: document.getElementById('onboarding-step-connect'),
  onboardingPrivacyLine: document.getElementById('onboarding-privacy-line'),
  onboardingPrivacyToggle: document.getElementById('onboarding-privacy-toggle'),
  onboardingPrivacyTray: document.getElementById('onboarding-privacy-tray'),
  onboardingLfDesc: document.getElementById('onboarding-lf-desc'),
  onboardingErrorMsg: document.getElementById('onboarding-error-msg'),
  onboardingOpenSettingsBtn: document.getElementById('onboarding-open-settings-btn'),
  onboardingStepScan: document.getElementById('onboarding-step-scan'),
  onboardingScanTitle: document.getElementById('onboarding-scan-title'),
  onboardingScanStatus: document.getElementById('onboarding-scan-status'),
  onboardingScanPct: document.getElementById('onboarding-scan-pct'),
  onboardingScanFill: document.getElementById('onboarding-scan-fill'),
  onboardingLlmBlock: document.getElementById('onboarding-llm-block'),
  onboardingLlmStatus: document.getElementById('onboarding-llm-status'),
  onboardingLlmPct: document.getElementById('onboarding-llm-pct'),
  onboardingLlmFill: document.getElementById('onboarding-llm-fill'),
  onboardingStepHome: document.getElementById('onboarding-step-home'),
  onboardingHomeTitle: document.getElementById('onboarding-home-title'),
  onboardingHomeSub: document.getElementById('onboarding-home-sub'),
  onboardingHomeAdjust: document.getElementById('onboarding-home-adjust'),
  onboardingUseLocationBtn: document.getElementById('onboarding-use-location-btn'),
  onboardingOpenHomeSettingsBtn: document.getElementById('onboarding-open-home-settings-btn'),
  onboardingHomeLlmNote: document.getElementById('onboarding-home-llm-note'),
  onboardingHomeLlmStatus: document.getElementById('onboarding-home-llm-status'),
  onboardingHomeConfirmBtn: document.getElementById('onboarding-home-confirm-btn'),
  onboardingHomeAdjustBtn: document.getElementById('onboarding-home-adjust-btn'),
  onboardingHomeSkipBtn: document.getElementById('onboarding-home-skip-btn'),
  emptyConnectBar: document.getElementById('empty-connect-bar'),
  emptyResumeOnboardingBtn: document.getElementById('empty-resume-onboarding-btn'),
  emptyOpenSettingsBtn: document.getElementById('empty-open-settings-btn'),
  settingsLfDesc: document.getElementById('settings-lf-desc'),
  scanActivity: document.getElementById('scan-activity'),
  pipelineProgress: document.getElementById('pipeline-progress'),
  pipelineSidebarProgress: document.getElementById('pipeline-sidebar-progress'),
  pipelineSummary: document.getElementById('pipeline-summary'),
  pipelineExportAtifBtn: document.getElementById('pipeline-export-atif-btn'),
  pipelineHideBtn: document.getElementById('pipeline-hide-btn'),
  pipelineTasks: document.getElementById('pipeline-tasks'),
  pipelineDotLabel: document.getElementById('pipeline-dot-label'),
  pipelineTaskList: document.getElementById('pipeline-task-list'),
  pipelineAnnouncement: document.getElementById('pipeline-announcement'),
  exportAtifBtn: document.getElementById('export-atif-btn'),
  themeSelect: document.getElementById('theme-select'),
  openLibraryBtn: document.getElementById('open-library-btn'),
  scanMap: document.getElementById('scan-map'),
  scanMapVector: document.getElementById('scan-map-vector'),
  scanMapGl: document.getElementById('scan-map-gl'),
  mapModeControls: document.getElementById('map-mode-controls'),
  map3dBtn: document.getElementById('map-3d-btn'),
  scanMapViewport: document.getElementById('scan-map-viewport'),
  tripHeroCaption: document.getElementById('trip-hero-caption'),
  scanMapLocations: document.getElementById('scan-map-locations'),
  scanMapMarkers: document.getElementById('scan-map-markers'),
  sidebarCount: document.getElementById('sidebar-count'),
  navJourneysBtn: document.getElementById('nav-journeys-btn'),
  navJourneysLabel: document.getElementById('nav-journeys-label'),
  sidebarTimelineList: document.getElementById('sidebar-timeline-list'),
  heroOpenBtn: document.getElementById('hero-open-btn'),
  heroReconnectBtn: document.getElementById('hero-reconnect-btn'),
  reconnectToast: document.getElementById('reconnect-toast'),
  reconnectToastText: document.getElementById('reconnect-toast-text'),
  reconnectToastDismiss: document.getElementById('reconnect-toast-dismiss'),
  tripFocus: document.getElementById('trip-focus'),
  fallbackInput: document.getElementById('folder-fallback-input'),
  tripsDrawer: document.getElementById('trips-drawer'),
  closeTripsBtn: document.getElementById('close-trips-btn'),
  tripsSubtitle: document.getElementById('trips-subtitle'),
  filterDistinct: document.getElementById('filter-distinct'),
  filterLongStays: document.getElementById('filter-long-stays'),
  filterAll: document.getElementById('filter-all'),
  tripsListIndex: document.getElementById('trips-list-index'),
  libraryDrawer: document.getElementById('library-drawer'),
  closeLibraryBtn: document.getElementById('close-library-btn'),
  cacheStatus: document.getElementById('cache-status'),
  pickDirBtn: document.getElementById('pick-dir-btn'),
  reconnectFolderBtn: document.getElementById('reconnect-folder-btn'),
  forgetScanBtn: document.getElementById('forget-scan-btn'),
  libraryStats: document.getElementById('library-stats'),
  statHome: document.getElementById('stat-home'),
  statHomeSub: document.getElementById('stat-home-sub'),
  homeStatus: document.getElementById('home-status'),
  useLocationBtn: document.getElementById('use-location-btn'),
  clearHomeBtn: document.getElementById('clear-home-btn'),
  homeForm: document.getElementById('home-form'),
  homeLat: document.getElementById('home-lat'),
  homeLon: document.getElementById('home-lon'),
  homeMap: document.getElementById('home-map'),
  homeMapLocations: document.getElementById('home-map-locations'),
  homeMapMarkers: document.getElementById('home-map-markers'),
  resolveOsmBtn: document.getElementById('resolve-osm-btn'),
  osmStatus: document.getElementById('osm-status'),
  manifestUrlInput: document.getElementById('manifest-url-input'),
  manifestDevPoll: document.getElementById('manifest-dev-poll'),
  manifestCheckBtn: document.getElementById('manifest-check-btn'),
  manifestStatus: document.getElementById('manifest-status'),
  optAwayKm: document.getElementById('opt-away-km'),
  optGapDays: document.getElementById('opt-gap-days'),
  optSegmentKm: document.getElementById('opt-segment-km'),
  optWindowDays: document.getElementById('opt-window-days'),
  optMinHome: document.getElementById('opt-min-home'),
  optGazKm: document.getElementById('opt-gaz-km'),
  resetOptsBtn: document.getElementById('reset-opts-btn'),
  photoLightbox: document.getElementById('photo-lightbox'),
  lightboxImg: document.getElementById('lightbox-img'),
  lightboxVideo: document.getElementById('lightbox-video'),
  lightboxCaption: document.getElementById('lightbox-caption'),
  lightboxClose: document.getElementById('lightbox-close'),
};

const state = {
  gazetteer: [],
  landmarks: [],
  vectorMapRings: null,
  osmCache: new Map(),
  records: [],
  sourceLabel: '',
  scanMeta: null,
  busy: false,
  manualHome: null,
  locationRequest: null,
  mapCells: new Set(),
  pendingMapPoints: [],
  mapBounds: { minLat: Infinity, maxLat: -Infinity, minLon: Infinity, maxLon: -Infinity, count: 0 },
  mapFocusBounds: null,
  reconnectToastDismissed: false,
  tripFilter: 'distinct_trip',
  visibleTrips: [],
  focusedIndex: 0,
  sidebarMode: 'trips',
  sidebarActiveSubKey: null,
  lastClusterResult: null,
  osmResolving: false,
  savedFolderHandle: null,
  savedFolderPerm: 'prompt',
  interruptedProgress: null,
  fileLookup: new Map(),
  liveVideoLookup: new Map(),
  liveVideoUrlCache: new Map(),
  liveVideoMisses: new Set(),
  liveFocusObserver: null,
  activeLiveTile: null,
  hoveredLiveTile: null,
  mosaicObserver: null,
  scrollSpyObserver: null,
  scrollSpyTimer: null,
  scrollSpySegIdx: null,
  activeReflectionCleanup: null,
  activeReflectionCtrl: null,
  activeMosaicFilter: null,
  rerenderMosaic: null,
  focusedTripWork: null,
  subSectionWork: null,
  previewTrip: null,
  synthesisCache: new Map(),
  subSynthesisCache: new Map(),
  semanticTags: new Map(),
  navLocked: false,
  reflectionCounts: new Map(),
  pendingUrlState: null,
  restoringFromUrl: false,
  localFirstMode: 'places',
  onboardingStage: 'hidden',
  onboardingDismissed: false,
  onboardingLlmStarted: false,
  onboardingLlmState: null,
  mapLibreCtrl: null,
  mapMode: 'topo',
  map3d: false,
};

function readLocalFirstMode() {
  try {
    const saved = localStorage.getItem(LOCAL_FIRST_STORAGE_KEY);
    if (saved && Object.prototype.hasOwnProperty.call(LOCAL_FIRST_DESCRIPTIONS, saved)) return saved;
  } catch {}
  return 'places';
}

function setLocalFirstMode(mode) {
  const next = Object.prototype.hasOwnProperty.call(LOCAL_FIRST_DESCRIPTIONS, mode) ? mode : 'places';
  state.localFirstMode = next;
  try { localStorage.setItem(LOCAL_FIRST_STORAGE_KEY, next); } catch {}
  for (const btn of document.querySelectorAll('.lf-pill[data-local-first]')) {
    const active = btn.dataset.localFirst === next;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  }
  const desc = LOCAL_FIRST_DESCRIPTIONS[next];
  if (els.onboardingLfDesc) els.onboardingLfDesc.textContent = desc;
  if (els.settingsLfDesc) els.settingsLfDesc.textContent = desc;
  if (els.onboardingPrivacyLine) {
    els.onboardingPrivacyLine.textContent =
      next === 'strict'
        ? 'Strict offline — zero external requests.'
        : next === 'full'
        ? 'Photos stay on this device. Optional OSM + local AI model.'
        : 'Photos never leave this device.';
  }
  updateMapFraming();
}

function syncConnectivityUI() {
  if (els.offlineNotice) {
    els.offlineNotice.hidden = navigator.onLine;
  }
}

function syncUrlState({ push = false } = {}) {
  if (state.restoringFromUrl) return;
  const trip = state.visibleTrips[state.focusedIndex] || null;
  const tripKey = trip ? stableTripKey(trip) : null;
  const mf = state.activeMosaicFilter;
  const stop = mf && (mf.kind === 'stop' || mf.kind === 'day') ? mf.segIdx : null;
  const day = mf && mf.kind === 'day' ? mf.day : null;
  const drawer = els.libraryDrawer?.open ? 'settings' : els.tripsDrawer?.open ? 'trips' : null;

  const qs = serializeUrlState({
    trip: tripKey,
    view: state.sidebarMode === 'trip-detail' ? 'detail' : 'trips',
    stop,
    day,
    filter: state.tripFilter,
    drawer,
  });
  const nextUrl = `${window.location.pathname}${qs}${window.location.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl !== currentUrl) {
    try {
      if (push) history.pushState(null, '', nextUrl);
      else history.replaceState(null, '', nextUrl);
    } catch {}
  }
  document.title = trip ? `${formatCleanTripTitle(trip)} — Trip Timeline` : 'Trip Timeline';
}

function applySubSelection(trip, { stop = null, day = null } = {}) {
  if (!trip) return false;
  const segments = trip.segments || [];
  const multiStop = segments.length > 1;
  let segIdx = Number.isInteger(stop) && stop >= 0 && stop < segments.length ? stop : null;

  if (day) {
    // Find matching segment if stop wasn't specified or doesn't contain this day.
    const findBucketInSeg = (idx) => {
      const seg = segments[idx];
      if (!seg) return null;
      const photos = (seg.photos || []).filter(
        (p) => (p.day || (p.timestamp ? String(p.timestamp).slice(0, 10) : seg.startDay)) === day,
      );
      if (photos.length === 0) return null;
      let latSum = 0;
      let lonSum = 0;
      let geoCount = 0;
      for (const p of photos) {
        if (isValidCoord(p.lat, p.lon)) {
          latSum += p.lat;
          lonSum += p.lon;
          geoCount += 1;
        }
      }
      return {
        seg,
        segIdx: idx,
        photos,
        lat: geoCount > 0 ? latSum / geoCount : seg.centroidLat,
        lon: geoCount > 0 ? lonSum / geoCount : seg.centroidLon,
      };
    };

    let found = segIdx !== null ? findBucketInSeg(segIdx) : null;
    if (!found) {
      for (let i = 0; i < segments.length; i++) {
        found = findBucketInSeg(i);
        if (found) break;
      }
    }
    if (found) {
      const stopName = found.seg.place?.shortLabel || found.seg.place?.label || `Stop ${found.segIdx + 1}`;
      const dayFriendly = formatDayLabel(day);
      const dayKey = `day:${found.segIdx}:${day}`;
      state.sidebarActiveSubKey = dayKey;
      const filter = { kind: 'day', segIdx: found.segIdx, day, dayLabel: dayFriendly };
      state.activeMosaicFilter = filter;
      applyMapDotFilter(found.photos, { lat: found.lat, lon: found.lon });
      state.rerenderMosaic?.(filter);
      state.activeReflectionCtrl?.setGrain({
        grain: 'day',
        key: dayKey,
        label: `${dayFriendly} · ${stopName}`,
        breadcrumb: multiStop
          ? [formatCleanTripTitle(trip), stopName, dayFriendly]
          : [formatCleanTripTitle(trip), dayFriendly],
        segment: found.seg,
        day,
        dayLabel: dayFriendly,
        stopLabel: stopName,
        photoCount: found.photos.length,
      });
      syncSidebarDetailSelection(trip, dayKey);
      return true;
    }
  }

  if (segIdx !== null) {
    const seg = segments[segIdx];
    const stopName = formatCleanSubTripTitle(seg, state.osmCache);
    const segKey = `seg:${segIdx}`;
    state.sidebarActiveSubKey = segKey;
    const filter = { kind: 'stop', segIdx };
    state.activeMosaicFilter = filter;
    applyMapDotFilter(seg.photos || [], { lat: seg.centroidLat, lon: seg.centroidLon });
    state.rerenderMosaic?.(filter);
    state.activeReflectionCtrl?.setGrain({
      grain: 'stop',
      key: segKey,
      label: stopName,
      breadcrumb: [formatCleanTripTitle(trip), stopName],
      segment: seg,
      day: null,
      dayLabel: null,
      stopLabel: stopName,
      photoCount: seg.photoCount || 0,
    });
    syncSidebarDetailSelection(trip, segKey);
    return true;
  }

  return false;
}

function applyUrlStateFromLocation() {
  const parsed = parseUrlState(window.location.search);
  state.restoringFromUrl = true;
  try {
    if (parsed.drawer === 'settings') {
      if (els.tripsDrawer?.open) els.tripsDrawer.close();
      if (!els.libraryDrawer?.open) els.libraryDrawer?.showModal();
    } else if (parsed.drawer === 'trips') {
      if (els.libraryDrawer?.open) els.libraryDrawer.close();
      if (!els.tripsDrawer?.open) els.tripsDrawer?.showModal();
    } else {
      if (els.libraryDrawer?.open) els.libraryDrawer.close();
      if (els.tripsDrawer?.open) els.tripsDrawer.close();
    }

    if (!state.lastClusterResult) {
      state.pendingUrlState = parsed;
      return;
    }

    state.tripFilter = parsed.filter;
    for (const btn of [els.filterDistinct, els.filterLongStays, els.filterAll]) {
      const active = btn.dataset.filter === parsed.filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    state.pendingUrlState = parsed;
    applyFilteredTrips(state.lastClusterResult);
  } finally {
    state.restoringFromUrl = false;
  }
}

function computeTripBounds(trip) {
  if (!trip) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  const pts = [];

  const allSegs = trip.segments || [];
  const destSegs = allSegs.filter((s) => s.role !== 'transit_or_brief');
  const frameSegs = destSegs.length > 0 ? destSegs : allSegs;

  for (const seg of frameSegs) {
    if (isValidCoord(seg.centroidLat, seg.centroidLon)) {
      pts.push({
        lat: seg.centroidLat,
        lon: seg.centroidLon,
        label: seg.place?.shortLabel || trip.destinationLabel || 'Stop',
      });
    }
  }
  if (pts.length === 0) {
    for (const p of trip.photos || []) {
      if (isValidCoord(p.lat, p.lon)) {
        pts.push({ lat: p.lat, lon: p.lon, label: trip.destinationLabel || 'Trip' });
      }
    }
  }
  if (pts.length === 0) return null;

  for (const { lat, lon } of pts) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  return {
    minLat,
    maxLat,
    minLon,
    maxLon,
    midLat: (minLat + maxLat) / 2,
    midLon: (minLon + maxLon) / 2,
    pts,
  };
}

function computePointsBounds(photos, fallbackCoord = null) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let count = 0;
  for (const p of photos || []) {
    if (!isValidCoord(p.lat, p.lon)) continue;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    count += 1;
  }
  if (count === 0 && fallbackCoord && isValidCoord(fallbackCoord.lat, fallbackCoord.lon)) {
    minLat = maxLat = fallbackCoord.lat;
    minLon = maxLon = fallbackCoord.lon;
    count = 1;
  }
  if (count === 0) return null;
  return {
    minLat,
    maxLat,
    minLon,
    maxLon,
    midLat: (minLat + maxLat) / 2,
    midLon: (minLon + maxLon) / 2,
    isSubFocus: true,
  };
}

function applyMapDotFilter(photos, fallbackCoord = null) {
  if (!els.scanMapMarkers || !els.scanMapLocations) return;
  for (const old of els.scanMapMarkers.querySelectorAll('.scan-map-focus-dot')) {
    old.remove();
  }
  if (!photos) {
    els.scanMapLocations.classList.remove('is-dimmed');
    for (const pin of els.scanMapMarkers.querySelectorAll('.scan-map-trip-pin')) {
      pin.style.opacity = '';
    }
    state.mapFocusBounds = null;
    updateMapFraming();
    return;
  }

  els.scanMapLocations.classList.add('is-dimmed');
  for (const pin of els.scanMapMarkers.querySelectorAll('.scan-map-trip-pin')) {
    pin.style.opacity = '0.28';
  }

  const seen = new Set();
  const frag = document.createDocumentFragment();
  for (const p of photos) {
    if (!isValidCoord(p.lat, p.lon)) continue;
    const key = `${Math.round(p.lat * 20)}:${Math.round(p.lon * 20)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dot = document.createElement('span');
    dot.className = 'scan-map-focus-dot';
    dot.style.left = `${((p.lon + 180) / 360) * 100}%`;
    dot.style.top = `${((90 - p.lat) / 180) * 100}%`;
    frag.append(dot);
  }
  if (seen.size === 0 && fallbackCoord && isValidCoord(fallbackCoord.lat, fallbackCoord.lon)) {
    const dot = document.createElement('span');
    dot.className = 'scan-map-focus-dot';
    dot.style.left = `${((fallbackCoord.lon + 180) / 360) * 100}%`;
    dot.style.top = `${((90 - fallbackCoord.lat) / 180) * 100}%`;
    frag.append(dot);
  }
  els.scanMapMarkers.append(frag);
  state.mapFocusBounds = computePointsBounds(photos, fallbackCoord);
  updateMapFraming();
}

function renderFocusedTripPins(tripBounds) {
  if (!els.scanMapMarkers) return;
  for (const old of els.scanMapMarkers.querySelectorAll('.scan-map-trip-pin')) {
    old.remove();
  }
  if (!tripBounds) return;
  for (const { lat, lon, label } of tripBounds.pts) {
    const pin = document.createElement('span');
    pin.className = 'scan-map-trip-pin';
    pin.title = label;
    pin.style.left = `${((lon + 180) / 360) * 100}%`;
    pin.style.top = `${((90 - lat) / 180) * 100}%`;
    els.scanMapMarkers.append(pin);
  }
}

function updateMapFraming(focusedTrip = undefined) {
  if (!els.scanMap || !els.scanMapViewport) return;
  if (focusedTrip !== undefined) {
    state.mapFocusedTrip = focusedTrip;
  }
  const activeTrip = state.mapFocusedTrip || null;
  const W = els.scanMap.clientWidth || 960;
  const VH = W / 2;
  const b = state.mapBounds;
  const tripBounds = computeTripBounds(activeTrip);

  renderFocusedTripPins(tripBounds);

  let H;
  let s;
  let midLat;
  let midLon;

  const focusBounds = state.mapFocusBounds || tripBounds;
  if (focusBounds) {
    const isSub = Boolean(focusBounds.isSubFocus);
    const rawLatSpan = Math.max(0, focusBounds.maxLat - focusBounds.minLat);
    const rawLonSpan = Math.max(0, focusBounds.maxLon - focusBounds.minLon);
    // Top and bottom dots set the vertical zoom limits cleanly; sub-trips zoom tighter.
    const latSpan = isSub
      ? Math.min(90, Math.max(1.6, rawLatSpan * 1.4 + 0.7))
      : Math.min(115, Math.max(4.0, rawLatSpan * 1.35 + 1.8));
    const lonSpan = isSub
      ? Math.max(3.2, rawLonSpan * 1.4 + 1.4)
      : Math.max(8.0, rawLonSpan * 1.35 + 3.2);
    // Cap map height by viewport (~34vh, 240-320px) and keep constant between trip & sub-trip
    // so day clicks zoom smoothly without reflowing content below.
    const maxMapH = Math.max(240, Math.min(320, Math.round((window.innerHeight || 900) * 0.34)));
    H = Math.round(Math.min(VH, maxMapH));

    const vScale = Math.max(1, H - 32) / (VH * (latSpan / 180));
    const hScale = rawLonSpan < 160 ? Math.max(1, W - 32) / (W * (lonSpan / 360)) : 1;
    const maxScale = isSub ? 28.0 : 24.0;
    s = Math.max(1.0, Math.min(maxScale, Math.min(vScale, hScale)));
    midLat = focusBounds.midLat;
    midLon = focusBounds.midLon;
  } else if (!b || b.count === 0) {
    // Default inhabited-world band (crops Antarctica & high Arctic)
    H = Math.round(Math.min(VH, Math.min(340, Math.max(260, VH * 0.66))));
    s = 1;
    midLat = 22;
    midLon = 0;
  } else {
    const rawLatSpan = Math.max(0, b.maxLat - b.minLat);
    const rawLonSpan = Math.max(0, b.maxLon - b.minLon);
    const latSpan = Math.min(148, Math.max(28, rawLatSpan + 20));
    const ratio = Math.min(1, Math.max(0, (latSpan - 28) / 110));
    H = Math.round(Math.min(VH, 260 + ratio * 140));

    const vScale = H / (VH * (latSpan / 180));
    const hScale = rawLonSpan < 180 ? 360 / Math.max(60, rawLonSpan + 36) : 1;
    s = Math.max(1, Math.min(2.1, Math.min(vScale, hScale)));
    midLat = (b.minLat + b.maxLat) / 2;
    midLon = rawLonSpan < 180 ? (b.minLon + b.maxLon) / 2 : 0;
  }

  const cx = ((midLon + 180) / 360) * W;
  const cy = ((90 - midLat) / 180) * VH;
  const tx = Math.min(0, Math.max(W - W * s, W / 2 - cx * s));
  const ty = Math.min(0, Math.max(H - VH * s, H / 2 - cy * s));

  els.scanMap.style.setProperty('--scan-map-h', `${H}px`);
  els.scanMapViewport.style.setProperty('--map-scale', s.toFixed(3));
  els.scanMapViewport.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(3)})`;

  if (state.vectorMapRings && els.scanMapVector) {
    const rendered = renderVectorMapCanvas(els.scanMapVector, state.vectorMapRings, {
      width: W,
      height: H,
      scale: s,
      midLat,
      midLon,
      tx,
      ty,
      dark: document.documentElement.dataset.theme === 'sumi-dark',
    });
    if (rendered) els.scanMap.classList.add('has-vector');
  }

  syncMapLibre(activeTrip, focusBounds);
}

function getCurrentHomePoint() {
  const homeBases = state.lastClusterResult?.homeBases || [];
  if (homeBases.length > 0) {
    return [...homeBases].sort((a, b) => (b.endDay || '').localeCompare(a.endDay || ''))[0];
  }
  return state.manualHome || null;
}

function syncMapLibre(activeTrip, focusBounds) {
  if (!els.scanMap || !els.scanMapGl) return;
  const allowed = navigator.onLine && state.localFirstMode !== 'strict';
  if (!allowed) {
    els.scanMap.classList.remove('has-maplibre');
    if (els.mapModeControls) els.mapModeControls.hidden = true;
    return;
  }

  if (!state.mapLibreCtrl) {
    state.mapLibreCtrl = createMapLibreController(els.scanMapGl, {
      onReady: () => {
        if (navigator.onLine && state.localFirstMode !== 'strict') {
          els.scanMap.classList.add('has-maplibre');
          els.scanMap.dataset.mapMode = state.mapMode;
          if (els.mapModeControls) els.mapModeControls.hidden = false;
        }
      },
      onUnavailable: () => {
        els.scanMap.classList.remove('has-maplibre');
        if (els.mapModeControls) els.mapModeControls.hidden = true;
      },
    });
    state.mapLibreCtrl.setMode(state.mapMode);
    state.mapLibreCtrl.setTerrain3d(state.map3d);
    void state.mapLibreCtrl.mount();
  } else if (state.mapLibreCtrl.isActive()) {
    els.scanMap.classList.add('has-maplibre');
    els.scanMap.dataset.mapMode = state.mapMode;
    if (els.mapModeControls) els.mapModeControls.hidden = false;
    state.mapLibreCtrl.resize();
  }

  state.mapLibreCtrl.update({
    trip: activeTrip,
    activeFilter: state.activeMosaicFilter
      || (state.scrollSpySegIdx != null ? { kind: 'stop', segIdx: state.scrollSpySegIdx } : null),
    home: getCurrentHomePoint(),
    bounds: focusBounds || (state.mapBounds.count > 0 ? state.mapBounds : null),
  });
}

function resetMapLocations() {
  state.mapCells.clear();
  state.pendingMapPoints.length = 0;
  state.mapBounds = { minLat: Infinity, maxLat: -Infinity, minLon: Infinity, maxLon: -Infinity, count: 0 };
  els.homeMapLocations?.replaceChildren();
  els.scanMapLocations?.replaceChildren();
  els.scanMapMarkers?.replaceChildren();
  els.scanMap?.toggleAttribute('data-empty', true);
  updateMapFraming();
}

function queueMapLocation(lat, lon) {
  if (!isValidCoord(lat, lon)) return false;
  if (lat < state.mapBounds.minLat) state.mapBounds.minLat = lat;
  if (lat > state.mapBounds.maxLat) state.mapBounds.maxLat = lat;
  if (lon < state.mapBounds.minLon) state.mapBounds.minLon = lon;
  if (lon > state.mapBounds.maxLon) state.mapBounds.maxLon = lon;
  state.mapBounds.count += 1;
  const key = `${Math.round(lat * 2)}:${Math.round(lon * 2)}`;
  if (state.mapCells.has(key)) return false;
  state.mapCells.add(key);
  state.pendingMapPoints.push({ lat, lon });
  return true;
}

function flushMapLocations() {
  if ((!els.homeMapLocations && !els.scanMapLocations) || state.pendingMapPoints.length === 0) return;
  const points = state.pendingMapPoints.splice(0);
  const homeFrag = els.homeMapLocations ? document.createDocumentFragment() : null;
  const scanFrag = els.scanMapLocations ? document.createDocumentFragment() : null;
  const radiusKm = Number(els.optGazKm?.value) || DEFAULT_OPTIONS.gazetteerRadiusKm;
  const hasGaz =
    (Array.isArray(state.gazetteer) && state.gazetteer.length > 0) ||
    Boolean(state.gazetteer?.cities?.length);
  for (const { lat, lon } of points) {
    const left = `${((lon + 180) / 360) * 100}%`;
    const top = `${((90 - lat) / 180) * 100}%`;
    const place = hasGaz ? lookupPlace(lat, lon, state.gazetteer, radiusKm, state.osmCache) : null;
    const title = place?.label ?? formatCoords(lat, lon);
    if (homeFrag) {
      const dot = document.createElement('span');
      dot.className = 'home-map-photo-dot';
      dot.style.left = left;
      dot.style.top = top;
      dot.title = title;
      homeFrag.append(dot);
    }
    if (scanFrag) {
      const dot = document.createElement('span');
      dot.className = 'home-map-photo-dot';
      dot.style.left = left;
      dot.style.top = top;
      dot.title = title;
      scanFrag.append(dot);
    }
  }
  if (homeFrag) {
    els.homeMapLocations.append(homeFrag);
    els.homeMap?.toggleAttribute('data-empty', false);
  }
  if (scanFrag) {
    els.scanMapLocations.append(scanFrag);
    els.scanMap?.toggleAttribute('data-empty', false);
    updateMapFraming();
  }
}

function renderMapLocations(records) {
  resetMapLocations();
  for (const r of records) queueMapLocation(r.lat, r.lon);
  flushMapLocations();
}

function setPwaInitProgress(pct, label) {
  if (els.pwaInitFill) els.pwaInitFill.style.width = `${Math.max(8, Math.min(100, pct))}%`;
  if (els.pwaInitStatus && label) els.pwaInitStatus.textContent = label;
  if (els.pipelineProgress) {
    els.pipelineProgress.hidden = false;
    els.pipelineProgress.value = Math.max(8, Math.min(100, pct));
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    const installing = reg.installing || reg.waiting;
    if (installing) {
      await Promise.race([
        new Promise((resolve) => {
          const onState = () => {
            if (installing.state === 'activated' || installing.state === 'redundant') {
              installing.removeEventListener('statechange', onState);
              resolve();
            }
          };
          installing.addEventListener('statechange', onState);
        }),
        new Promise((resolve) => setTimeout(resolve, 3500)),
      ]);
    }
    await Promise.race([
      navigator.serviceWorker.ready.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]);
  } catch {}
}

async function loadGazetteer() {
  try {
    const res = await fetch('./data/gazetteer.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.gazetteer = await res.json();
  } catch {
    state.gazetteer = [];
  }
}

function readClusteringOptions() {
  const num = (el, fallback) => {
    const v = Number(el?.value);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  };
  return {
    homeRadiusKm: DEFAULT_OPTIONS.homeRadiusKm,
    awayRadiusKm: num(els.optAwayKm, DEFAULT_OPTIONS.awayRadiusKm),
    maxGapDays: num(els.optGapDays, DEFAULT_OPTIONS.maxGapDays),
    segmentRadiusKm: num(els.optSegmentKm, DEFAULT_OPTIONS.segmentRadiusKm),
    windowDays: num(els.optWindowDays, DEFAULT_OPTIONS.windowDays),
    minHomeDays: num(els.optMinHome, DEFAULT_OPTIONS.minHomeDays),
    gazetteerRadiusKm: num(els.optGazKm, DEFAULT_OPTIONS.gazetteerRadiusKm),
    gazetteer: state.gazetteer,
    osmCache: state.osmCache,
    manualHome: state.manualHome,
  };
}

function readSavedHome() {
  try {
    const home = JSON.parse(localStorage.getItem(HOME_STORAGE_KEY));
    return home && isValidCoord(home.lat, home.lon) ? { lat: home.lat, lon: home.lon } : null;
  } catch {
    return null;
  }
}

function saveManualHome(home, message) {
  try {
    if (home) localStorage.setItem(HOME_STORAGE_KEY, JSON.stringify(home));
    else localStorage.removeItem(HOME_STORAGE_KEY);
  } catch {}
  setManualHome(home, message);
}

function setManualHome(home, message) {
  state.manualHome = home;
  state.locationRequest = null;
  els.useLocationBtn.disabled = false;
  els.clearHomeBtn.hidden = !home;
  els.homeStatus.textContent = message;
  if (state.records.length > 0) {
    renderClustering();
    if (state.onboardingStage === 'home') updateOnboardingHomeCopy();
  } else {
    renderHome([], readClusteringOptions());
  }
}

function updateManualHome(event) {
  event.preventDefault();
  const lat = els.homeLat.valueAsNumber;
  const lon = els.homeLon.valueAsNumber;
  if (!isValidCoord(lat, lon)) {
    els.homeStatus.textContent = 'Enter valid coordinates away from 0°, 0°.';
    return;
  }
  saveManualHome({ lat, lon }, 'Home base saved in this browser.');
}

function useCurrentLocation() {
  const geo = navigator.geolocation;
  if (!geo) {
    els.homeStatus.textContent = 'Location is unavailable in this browser.';
    return;
  }
  const req = Symbol();
  state.locationRequest = req;
  els.useLocationBtn.disabled = true;
  els.homeStatus.textContent = 'Getting your current location…';
  geo.getCurrentPosition(
    ({ coords: { latitude: lat, longitude: lon } }) => {
      if (state.locationRequest !== req) return;
      if (!isValidCoord(lat, lon)) {
        setManualHome(state.manualHome, 'Invalid coordinates returned.');
        return;
      }
      els.homeLat.value = String(lat);
      els.homeLon.value = String(lon);
      saveManualHome({ lat, lon }, 'Current location saved as home.');
    },
    () => {
      if (state.locationRequest !== req) return;
      setManualHome(state.manualHome, 'Could not get location. Enter coordinates below.');
    },
    { timeout: 10000 }
  );
}

function setBusy(isBusy) {
  state.busy = isBusy;
  for (const btn of [
    els.heroOpenBtn,
    els.pickDirBtn,
    els.forgetScanBtn,
  ]) {
    if (btn) btn.disabled = isBusy;
  }
  for (const btn of [els.reconnectFolderBtn]) {
    if (btn) btn.disabled = isBusy || !state.savedFolderHandle;
  }
  if (els.heroReconnectBtn) {
    els.heroReconnectBtn.disabled = isBusy;
  }
}

function isHomeConfirmedForArchive(sourceLabel) {
  if (!sourceLabel) return false;
  try {
    return localStorage.getItem(ONBOARDING_CONFIRMED_KEY) === sourceLabel;
  } catch {
    return false;
  }
}

function markHomeConfirmedForArchive(sourceLabel) {
  try {
    if (sourceLabel) localStorage.setItem(ONBOARDING_CONFIRMED_KEY, sourceLabel);
    else localStorage.removeItem(ONBOARDING_CONFIRMED_KEY);
  } catch {}
}

function renderOnboardingLlmProgress() {
  const showLlm = state.localFirstMode === 'full' || Boolean(state.onboardingLlmState);
  if (els.onboardingLlmBlock) els.onboardingLlmBlock.hidden = !showLlm;
  const info = state.onboardingLlmState;
  if (info && els.onboardingLlmStatus) {
    els.onboardingLlmStatus.textContent = info.message || 'Preparing local AI model…';
    if (els.onboardingLlmPct) {
      els.onboardingLlmPct.textContent = typeof info.progress === 'number' ? `${info.progress}%` : '';
    }
    if (els.onboardingLlmFill) {
      const indeterminate = info.stage === 'load' || (info.stage === 'download' && typeof info.progress !== 'number');
      els.onboardingLlmFill.classList.toggle('indeterminate', indeterminate);
      if (!indeterminate) {
        els.onboardingLlmFill.style.width = `${typeof info.progress === 'number' ? Math.max(6, info.progress) : 100}%`;
      }
    }
  }
  if (els.onboardingHomeLlmNote && els.onboardingHomeLlmStatus) {
    const activeNote = info && info.stage !== 'skipped' ? info.message : '';
    els.onboardingHomeLlmNote.hidden = !activeNote;
    els.onboardingHomeLlmStatus.textContent = activeNote;
  }
}

function startOnboardingModelPrefetch() {
  if (state.onboardingLlmStarted || state.localFirstMode !== 'full') return;
  state.onboardingLlmStarted = true;
  state.onboardingLlmState = { stage: 'load', progress: null, message: 'Preparing local AI model…' };
  renderOnboardingLlmProgress();
  void prefetchLocalModel({
    allowOnnxDownload: true,
    onProgress: (info) => {
      state.onboardingLlmState = info;
      renderOnboardingLlmProgress();
    },
  }).then((res) => {
    if (res?.ready && !state.onboardingLlmState?.message?.includes('ready')) {
      state.onboardingLlmState = { stage: 'ready', progress: 100, message: `${res.model || 'Local AI'} ready offline` };
      renderOnboardingLlmProgress();
    }
  });
}

function updateOnboardingHomeCopy() {
  const homeBases = state.lastClusterResult?.homeBases || [];
  const currentHome = homeBases.length > 0
    ? [...homeBases].sort((a, b) => (b.endDay || '').localeCompare(a.endDay || ''))[0]
    : null;
  const tripCount = state.visibleTrips.length;
  const tripWord = tripCount === 1 ? '1 journey' : `${tripCount} journeys`;

  if (currentHome) {
    if (els.onboardingHomeTitle) els.onboardingHomeTitle.textContent = `Home looks like ${currentHome.shortLabel}.`;
    if (els.onboardingHomeSub) {
      els.onboardingHomeSub.textContent = `Found ${tripWord} away from ${currentHome.label}. You can adjust this anytime in Settings.`;
    }
    if (els.onboardingHomeConfirmBtn) els.onboardingHomeConfirmBtn.textContent = 'Looks right';
    if (els.onboardingHomeSkipBtn) els.onboardingHomeSkipBtn.hidden = true;
  } else if (state.manualHome) {
    if (els.onboardingHomeTitle) els.onboardingHomeTitle.textContent = 'Home base set.';
    if (els.onboardingHomeSub) {
      els.onboardingHomeSub.textContent = `Found ${tripWord} using your manual home coordinates.`;
    }
    if (els.onboardingHomeConfirmBtn) els.onboardingHomeConfirmBtn.textContent = 'Looks right';
    if (els.onboardingHomeSkipBtn) els.onboardingHomeSkipBtn.hidden = true;
  } else {
    if (els.onboardingHomeTitle) els.onboardingHomeTitle.textContent = 'No home base detected.';
    if (els.onboardingHomeSub) {
      els.onboardingHomeSub.textContent = `This looks like a travel-only folder (${tripWord}). Set a home location or continue as-is.`;
    }
    if (els.onboardingHomeConfirmBtn) els.onboardingHomeConfirmBtn.textContent = 'Continue without home';
    if (els.onboardingHomeSkipBtn) els.onboardingHomeSkipBtn.hidden = true;
  }
  renderOnboardingLlmProgress();
}

function setOnboardingStage(stage, { errorMsg = '' } = {}) {
  state.onboardingStage = stage;
  if (els.onboardingErrorMsg) {
    els.onboardingErrorMsg.textContent = errorMsg;
    els.onboardingErrorMsg.hidden = !errorMsg;
  }
  const visible = stage !== 'hidden' && !state.onboardingDismissed;
  if (els.onboardingCard) els.onboardingCard.hidden = !visible;
  if (els.onboardingStepConnect) els.onboardingStepConnect.hidden = stage !== 'connect';
  if (els.onboardingStepScan) els.onboardingStepScan.hidden = stage !== 'scan';
  if (els.onboardingStepHome) els.onboardingStepHome.hidden = stage !== 'home';

  if (els.onboardingDot1 && els.onboardingDot2) {
    els.onboardingDot1.classList.toggle('active', stage === 'connect' || stage === 'scan');
    els.onboardingDot1.classList.toggle('done', stage === 'home');
    els.onboardingDot2.classList.toggle('active', stage === 'home');
    els.onboardingDot2.classList.remove('done');
  }

  if (stage === 'connect' && els.heroOpenBtn) {
    if (state.savedFolderHandle && state.savedFolderPerm !== 'granted') {
      els.heroOpenBtn.textContent = `Reconnect "${state.savedFolderHandle.name}"`;
    } else {
      els.heroOpenBtn.textContent = 'Connect photo folder';
    }
  }
  if (stage === 'scan') {
    renderOnboardingLlmProgress();
  }
  if (stage === 'home') {
    updateOnboardingHomeCopy();
  }
  syncIntroOnboarding();
}

function syncIntroOnboarding() {
  if (els.pwaInitScreen) els.pwaInitScreen.hidden = true;
  if (els.emptyConnectBar) {
    const showFallback = !state.busy && state.records.length === 0 && els.onboardingCard?.hidden && !els.libraryDrawer?.open;
    els.emptyConnectBar.hidden = !showFallback;
  }
}

function updateNavHomeBase(currentHome, basis = '') {
  if (!els.navHomeBase) return;
  if (!currentHome) {
    els.navHomeBase.hidden = true;
    return;
  }
  els.navHomeBase.hidden = false;
  if (els.navHomeLabel) els.navHomeLabel.textContent = currentHome.shortLabel;
  if (els.navHomeSince) {
    const since = currentHome.startDay ? `Since ${currentHome.startDay.slice(0, 7)}` : '';
    els.navHomeSince.textContent = since;
    els.navHomeSince.hidden = !since;
  }
  const basisNote = basis ? ` · ${basis}` : '';
  els.navHomeBase.title = `Home Base · ${currentHome.label}${basisNote} — click to adjust in Settings`;
}

const pipeline = {
  connect: { name: 'Folder connection', doing: 'Connecting folder', short: 'Connecting' },
  walk: { name: 'Folder walk', doing: 'Walking folders', short: 'Folder walk' },
  exif: { name: 'EXIF scan', doing: 'Scanning EXIF', short: 'EXIF' },
  home: { name: 'Home Base', doing: 'Inferring Home Base', short: 'Home Base' },
  trips: { name: 'Trip clustering', doing: 'Clustering trips', short: 'Clustering' },
  osm: { name: 'OSM enrichment', doing: 'Enriching places', short: 'OSM' },
  llm: { name: 'Local LLM synthesis', doing: 'Local LLM narrative', short: 'Local LLM' },
};

const pipelineStateLabels = {
  pending: 'Pending', active: 'Running', done: 'Done', skipped: 'Skipped', failed: 'Failed',
};

for (const task of Object.values(pipeline)) {
  const row = document.createElement('li');
  const name = document.createElement('span');
  const status = document.createElement('span');
  const detail = document.createElement('span');
  name.textContent = task.name;
  status.className = 'pipeline-task-state';
  detail.className = 'pipeline-task-detail';
  row.append(name, status, detail);
  els.pipelineTaskList.append(row);
  Object.assign(task, { row, status, detail, state: 'pending' });
  row.dataset.state = task.state;
  status.textContent = pipelineStateLabels[task.state];
  detail.hidden = true;
}

const pipelinePanelState = { userToggled: null };
let atifRecorder = createAtifRecorder({ appVersion: 'v69', runKind: 'warm-restore' });
const computeGraph = createComputeGraph({
  concurrency: 2,
  onAttempt(attempt) {
    atifRecorder.recordStep({
      stage: `dag:${attempt.type}`,
      state: attempt.outcome === 'error' ? 'failed' : attempt.outcome === 'cancelled' ? 'skipped' : 'done',
      message: `${attempt.scopeId} · ${attempt.outcome} · p=${attempt.priority} · ${attempt.durationMs}ms`,
      extra: {
        attempt_id: attempt.attemptId,
        node_key: attempt.nodeKey,
        outcome: attempt.outcome,
        duration_ms: attempt.durationMs,
        priority: attempt.priority,
      },
    });
    scheduleAtifPersist();
  },
});
let lastSavedColdAtif = null;
let lastSavedAtif = null;
let atifSaveTimer = null;

function scheduleAtifPersist() {
  if (atifSaveTimer) return;
  atifSaveTimer = setTimeout(() => {
    atifSaveTimer = null;
    const traj = atifRecorder.buildTrajectory({
      source_label: state.sourceLabel || null,
      geotagged: state.records.length,
      trips: state.visibleTrips.length,
    });
    lastSavedAtif = traj;
    saveAtifTrace(traj, 'latest').catch(() => {});
    if (atifRecorder.runKind === 'cold-scan') {
      lastSavedColdAtif = traj;
      saveAtifTrace(traj, 'cold').catch(() => {});
    }
    if (els.exportAtifBtn) els.exportAtifBtn.hidden = false;
  }, 400);
}

function downloadAtifTrace() {
  const current = atifRecorder.buildTrajectory({
    source_label: state.sourceLabel || null,
    geotagged: state.records.length,
    trips: state.visibleTrips.length,
  });
  // Prefer the active cold-scan trace; on a warm restore with no new scan, preserve the saved cold trace if available
  // while attaching the current warm-restore summary in extra.
  let payload = current;
  if (atifRecorder.runKind !== 'cold-scan' && lastSavedColdAtif) {
    payload = {
      ...lastSavedColdAtif,
      extra: {
        ...(lastSavedColdAtif.extra || {}),
        latest_warm_restore: {
          session_id: current.session_id,
          total_steps: current.final_metrics?.total_steps || 0,
          total_duration_ms: current.final_metrics?.extra?.total_duration_ms || 0,
          stage_durations_ms: current.final_metrics?.extra?.stage_durations_ms || {},
          steps: current.steps || [],
        },
      },
    };
  } else if (current.steps.length === 0 && lastSavedAtif) {
    payload = lastSavedAtif;
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${payload.session_id || 'chronograph-run'}.atif.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderPipelineActivity() {
  const ordered = [pipeline.connect, pipeline.exif, pipeline.walk, pipeline.home,
    pipeline.trips, pipeline.osm, pipeline.llm];
  const active = ordered.find((task) => task.state === 'active');
  const hadActivity = ordered.some((task) => task.state !== 'pending');
  els.pipelineProgress.hidden = !active;

  const showPanel = Boolean(active);
  if (els.pipelineTasks) els.pipelineTasks.hidden = !showPanel;
  if (els.pipelineDotLabel) {
    els.pipelineDotLabel.textContent = active
      ? (active.detail?.textContent || active.doing || active.name)
      : '';
  }

  // Avoid duplicate activity indicators: only show the top-nav pill when tasks are active and the sidebar card is hidden.
  els.scanActivity.hidden = !active || showPanel;
  els.scanActivity.setAttribute('aria-expanded', String(showPanel));

  const announcement = active ? `Doing: ${active.doing}` : '';
  if (els.pipelineAnnouncement.textContent !== announcement) {
    els.pipelineAnnouncement.textContent = announcement || 'Background tasks finished';
  }

  const progress = active?.progress;
  const label = active ? announcement + (progress == null ? '…' : ` · ${progress}%`) : 'Tasks';
  const compact = active ? active.short + (progress == null ? '…' : ` ${progress}%`) : 'Tasks';
  if (els.scanActivity.dataset.compact !== compact) els.scanActivity.dataset.compact = compact;
  if (els.scanActivity.textContent !== label) els.scanActivity.textContent = label;
  els.scanActivity.title = label;

  if (els.pipelineSummary) {
    const doneCount = ordered.filter((t) => t.state === 'done').length;
    els.pipelineSummary.textContent = active
      ? (progress == null ? `${doneCount}/${ordered.length}` : `${progress}%`)
      : 'Done';
  }
  for (const bar of [els.pipelineProgress, els.pipelineSidebarProgress]) {
    if (!bar) continue;
    if (progress == null) {
      if (active) bar.removeAttribute('value');
      else bar.value = 100;
    } else {
      bar.value = progress;
    }
  }
}

function updateTask(key, nextState, detail = '', progress = null, { modelName = null, metrics = null } = {}) {
  const task = pipeline[key];
  if (key === 'connect' && nextState === 'active') {
    pipelinePanelState.userToggled = null;
    atifRecorder = createAtifRecorder({ appVersion: 'v69', runKind: 'cold-scan', sourceLabel: detail || state.sourceLabel || '' });
  }
  const stateChanged = task.state !== nextState;
  if (stateChanged) {
    task.state = nextState;
    task.row.dataset.state = nextState;
    atifRecorder.recordStep({
      stage: key,
      state: nextState,
      message: detail || `${task.name}: ${nextState}`,
      modelName,
      metrics,
    });
    scheduleAtifPersist();
  }
  const dur = atifRecorder.getStageDurations()[key];
  const baseLabel = pipelineStateLabels[nextState];
  const durNote = nextState === 'done' && dur != null ? ` · ${formatDurationCompact(dur)}` : '';
  const statusText = `${baseLabel}${durNote}`;
  if (task.status.textContent !== statusText) task.status.textContent = statusText;
  if (task.detail.textContent !== detail) task.detail.textContent = detail;
  task.detail.hidden = !detail;
  if (task.row) {
    task.row.tabIndex = 0;
    task.row.title = detail ? `${task.name}: ${detail}` : task.name;
  }
  task.progress = progress;
  renderPipelineActivity();
}

els.scanActivity?.addEventListener('click', () => {
  pipelinePanelState.userToggled = Boolean(els.pipelineTasks?.hidden);
  renderPipelineActivity();
});
els.pipelineHideBtn?.addEventListener('click', () => {
  pipelinePanelState.userToggled = false;
  renderPipelineActivity();
});
els.pipelineExportAtifBtn?.addEventListener('click', downloadAtifTrace);
els.exportAtifBtn?.addEventListener('click', downloadAtifTrace);

function resetTripSkeletonSlots() {
  if (!els.sidebarTimelineList) return;
  if (els.sidebarCount) els.sidebarCount.textContent = 'Discovering…';
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 6; i++) {
    const card = document.createElement('div');
    card.className = 'timeline-item is-skeleton';
    card.setAttribute('aria-hidden', 'true');
    const l1 = document.createElement('div');
    l1.className = 'skel-line skel-title';
    const l2 = document.createElement('div');
    l2.className = 'skel-line skel-meta';
    card.append(l1, l2);
    frag.append(card);
  }
  els.sidebarTimelineList.replaceChildren(frag);
}

function formatDayLabel(dayStr) {
  if (!dayStr) return '';
  const dt = new Date(`${dayStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dayStr;
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function exitTripDrilldown() {
  state.sidebarMode = 'trips';
  state.sidebarActiveSubKey = null;
  state.activeMosaicFilter = null;
  applyMapDotFilter(null);
  state.rerenderMosaic?.(null);
  const activeTrip = state.visibleTrips[state.focusedIndex] || null;
  if (activeTrip) updateMapFraming(activeTrip);
  renderSidebarTimeline(state.visibleTrips, {
    interactive: true,
    activeIndex: state.focusedIndex,
    animateIn: true,
  });
  syncUrlState({ push: true });
}

function drillIntoTrip(idx, clickedEl) {
  if (state.navLocked || state.visibleTrips.length === 0) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const items = els.sidebarTimelineList ? [...els.sidebarTimelineList.querySelectorAll('.timeline-item')] : [];

  const finish = () => {
    state.sidebarMode = 'trip-detail';
    state.sidebarActiveSubKey = null;
    focusTripAt(idx);
  };

  if (reduced || items.length <= 1 || !clickedEl) {
    finish();
    return;
  }

  for (const item of items) {
    if (item === clickedEl) {
      item.classList.add('is-active');
    } else {
      item.classList.add('is-exiting');
    }
  }
  setTimeout(finish, 210);
}

function getExpandedSegIdx(activeKey) {
  if (!activeKey || activeKey === 'trip') return 0;
  const segMatch = /^seg:(\d+)$/.exec(activeKey);
  if (segMatch) return Number(segMatch[1]);
  const dayMatch = /^day:(\d+):/.exec(activeKey);
  if (dayMatch) return Number(dayMatch[1]);
  return 0;
}

function syncSidebarDetailSelection(trip, activeKey = null) {
  if (!els.sidebarTimelineList || !trip) return;
  const key = stableTripKey(trip);
  if (els.sidebarTimelineList.dataset.detailTripKey !== key) {
    renderSidebarTripDetail(trip, { animate: false });
    return;
  }
  const targetKey = activeKey || 'trip';
  const expandedSegIdx = getExpandedSegIdx(targetKey);
  for (const btn of els.sidebarTimelineList.querySelectorAll('.timeline-item[data-sub-key]')) {
    btn.classList.toggle('is-active', btn.dataset.subKey === targetKey);
  }
  for (const group of els.sidebarTimelineList.querySelectorAll('.timeline-day-group[data-seg-idx]')) {
    const isExpanded = Number(group.dataset.segIdx) === expandedSegIdx;
    group.hidden = !isExpanded;
  }
}

function updateSidebarDetailTitlesInPlace(trip, cleanTripTitle = null) {
  if (!els.sidebarTimelineList || !trip) return;
  if (els.sidebarTimelineList.dataset.detailTripKey !== stableTripKey(trip)) return;
  const tripTitleEl = els.sidebarTimelineList.querySelector('.timeline-item[data-sub-key="trip"] .timeline-item-title');
  if (tripTitleEl) tripTitleEl.textContent = cleanTripTitle || formatCleanTripTitle(trip);
  for (const segBtn of els.sidebarTimelineList.querySelectorAll('.timeline-subtrip-item[data-seg-idx]')) {
    const idx = Number(segBtn.dataset.segIdx);
    const seg = trip.segments?.[idx];
    const titleEl = segBtn.querySelector('.timeline-item-title');
    if (seg && titleEl) titleEl.textContent = formatCleanSubTripTitle(seg, state.osmCache);
  }
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortMonth(isoDay) {
  if (!isoDay || isoDay.length < 7) return '';
  const m = Number(isoDay.slice(5, 7)) - 1;
  return SHORT_MONTHS[m] || '';
}

function formatHumanDateRange(startDay, endDay, { includeYear = true } = {}) {
  if (!startDay) return '';
  const sy = startDay.slice(0, 4);
  const sm = formatShortMonth(startDay);
  const sd = Number(startDay.slice(8, 10));
  if (!sm || !sd) return startDay;
  if (!endDay || endDay === startDay) {
    return includeYear ? `${sm} ${sd}, ${sy}` : `${sm} ${sd}`;
  }
  const ey = endDay.slice(0, 4);
  const em = formatShortMonth(endDay);
  const ed = Number(endDay.slice(8, 10));
  if (!em || !ed) return includeYear ? `${sm} ${sd}, ${sy}` : `${sm} ${sd}`;
  if (sy === ey && sm === em) {
    return includeYear ? `${sm} ${sd}–${ed}, ${sy}` : `${sm} ${sd}–${ed}`;
  }
  if (sy === ey) {
    return includeYear ? `${sm} ${sd} – ${em} ${ed}, ${sy}` : `${sm} ${sd} – ${em} ${ed}`;
  }
  return `${sm} ${sd}, ${sy} – ${em} ${ed}, ${ey}`;
}

function renderSidebarTripDetail(trip, { animate = true } = {}) {
  if (!els.sidebarTimelineList || !trip) return;
  const segments = trip.segments || [];
  const multiStop = segments.length > 1;
  if (els.navJourneysBtn) {
    els.navJourneysBtn.hidden = false;
    els.navJourneysBtn.title = `All trips (${state.visibleTrips.length})`;
  }
  if (els.navJourneysLabel) els.navJourneysLabel.textContent = '← Journeys';
  if (els.sidebarCount) {
    els.sidebarCount.textContent = '';
    els.sidebarCount.hidden = true;
  }

  const animClass = animate ? ' is-entering' : '';
  const frag = document.createDocumentFragment();
  let staggerIdx = 0;

  // Pinned focused trip header item
  const tripBtn = document.createElement('button');
  tripBtn.type = 'button';
  tripBtn.dataset.subKey = 'trip';
  tripBtn.className = 'timeline-item' + (!state.sidebarActiveSubKey ? ' is-active' : '') + animClass;
  if (animate) tripBtn.style.setProperty('--stagger', `${++staggerIdx * 28}ms`);
  const tripTitle = document.createElement('div');
  tripTitle.className = 'timeline-item-title';
  tripTitle.textContent = formatCleanTripTitle(trip);
  const tripMeta = document.createElement('div');
  tripMeta.className = 'timeline-item-meta';
  const dateStr = formatHumanDateRange(trip.startDay, trip.endDay);
  tripMeta.textContent = `${formatShortMonth(trip.startDay)} ${trip.startDay?.slice(0, 4) || ''}`.trim();
  tripBtn.title = `${formatCleanTripTitle(trip)} · ${dateStr} · ${trip.awayPhotoCount ?? trip.photoCount ?? 0} photos`;
  tripBtn.append(tripTitle, tripMeta);
  tripBtn.addEventListener('click', () => {
    state.sidebarActiveSubKey = null;
    state.activeMosaicFilter = null;
    applyMapDotFilter(null);
    state.rerenderMosaic?.(null);
    state.activeReflectionCtrl?.setGrain({
      grain: 'trip',
      key: 'trip',
      label: formatCleanTripTitle(trip),
      breadcrumb: [formatCleanTripTitle(trip)],
      segment: null,
      day: null,
      dayLabel: null,
      stopLabel: null,
      photoCount: trip.awayPhotoCount ?? trip.photoCount ?? 0,
    });
    syncSidebarDetailSelection(trip, 'trip');
    syncUrlState({ push: true });
  });
  frag.appendChild(tripBtn);

  // Subtrips / Stops and Days
  segments.forEach((seg, segIdx) => {
    const segKey = `seg:${segIdx}`;
    const stopName = formatCleanSubTripTitle(seg, state.osmCache);
    if (multiStop) {
      const segBtn = document.createElement('button');
      segBtn.type = 'button';
      segBtn.dataset.subKey = segKey;
      segBtn.dataset.segIdx = String(segIdx);
      segBtn.className =
        'timeline-item timeline-subtrip-item' + animClass +
        (state.sidebarActiveSubKey === segKey ? ' is-active' : '');
      if (animate) segBtn.style.setProperty('--stagger', `${Math.min(12, ++staggerIdx) * 32}ms`);

      const t = document.createElement('div');
      t.className = 'timeline-item-title';
      t.textContent = stopName;
      const sDates = formatHumanDateRange(seg.startDay, seg.endDay, { includeYear: false });
      segBtn.title = `${stopName} · ${sDates} · ${seg.photoCount} photos`;
      segBtn.append(t);

      segBtn.addEventListener('click', () => {
        applySubSelection(trip, { stop: segIdx });
        syncUrlState({ push: true });
      });
      frag.appendChild(segBtn);
    }

    // Group photos in this segment by day
    const dayMap = new Map();
    for (const p of seg.photos || []) {
      const d = p.day || (p.timestamp ? String(p.timestamp).slice(0, 10) : seg.startDay);
      if (!d) continue;
      let bucket = dayMap.get(d);
      if (!bucket) {
        bucket = { day: d, count: 0, latSum: 0, lonSum: 0, geoCount: 0, photos: [] };
        dayMap.set(d, bucket);
      }
      bucket.count += 1;
      bucket.photos.push(p);
      if (isValidCoord(p.lat, p.lon)) {
        bucket.latSum += p.lat;
        bucket.lonSum += p.lon;
        bucket.geoCount += 1;
      }
    }

    const days = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day));
    const expandedSegIdx = getExpandedSegIdx(state.sidebarActiveSubKey);
    const dayGroup = document.createElement('div');
    dayGroup.className = 'timeline-day-group';
    dayGroup.dataset.segIdx = String(segIdx);
    dayGroup.hidden = multiStop && segIdx !== expandedSegIdx;

    for (const bucket of days) {
      const dayKey = `day:${segIdx}:${bucket.day}`;
      const dayFriendly = formatDayLabel(bucket.day);
      const dayBtn = document.createElement('button');
      dayBtn.type = 'button';
      dayBtn.dataset.subKey = dayKey;
      dayBtn.className =
        'timeline-item timeline-day-item' + animClass +
        (state.sidebarActiveSubKey === dayKey ? ' is-active' : '');
      if (animate) dayBtn.style.setProperty('--stagger', `${Math.min(14, ++staggerIdx) * 30}ms`);

      const t = document.createElement('div');
      t.className = 'timeline-item-title';
      t.textContent = dayFriendly;
      dayBtn.title = `${dayFriendly} · ${bucket.count} photo${bucket.count === 1 ? '' : 's'}`;
      dayBtn.append(t);

      dayBtn.addEventListener('click', () => {
        applySubSelection(trip, { stop: segIdx, day: bucket.day });
        syncUrlState({ push: true });
      });
      dayGroup.appendChild(dayBtn);
    }
    frag.appendChild(dayGroup);
  });

  els.sidebarTimelineList.dataset.detailTripKey = stableTripKey(trip);
  els.sidebarTimelineList.replaceChildren(frag);
}

function renderSidebarTimeline(trips, { interactive = false, activeIndex = -1, scanning = false, animateIn = false } = {}) {
  if (!els.sidebarTimelineList) return;
  if (interactive && state.sidebarMode === 'trip-detail' && trips[activeIndex]) {
    renderSidebarTripDetail(trips[activeIndex]);
    return;
  }
  if (els.navJourneysBtn) {
    els.navJourneysBtn.hidden = trips.length === 0 && !scanning;
    els.navJourneysBtn.title = `${trips.length} trip${trips.length === 1 ? '' : 's'}`;
  }
  if (els.navJourneysLabel) els.navJourneysLabel.textContent = 'Journeys';
  if (els.sidebarCount) {
    els.sidebarCount.hidden = true;
    els.sidebarCount.textContent = '';
  }
  const frag = document.createDocumentFragment();
  let lastYear = null;
  trips.forEach((trip, idx) => {
    const year = trip.startDay?.slice(0, 4) || '';
    if (year && year !== lastYear) {
      lastYear = year;
      const yearEl = document.createElement('div');
      yearEl.className = 'timeline-year-label mono';
      yearEl.textContent = year;
      frag.append(yearEl);
    }
    const el = document.createElement(interactive ? 'button' : 'div');
    if (interactive) el.type = 'button';
    el.className =
      'timeline-item' +
      (interactive && idx === activeIndex ? ' is-active' : '') +
      (animateIn ? ' is-entering' : '');
    if (animateIn) el.style.setProperty('--stagger', `${Math.min(10, idx) * 24}ms`);
    const title = document.createElement('div');
    title.className = 'timeline-item-title';
    title.textContent = formatCleanTripTitle(trip);

    const photoCount = trip.awayPhotoCount ?? trip.photoCount ?? 0;
    const stopNames = [...new Set((trip.segments || []).map((s) => s.place?.shortLabel).filter(Boolean))];
    const geoNote = stopNames.length > 1 ? ` · ${stopNames.slice(0, 3).join(' → ')}` : '';
    const dist =
      !geoNote && typeof trip.medianDistanceKm === 'number'
        ? ` · ${Math.round(trip.medianDistanceKm).toLocaleString()} km`
        : '';
    const meta = document.createElement('div');
    meta.className = 'timeline-item-meta';
    meta.textContent = formatShortMonth(trip.startDay);
    el.title = `${formatCleanTripTitle(trip)} · ${formatHumanDateRange(trip.startDay, trip.endDay)} · ${trip.durationDays}d · ${photoCount} photos${geoNote}${dist}`;

    el.append(title, meta);
    if (interactive) {
      el.addEventListener('click', () => drillIntoTrip(idx, el));
    }
    frag.append(el);
  });

  if (scanning && trips.length < 6) {
    for (let i = trips.length; i < 6; i++) {
      const skel = document.createElement('div');
      skel.className = 'timeline-item is-skeleton';
      skel.setAttribute('aria-hidden', 'true');
      const l1 = document.createElement('div');
      l1.className = 'skel-line skel-title';
      const l2 = document.createElement('div');
      l2.className = 'skel-line skel-meta';
      skel.append(l1, l2);
      frag.append(skel);
    }
  }
  els.sidebarTimelineList.replaceChildren(frag);
}

function showScanProgress() {
  state.focusedTripWork?.abort();
  state.activeReflectionCleanup?.();
  state.activeReflectionCleanup = null;
  updateTask('osm', 'pending');
  updateTask('llm', 'pending');
  if (els.emptyConnectBar) els.emptyConnectBar.hidden = true;
  if (els.pwaInitScreen) els.pwaInitScreen.hidden = true;
  if (!state.onboardingDismissed && state.records.length === 0) {
    setOnboardingStage('scan');
  }
  els.tripHeroCaption.hidden = true;
  els.tripFocus.hidden = true;
  resetTripSkeletonSlots();
}

function finishScanProgress() {
  for (const key of ['connect', 'walk', 'exif', 'home', 'trips']) {
    if (pipeline[key].state === 'active') updateTask(key, 'failed', 'Interrupted');
  }
  syncIntroOnboarding();
}

function getPhotoSource(photoPath) {
  const direct = state.fileLookup.get(photoPath);
  if (direct) return direct;
  if (state.savedFolderHandle && state.savedFolderPerm === 'granted') {
    return state.savedFolderHandle;
  }
  return null;
}

function hasLivePhotoAccess() {
  return (
    state.fileLookup.size > 0 ||
    Boolean(state.savedFolderHandle && state.savedFolderPerm === 'granted')
  );
}

async function updateReconnectButton(dirHandle, progress = null) {
  state.savedFolderHandle = dirHandle || null;
  state.interruptedProgress = progress || null;
  state.savedFolderPerm = 'prompt';

  if (!dirHandle || typeof dirHandle.entries !== 'function') {
    els.reconnectFolderBtn.hidden = true;
    els.heroReconnectBtn.hidden = true;
    if (els.reconnectToast) els.reconnectToast.hidden = true;
    return;
  }

  let perm = 'prompt';
  if (typeof dirHandle.queryPermission === 'function') {
    try {
      perm = await dirHandle.queryPermission({ mode: 'read' });
    } catch {
      perm = 'prompt';
    }
  }
  state.savedFolderPerm = perm;
  const isResume = Boolean(progress && progress.sourceLabel === dirHandle.name && progress.scanned > 0);
  const label =
    perm === 'granted'
      ? isResume
        ? `Resume "${dirHandle.name}"`
        : `Rescan "${dirHandle.name}"`
      : isResume
      ? `Reconnect & resume "${dirHandle.name}"`
      : `Reconnect "${dirHandle.name}"`;

  if (els.reconnectFolderBtn) {
    els.reconnectFolderBtn.textContent = label;
    els.reconnectFolderBtn.hidden = false;
    els.reconnectFolderBtn.disabled = state.busy;
  }
  // Prompt via floating toast (not top navbar) when browser permission requires a click.
  const needsPrompt = perm !== 'granted';
  if (els.heroReconnectBtn) {
    els.heroReconnectBtn.textContent = isResume ? `Resume "${dirHandle.name}"` : `Reconnect "${dirHandle.name}"`;
    els.heroReconnectBtn.hidden = !needsPrompt;
    els.heroReconnectBtn.disabled = state.busy;
  }
  if (els.reconnectToast) {
    if (els.reconnectToastText) {
      els.reconnectToastText.textContent = isResume
        ? `Resume scanning "${dirHandle.name}" to finish your archive.`
        : `Reconnect "${dirHandle.name}" to load full photo thumbnails.`;
    }
    els.reconnectToast.hidden = !needsPrompt || state.reconnectToastDismissed;
  }
}

async function collectDirectoryEntries(dirHandle, onProgress) {
  const entries = [];
  const queue = [{ handle: dirHandle, prefix: '' }];
  let queueHead = 0;
  let active = 0;
  let lastUpdate = performance.now();

  await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const pump = () => {
      while (!settled && active < WALK_CONCURRENCY && queueHead < queue.length) {
        const current = queue[queueHead++];
        active += 1;
        (async () => {
          try {
            for await (const [name, handle] of current.handle.entries()) {
              const relPath = current.prefix ? `${current.prefix}/${name}` : name;
              if (handle.kind === 'directory') {
                queue.push({ handle, prefix: relPath });
              } else if (handle.kind === 'file') {
                entries.push({ handle, path: relPath });
                const now = performance.now();
                if (onProgress && now - lastUpdate >= 750) {
                  lastUpdate = now;
                  onProgress(entries.length);
                }
              }
            }
          } finally {
            active -= 1;
          }
          if (!settled) {
            if (queueHead < queue.length) pump();
            else if (active === 0) {
              settled = true;
              resolve();
            }
          }
        })().catch(fail);
      }
      if (!settled && active === 0 && queueHead >= queue.length) {
        settled = true;
        resolve();
      }
    };
    pump();
  });

  return entries;
}

function isCachedEntryMatch(cached, file) {
  if (!cached) return false;
  if (!file) return true;
  if (cached.size !== null && cached.size !== file.size) return false;
  if (cached.lastModified !== null && cached.lastModified !== file.lastModified) return false;
  return true;
}

function entryPriorityScore(item) {
  const p = item.path || '';
  if (/(^|\/)upload\//i.test(p)) return 9999;
  const yearMatch = /(?:^|\/)(20\d{2}|19\d{2})(?:\/|-)/.exec(p);
  if (yearMatch) return Number(yearMatch[1]);
  return 0;
}

function dirPriorityScore(relPath) {
  const p = relPath || '';
  if (/(^|\/)upload(\/|$)/i.test(p)) return -100;
  const yearMatch = /(?:^|\/)(20\d{2}|19\d{2})(?:\/|$|-)/.exec(p);
  if (yearMatch) return 2000 + Number(yearMatch[1]);
  if (/(^|\/)library(\/|$)/i.test(p)) return 1500;
  return 100;
}

function updateScanTasks({ scanned, discovered, geotagged, foldersWalked, walkDone, elapsedMs, final = false, syncing = false }) {
  const rate = elapsedMs > 250 && !final ? Math.round((scanned * 1000) / elapsedMs) : 0;
  const percent = walkDone && discovered > 0 ? Math.min(100, Math.floor(100 * scanned / discovered)) : null;
  const folderText = foldersWalked ? ` · ${foldersWalked.toLocaleString()} folders` : '';
  updateTask('walk', walkDone ? 'done' : 'active', `${discovered.toLocaleString()} files${folderText}`);

  pipeline.exif.doing = syncing ? 'Syncing EXIF' : 'Scanning EXIF';
  pipeline.exif.short = syncing ? 'Sync' : 'EXIF';
  const count = `${scanned.toLocaleString()} / ${discovered.toLocaleString()} files`;
  const rateText = rate ? ` · ${rate.toLocaleString()}/s` : '';
  updateTask('exif', final ? 'done' : discovered ? 'active' : 'pending',
    `${count} · ${geotagged.toLocaleString()} geotagged${rateText}`, percent);

  if (state.onboardingStage === 'scan') {
    if (els.onboardingScanStatus) {
      els.onboardingScanStatus.textContent = discovered
        ? `Reading ${scanned.toLocaleString()} / ${discovered.toLocaleString()} photos · ${geotagged.toLocaleString()} geotagged`
        : 'Walking folders…';
    }
    if (els.onboardingScanPct) {
      els.onboardingScanPct.textContent = percent != null ? `${percent}%` : '';
    }
    if (els.onboardingScanFill) {
      els.onboardingScanFill.classList.toggle('indeterminate', percent == null);
      if (percent != null) els.onboardingScanFill.style.width = `${Math.max(8, percent)}%`;
    }
  }
}

function renderLiveClusterPreview(records) {
  if (records.length < 8) return;

  const opts = readClusteringOptions();
  const result = clusterPhotos(records, opts);
  const { homeBases, trips } = result;

  // Step 3: Separate Homes (show only the most recent home base)
  els.scanMapMarkers?.replaceChildren();
  if (homeBases.length > 0) {
    const currentHome = [...homeBases].sort((a, b) => (b.endDay || '').localeCompare(a.endDay || ''))[0];
    updateTask('home', 'active', currentHome.shortLabel);
    updateNavHomeBase(currentHome, HOME_BASIS_LABELS[currentHome.basis] || currentHome.basis);
    const marker = document.createElement('span');
    marker.className = 'home-map-marker';
    marker.title = `Home: ${currentHome.label}`;
    marker.style.left = `${((currentHome.lon + 180) / 360) * 100}%`;
    marker.style.top = `${((90 - currentHome.lat) / 180) * 100}%`;
    els.scanMapMarkers?.append(marker);
    els.scanMap?.toggleAttribute('data-empty', false);
  } else {
    updateTask('home', 'active', `Sampling ${records.length.toLocaleString()} points…`);
  }

  // Step 4: Cluster Trips (streams into the left timeline sidebar with zero map shift)
  const distinctTrips = trips.filter((t) => t.category === 'distinct_trip');
  const displayTrips = distinctTrips.length > 0 ? distinctTrips : trips;
  const tripSummary = `${distinctTrips.length} distinct trip${distinctTrips.length === 1 ? '' : 's'}`;
  updateTask('trips', 'active', tripSummary);

  if (displayTrips.length > 0) {
    if (!state.previewTrip) {
      state.previewTrip = displayTrips[0];
      renderFocusedTrip(state.previewTrip);
    }
    renderSidebarTimeline(displayTrips, { interactive: false, scanning: true });
  }
}

async function runScanPipeline({ sourceLabel, staticEntries = null, dirHandle = null, background = false }) {
  setBusy(true);
  if (els.libraryDrawer?.open) els.libraryDrawer.close();

  updateTask('connect', 'active', sourceLabel);
  const cachedFiles = await loadCachedFiles(sourceLabel).catch(() => new Map());

  // Fast-load from IndexedDB before walking the folder so trips & map appear immediately.
  if (cachedFiles.size > 0 && (state.records.length === 0 || state.sourceLabel !== sourceLabel)) {
    const cachedRecords = [];
    const cachedSkipReasons = {};
    let cachedSkipped = 0;
    for (const entry of cachedFiles.values()) {
      if (entry.ok && entry.record) {
        cachedRecords.push(entry.record);
      } else {
        cachedSkipped += 1;
        const reason = entry.reason || 'no_exif';
        cachedSkipReasons[reason] = (cachedSkipReasons[reason] || 0) + 1;
      }
    }
    if (cachedRecords.length > 0) {
      showFolderScan({
        records: cachedRecords,
        sourceLabel,
        scanMeta: { scanned: cachedFiles.size, skipped: cachedSkipped, skipReasons: cachedSkipReasons },
      });
    }
  }

  const preserveView =
    (background || cachedFiles.size > 0) &&
    state.records.length > 0 &&
    state.sourceLabel === sourceLabel;

  const records = [];
  const skipReasons = {};
  let scanned = 0;
  let skipped = 0;
  let newRecordsFound = 0;
  let discovered = staticEntries ? staticEntries.length : 0;
  let foldersWalked = 0;
  let walkDone = !dirHandle;
  let lastClusteredCount = 0;

  const startedAt = performance.now();
  let lastUpdate = startedAt;
  let lastMapFlush = startedAt;
  let lastClusterUpdate = startedAt;
  let lastCheckpoint = startedAt;

  if (!preserveView) {
    resetMapLocations();
    clearPhotoThumbCache();
  }
  state.fileLookup.clear();
  clearLiveVideoCache();

  const fileQueue = staticEntries
    ? [...staticEntries].sort((a, b) => entryPriorityScore(b) - entryPriorityScore(a))
    : [];
  let fileQueueHead = 0;

  if (staticEntries) {
    for (const item of fileQueue) {
      if (item.path) {
        const ref = item.file || item.handle;
        state.fileLookup.set(item.path, ref);
        if (isLiveVideoPath(item.path)) {
          state.liveVideoLookup.set(photoStemKey(item.path), ref);
        }
      }
    }
  }

  const bumpSkip = (reason) => {
    skipped += 1;
    skipReasons[reason] = (skipReasons[reason] || 0) + 1;
  };

  state.previewTrip = null;
  if (!preserveView) showScanProgress();
  updateTask('connect', 'done', sourceLabel);
  updateTask('home', 'pending', preserveView ? 'Showing saved Home Base' : '');
  updateTask('trips', 'pending', preserveView ? 'Showing saved trips' : '');
  updateScanTasks({ scanned, discovered, geotagged: records.length, foldersWalked, walkDone, syncing: preserveView });

  let pendingBatch = [];
  let checkpointChain = Promise.resolve();

  const flushCheckpoint = (force = false) => {
    if (pendingBatch.length === 0) return;
    const now = performance.now();
    if (!force && pendingBatch.length < CHECKPOINT_BATCH_SIZE && now - lastCheckpoint < CHECKPOINT_INTERVAL_MS) {
      return;
    }
    const batch = pendingBatch;
    pendingBatch = [];
    lastCheckpoint = now;
    const meta = { scanned, total: Math.max(discovered, scanned), geotagged: records.length };
    checkpointChain = checkpointChain
      .then(() => saveScanProgressBatch(sourceLabel, batch, meta))
      .catch(() => {});
  };

  // Wakeup mechanism so scanner workers sleep only when queue is temporarily empty during walking
  let waiters = [];
  const notifyScanners = () => {
    if (waiters.length === 0) return;
    const wake = waiters;
    waiters = [];
    for (const resolve of wake) resolve();
  };
  const waitForWork = () =>
    new Promise((resolve) => {
      waiters.push(resolve);
    });

  // 1. Concurrent dual-lane directory walkers: interleave library (newest-year-first)
  //    and upload/ simultaneously so recent un-migrated Immich uploads (e.g. Japan)
  //    stream in immediately alongside organized library years.
  const walkPromise = dirHandle
    ? (async () => {
        const dirQueue = [{ handle: dirHandle, prefix: '', score: 10000 }];
        const uploadQueue = [];
        let activeWalkers = 0;
        let pickUploadNext = false;

        const popBestFrom = (queue) => {
          let bestIdx = 0;
          let bestScore = queue[0].score;
          for (let i = 1; i < queue.length; i++) {
            if (queue[i].score > bestScore) {
              bestScore = queue[i].score;
              bestIdx = i;
            }
          }
          const [picked] = queue.splice(bestIdx, 1);
          return picked;
        };

        const popBestDir = () => {
          if (uploadQueue.length > 0 && dirQueue.length > 0) {
            pickUploadNext = !pickUploadNext;
            return pickUploadNext ? uploadQueue.shift() : popBestFrom(dirQueue);
          }
          if (dirQueue.length > 0) return popBestFrom(dirQueue);
          return uploadQueue.shift();
        };

        const hasQueuedDirs = () => dirQueue.length > 0 || uploadQueue.length > 0;

        await new Promise((resolve) => {
          const pumpWalk = () => {
            while (activeWalkers < WALK_CONCURRENCY && hasQueuedDirs()) {
              const current = popBestDir();
              activeWalkers += 1;
              (async () => {
                try {
                  foldersWalked += 1;
                  for await (const [name, handle] of current.handle.entries()) {
                    const relPath = current.prefix ? `${current.prefix}/${name}` : name;
                    if (handle.kind === 'directory') {
                      const entry = { handle, prefix: relPath, score: dirPriorityScore(relPath) };
                      if (/(^|\/)upload(\/|$)/i.test(relPath)) {
                        uploadQueue.push(entry);
                      } else {
                        dirQueue.push(entry);
                      }
                    } else if (handle.kind === 'file') {
                      discovered += 1;
                      const item = { handle, path: relPath };
                      state.fileLookup.set(relPath, handle);
                      if (isLiveVideoPath(relPath)) {
                        state.liveVideoLookup.set(photoStemKey(relPath), handle);
                      }
                      fileQueue.push(item);
                      notifyScanners();
                    }
                  }
                } catch {
                  // Ignore individual unreadable subfolders over NFS/macOS
                } finally {
                  activeWalkers -= 1;
                  if (hasQueuedDirs()) {
                    pumpWalk();
                  } else if (activeWalkers === 0) {
                    walkDone = true;
                    notifyScanners();
                    resolve();
                  }
                }
              })();
            }
            if (activeWalkers === 0 && !hasQueuedDirs()) {
              walkDone = true;
              notifyScanners();
              resolve();
            }
          };
          pumpWalk();
        });
      })()
    : Promise.resolve();

  // 2. Concurrent EXIF scan workers pulling from fileQueue in real time
  const workerCount = staticEntries ? Math.min(SCAN_CONCURRENCY, Math.max(1, discovered)) : SCAN_CONCURRENCY;

  const scanWorker = async () => {
    while (true) {
      let item = null;
      if (fileQueueHead < fileQueue.length) {
        item = fileQueue[fileQueueHead++];
      } else if (walkDone) {
        break;
      } else {
        await waitForWork();
        continue;
      }

      try {
        const cached = cachedFiles.get(item.path);
        if (cached && isCachedEntryMatch(cached, item.file || null)) {
          if (cached.ok && cached.record) {
            records.push(cached.record);
            queueMapLocation(cached.record.lat, cached.record.lon);
          } else {
            bumpSkip(cached.reason || 'no_exif');
          }
        } else {
          const kind = classifyFileExtension(item.path);
          if (kind !== 'supported_image') {
            bumpSkip(kind);
            pendingBatch.push({
              path: item.path,
              size: item.file ? item.file.size : null,
              lastModified: item.file ? item.file.lastModified : null,
              ok: false,
              reason: kind,
            });
          } else {
            const file = item.file ? item.file : await item.handle.getFile();
            if (cached && isCachedEntryMatch(cached, file)) {
              if (cached.ok && cached.record) {
                records.push(cached.record);
                queueMapLocation(cached.record.lat, cached.record.lon);
              } else {
                bumpSkip(cached.reason || 'no_exif');
              }
            } else {
              const res = await extractExifFromFile(file, item.path);
              if (res.ok) {
                newRecordsFound += 1;
                records.push(res.record);
                queueMapLocation(res.record.lat, res.record.lon);
                pendingBatch.push({
                  path: item.path,
                  size: file.size,
                  lastModified: file.lastModified,
                  ok: true,
                  record: res.record,
                });
              } else {
                const reason = res.reason || 'no_exif';
                bumpSkip(reason);
                if (reason !== 'read_error') {
                  pendingBatch.push({
                    path: item.path,
                    size: file.size,
                    lastModified: file.lastModified,
                    ok: false,
                    reason,
                  });
                }
              }
            }
          }
        }
      } catch {
        bumpSkip('read_error');
      }

      scanned += 1;
      flushCheckpoint(false);

      const now = performance.now();
      if (!preserveView && state.pendingMapPoints.length > 0 && now - lastMapFlush >= 200) {
        lastMapFlush = now;
        flushMapLocations();
      }
      if (now - lastUpdate >= 450) {
        lastUpdate = now;
        const stats = { scanned, discovered, foldersWalked, walkDone, elapsedMs: now - startedAt };
        updateScanTasks({ ...stats, geotagged: records.length, syncing: preserveView });
        if (!preserveView && now - lastClusterUpdate >= LIVE_CLUSTER_INTERVAL_MS && records.length !== lastClusteredCount) {
          lastClusterUpdate = now;
          lastClusteredCount = records.length;
          renderLiveClusterPreview(records);
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  };

  await Promise.all([walkPromise, ...Array.from({ length: workerCount }, () => scanWorker())]);
  const finalStats = {
    scanned, discovered, foldersWalked, walkDone: true, elapsedMs: performance.now() - startedAt, final: true,
  };
  updateScanTasks({ ...finalStats, geotagged: records.length, syncing: preserveView });
  if (!preserveView) flushMapLocations();
  updateTask('trips', 'active', 'Finalizing journeys');
  flushCheckpoint(true);
  await checkpointChain;

  const scan = { records, sourceLabel, scanMeta: { scanned, skipped, skipReasons } };
  try {
    if (records.length > 0) {
      const savedAt = await saveScan(scan);
      navigator.storage?.persist?.().catch(() => {});
      els.forgetScanBtn.hidden = false;
      els.cacheStatus.textContent = `Works offline · saved in this browser · ${new Date(savedAt).toLocaleDateString()}`;
    } else {
      await clearScanProgress().catch(() => {});
    }
  } catch {}
  const focusedKey = preserveView ? stableTripKey(state.visibleTrips[state.focusedIndex]) : null;
  setBusy(false);
  if (!preserveView || newRecordsFound > 0 || records.length !== state.records.length) {
    state.previewTrip = null;
    showFolderScan(scan, focusedKey);
  }
  if (preserveView) {
    const result = state.lastClusterResult;
    updateTask('home', 'done', els.navHomeLabel.textContent || 'No Home Base inferred');
    updateTask('trips', 'done', `${result?.trips.length ?? 0} trips`);
  }
  finishScanProgress();
  if (!preserveView) {
    if (records.length === 0) {
      setOnboardingStage('connect', {
        errorMsg: 'No geotagged photos found in that folder. Try another folder.',
      });
    } else if (!state.onboardingDismissed && !isHomeConfirmedForArchive(sourceLabel)) {
      setOnboardingStage('home');
    } else {
      setOnboardingStage('hidden');
    }
  }
}

async function processEntries(entries, sourceLabel) {
  await runScanPipeline({ sourceLabel, staticEntries: entries });
}

async function scanDirectoryHandle(dirHandle, { background = false } = {}) {
  await runScanPipeline({ sourceLabel: dirHandle.name, dirHandle, background });
  await updateReconnectButton(dirHandle, null);
}

async function handleOpenFolder() {
  if (typeof window.showDirectoryPicker !== 'function') {
    els.fallbackInput.click();
    return;
  }
  setBusy(true);
  updateTask('connect', 'active', 'Choose a photo folder');
  try {
    const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
    await saveFolderHandle(dirHandle).catch(() => {});
    state.savedFolderHandle = dirHandle;
    state.savedFolderPerm = 'granted';
    await updateReconnectButton(dirHandle, null);

    // Fast-load saved scan for this folder from IndexedDB before incremental sync.
    if (state.records.length === 0 || state.sourceLabel !== dirHandle.name) {
      const saved = await readScan().catch(() => null);
      if (saved && saved.sourceLabel === dirHandle.name && saved.records?.length > 0) {
        showFolderScan(saved);
      } else {
        const partial = await loadPartialScanFromCache(dirHandle.name).catch(() => null);
        if (partial && partial.records?.length > 0) showFolderScan(partial);
      }
    }

    const useBackground = state.records.length > 0 && state.sourceLabel === dirHandle.name;
    await scanDirectoryHandle(dirHandle, { background: useBackground });
  } catch (err) {
    setBusy(false);
    if (err?.name === 'AbortError') updateTask('connect', 'skipped', 'Folder selection cancelled');
    finishScanProgress();
    if (err?.name === 'AbortError') return;
    els.cacheStatus.textContent = `Could not open folder: ${err?.message || err}`;
  }
}

async function handleReconnectFolder() {
  const dirHandle = state.savedFolderHandle;
  if (!dirHandle) return;
  setBusy(true);
  updateTask('connect', 'active', dirHandle.name);
  try {
    let perm = 'granted';
    if (typeof dirHandle.queryPermission === 'function') {
      perm = await dirHandle.queryPermission({ mode: 'read' });
    }
    if (perm !== 'granted' && typeof dirHandle.requestPermission === 'function') {
      perm = await dirHandle.requestPermission({ mode: 'read' });
    }
    if (perm !== 'granted') {
      updateTask('connect', 'skipped', 'Folder access was not granted');
      setBusy(false);
      return;
    }
    state.savedFolderPerm = 'granted';
    // Fast-load from IndexedDB if nothing is rendered yet.
    if (state.records.length === 0) {
      const partial = await loadPartialScanFromCache(dirHandle.name).catch(() => null);
      if (partial && partial.records?.length > 0) showFolderScan(partial);
    }
    const needsScan =
      Boolean(state.interruptedProgress) ||
      state.records.length === 0 ||
      els.libraryDrawer?.open;
    if (needsScan) {
      const useBackground = state.records.length > 0 && state.sourceLabel === dirHandle.name;
      await scanDirectoryHandle(dirHandle, { background: useBackground });
    } else {
      setBusy(false);
      await updateReconnectButton(dirHandle, null);
      updateTask('connect', 'done', dirHandle.name);
      renderFocusedTrip();
    }
  } catch {
    setBusy(false);
    finishScanProgress();
  }
}

async function handleFallbackFiles(event) {
  const files = Array.from(event.target.files || []);
  if (files.length === 0) return;
  const firstRel = files[0].webkitRelativePath || '';
  const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'selected files';
  const entries = files.map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
  try {
    await processEntries(entries, folderName);
  } catch (err) {
    setBusy(false);
    finishScanProgress();
    els.cacheStatus.textContent = `Could not scan folder: ${err?.message || err}`;
  } finally {
    event.target.value = '';
  }
}

async function handleRunDemo() {
  setBusy(true);
  if (els.libraryDrawer?.open) els.libraryDrawer.close();
  try {
    const res = await fetch('./data/demo-photos.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const demoRecords = await res.json();
    state.fileLookup.clear();
    showFolderScan({
      records: demoRecords,
      sourceLabel: 'Sample Archive',
      scanMeta: { scanned: demoRecords.length, skipped: 0, skipReasons: {} },
    });
  } finally {
    setBusy(false);
  }
}

async function forgetSavedScan() {
  setBusy(true);
  try {
    await deleteScan();
    await updateReconnectButton(null, null);
    state.records = [];
    state.visibleTrips = [];
    state.lastClusterResult = null;
    state.onboardingDismissed = false;
    markHomeConfirmedForArchive(null);
    els.forgetScanBtn.hidden = true;
    els.cacheStatus.textContent = 'Saved scan removed.';
    renderHome([], readClusteringOptions());
    renderFocusedTrip();
  } finally {
    setBusy(false);
    setOnboardingStage('connect');
  }
}

function showFolderScan({ records, sourceLabel, scanMeta }, focusedKey = null) {
  Object.assign(state, { records, sourceLabel, scanMeta, sidebarMode: 'trips', sidebarActiveSubKey: null });
  state.focusedIndex = 0;
  syncIntroOnboarding();
  renderMapLocations(records);
  renderClustering(focusedKey);
}

function tripToMarkdownDraft(trip) {
  const prompts = generateHeuristicQuestions(trip, state.osmCache);
  const publishGate = evaluatePublishGate(trip, state.semanticTags);
  const places = [...new Set((trip.segments || []).map((s) => s.place?.country || s.place?.shortLabel).filter(Boolean))];
  const stopLines = (trip.segments || []).flatMap((seg) => [
    `    - name: "${seg.place?.shortLabel || 'Stop'}"`,
    `      start: '${seg.startDay}'`,
    `      end: '${seg.endDay}'`,
    `      days: ${seg.observedDays}`,
  ]);

  const lines = [
    '---',
    `title: "${trip.destinationLabel}"`,
    `description: "Field notes from ${trip.startDay} to ${trip.endDay} (${trip.durationDays} days)."`,
    `publish_date: '${trip.startDay}'`,
    'published: false',
    'draft: true',
    `publish_gate: ${publishGate.status}`,
    ...(publishGate.flagged.length
      ? [
          'publish_warnings:',
          ...publishGate.flagged.map((f) => `  - "${f.filename}: ${f.reasons.join(', ')}"`),
        ]
      : []),
    'tags:',
    '  - travel',
    'places:',
    ...(places.length ? places.map((p) => `  - "${p}"`) : [`  - "${trip.destinationLabel}"`]),
    'trip:',
    `  id: ${trip.startDay}_${trip.endDay}`,
    `  start: '${trip.startDay}'`,
    `  end: '${trip.endDay}'`,
    `  duration_days: ${trip.durationDays}`,
    `  photos: ${trip.awayPhotoCount}`,
    '  stops:',
    ...stopLines,
    ...(trip.colorProfile
      ? [
          'color:',
          `  v: ${trip.colorProfile.v}`,
          `  temperature: ${trip.colorProfile.temperature}`,
          `  neutral: ${trip.colorProfile.neutral}`,
          ...(trip.colorProfile.candidates?.length
            ? [
                `  chosen: ${trip.colorProfile.chosen || 'none'}`,
                '  candidates:',
                ...trip.colorProfile.candidates.map((c) => `    - { id: ${c.id}, h: ${c.h}, c: ${c.c} }`),
              ]
            : []),
        ]
      : []),
    '---',
    '',
    '## Overview',
    '',
    `${trip.itinerary} · ${trip.durationDays} days · ${trip.awayPhotoCount} photos across ${trip.observedAwayDays} observed days.`,
    '',
    '## Reflection Prompts',
    '',
    ...prompts.map((q) => `- ${q}`),
    '',
    '## Stops',
    '',
    '| # | Place | Dates | Days | Role | Photos |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const seg of trip.segments) {
    const dates = seg.startDay === seg.endDay ? seg.startDay : `${seg.startDay} .. ${seg.endDay}`;
    lines.push(
      `| ${seg.order} | ${seg.place.label} | ${dates} | ${seg.observedDays} | ${ROLE_LABELS[seg.role] || seg.role} | ${seg.photoCount} |`
    );
  }
  return lines.join('\n');
}

function showReconnectToastIfNeeded() {
  if (!els.reconnectToast || state.reconnectToastDismissed || state.records.length === 0) return;
  if (hasLivePhotoAccess()) {
    els.reconnectToast.hidden = true;
    return;
  }
  const folderName = state.savedFolderHandle?.name || state.sourceLabel || 'photo folder';
  if (els.reconnectToastText) {
    els.reconnectToastText.textContent = `Reconnect "${folderName}" to load photo thumbnails.`;
  }
  if (els.heroReconnectBtn) {
    els.heroReconnectBtn.textContent = state.savedFolderHandle ? `Reconnect "${folderName}"` : 'Reconnect folder';
    els.heroReconnectBtn.hidden = false;
    els.heroReconnectBtn.disabled = state.busy;
  }
  els.reconnectToast.hidden = false;
}

function photoStemKey(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  const dot = filePath.lastIndexOf('.');
  const slash = filePath.lastIndexOf('/');
  const stem = dot > slash ? filePath.slice(0, dot) : filePath;
  return stem.toLowerCase();
}

function isLiveVideoPath(filePath) {
  return typeof filePath === 'string' && /\.(mov|mp4|m4v)$/i.test(filePath);
}

function clearLiveVideoCache() {
  stopActiveLiveTile();
  for (const url of state.liveVideoUrlCache.values()) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  state.liveVideoUrlCache.clear();
  state.liveVideoLookup.clear();
  state.liveVideoMisses.clear();
}

async function resolveLiveVideoFile(photoPath) {
  const stem = photoStemKey(photoPath);
  if (!stem || state.liveVideoMisses.has(stem)) return null;
  const direct = state.liveVideoLookup.get(stem);
  if (direct) {
    try {
      return typeof direct.getFile === 'function' ? await direct.getFile() : direct;
    } catch {
      return null;
    }
  }
  if (!state.savedFolderHandle || state.savedFolderPerm !== 'granted') return null;
  // Probe sibling .MOV / .mov / .MP4 / .mp4 beside the photo in the granted folder
  const parts = String(photoPath).split('/').filter(Boolean);
  if (parts.length === 0) return null;
  const filename = parts.pop();
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  try {
    let dir = state.savedFolderHandle;
    for (const seg of parts) {
      dir = await dir.getDirectoryHandle(seg);
    }
    for (const ext of ['.MOV', '.mov', '.MP4', '.mp4']) {
      try {
        const fh = await dir.getFileHandle(base + ext);
        state.liveVideoLookup.set(stem, fh);
        return await fh.getFile();
      } catch {}
    }
  } catch {}
  state.liveVideoMisses.add(stem);
  return null;
}

async function getLiveVideoUrl(photoPath) {
  const stem = photoStemKey(photoPath);
  if (!stem) return null;
  if (state.liveVideoUrlCache.has(stem)) {
    return state.liveVideoUrlCache.get(stem);
  }
  const file = await resolveLiveVideoFile(photoPath);
  if (!file) return null;
  if (state.liveVideoUrlCache.size >= 24) {
    const oldestKey = state.liveVideoUrlCache.keys().next().value;
    if (oldestKey) {
      try { URL.revokeObjectURL(state.liveVideoUrlCache.get(oldestKey)); } catch {}
      state.liveVideoUrlCache.delete(oldestKey);
    }
  }
  const url = URL.createObjectURL(file);
  state.liveVideoUrlCache.set(stem, url);
  return url;
}

function attachLiveMediaElements(tile) {
  if (tile.dataset.hasLive === '1') return;
  tile.dataset.hasLive = '1';
  if (!tile.querySelector('.mosaic-tile-video')) {
    const video = document.createElement('video');
    video.className = 'mosaic-tile-video';
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.preload = 'none';
    video.setAttribute('aria-hidden', 'true');
    tile.appendChild(video);
  }
  if (!tile.querySelector('.mosaic-live-badge')) {
    const badge = document.createElement('span');
    badge.className = 'mosaic-live-badge mono';
    badge.textContent = 'LIVE';
    tile.appendChild(badge);
  }
}

function stopActiveLiveTile() {
  const prev = state.activeLiveTile;
  if (!prev) return;
  state.activeLiveTile = null;
  prev.classList.remove('is-live-playing');
  const v = prev.querySelector('.mosaic-tile-video');
  if (v) {
    try { v.pause(); } catch {}
  }
}

async function activateLiveTile(tile) {
  if (!tile || tile.dataset.hasLive !== '1') return;
  if (state.activeLiveTile === tile) return;
  stopActiveLiveTile();
  state.activeLiveTile = tile;
  const photoPath = tile.dataset.photoPath;
  const url = await getLiveVideoUrl(photoPath);
  if (!url || state.activeLiveTile !== tile || !tile.isConnected) return;
  const video = tile.querySelector('.mosaic-tile-video');
  if (!video) return;
  if (video.src !== url) {
    video.src = url;
  }
  try {
    await video.play();
    if (state.activeLiveTile === tile) {
      tile.classList.add('is-live-playing');
    } else {
      video.pause();
    }
  } catch {
    tile.classList.remove('is-live-playing');
  }
}

function setupLiveFocusObserver(container) {
  stopActiveLiveTile();
  state.hoveredLiveTile = null;
  if (state.liveFocusObserver) {
    state.liveFocusObserver.disconnect();
    state.liveFocusObserver = null;
  }
  if (typeof IntersectionObserver === 'undefined') return;

  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const visibleTiles = new Set();

  const pickFocusLiveTile = () => {
    if (state.hoveredLiveTile && state.hoveredLiveTile.isConnected && state.hoveredLiveTile.dataset.hasLive === '1') {
      void activateLiveTile(state.hoveredLiveTile);
      return;
    }
    if (reducedMotion) {
      stopActiveLiveTile();
      return;
    }
    const vh = window.innerHeight || 900;
    const stickyTop = Math.min(360, vh * 0.4);
    const bandCenter = stickyTop + (vh - stickyTop) * 0.45;
    let bestTile = null;
    let bestDist = Infinity;
    for (const tile of visibleTiles) {
      if (!tile.isConnected || tile.dataset.hasLive !== '1') continue;
      const rect = tile.getBoundingClientRect();
      if (rect.bottom <= stickyTop || rect.top >= vh) continue;
      const center = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(center - bandCenter);
      if (dist < bestDist) {
        bestDist = dist;
        bestTile = tile;
      }
    }
    if (bestTile) {
      void activateLiveTile(bestTile);
    } else {
      stopActiveLiveTile();
    }
  };

  let probeCount = 0;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const tile = entry.target;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
          visibleTiles.add(tile);
          // On warm reload (no walk yet), opportunistically probe visible tiles for companion .MOV
          if (
            tile.dataset.hasLive !== '1' &&
            state.liveVideoLookup.size === 0 &&
            hasLivePhotoAccess() &&
            probeCount < 16
          ) {
            const p = tile.dataset.photoPath;
            if (p && !state.liveVideoMisses.has(photoStemKey(p))) {
              probeCount += 1;
              resolveLiveVideoFile(p).then((file) => {
                if (file && tile.isConnected) {
                  attachLiveMediaElements(tile);
                  pickFocusLiveTile();
                }
              });
            }
          }
        } else {
          visibleTiles.delete(tile);
        }
      }
      pickFocusLiveTile();
    },
    { threshold: [0, 0.35, 0.7] },
  );

  for (const tile of container.querySelectorAll('.mosaic-tile')) {
    observer.observe(tile);
  }
  state.liveFocusObserver = observer;
  container._pickFocusLiveTile = pickFocusLiveTile;
}

function openLightbox(photoPath, caption) {
  const handle = getPhotoSource(photoPath);
  els.lightboxCaption.textContent = caption;
  els.lightboxImg.removeAttribute('src');
  els.lightboxImg.hidden = false;
  if (els.lightboxVideo) {
    els.lightboxVideo.pause();
    els.lightboxVideo.removeAttribute('src');
    els.lightboxVideo.hidden = true;
  }
  els.photoLightbox.showModal();
  requestPhotoThumb(photoPath, handle, (err, url) => {
    if (!err && url) els.lightboxImg.src = url;
  });
  if (els.lightboxVideo && (state.liveVideoLookup.has(photoStemKey(photoPath)) || hasLivePhotoAccess())) {
    getLiveVideoUrl(photoPath).then((videoUrl) => {
      if (!videoUrl || !els.photoLightbox.open) return;
      els.lightboxVideo.src = videoUrl;
      els.lightboxVideo.hidden = false;
      els.lightboxImg.hidden = true;
      els.lightboxVideo.play().catch(() => {});
    });
  }
}

function samplePhotosEvenly(photos, count) {
  if (photos.length <= count) return photos;
  const out = [];
  const step = (photos.length - 1) / (count - 1);
  for (let i = 0; i < count; i += 1) {
    out.push(photos[Math.round(i * step)]);
  }
  return out;
}

function buildMosaicTile(photo, placeLabel, onImageLoaded, { isHero = false } = {}) {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'mosaic-tile' + (isHero ? ' is-hero' : '');

  tile.dataset.photoPath = photo.path;
  const captionText = `${photo.timestamp || photo.day} · ${placeLabel}${photo.filename ? ` · ${photo.filename}` : ''}`;
  tile.title = captionText;

  const img = document.createElement('img');
  img.alt = `${placeLabel} (${photo.day})`;
  img.decoding = 'async';
  img.addEventListener('load', () => {
    if (onImageLoaded) onImageLoaded(img);
  }, { once: true });
  tile.appendChild(img);

  if (state.liveVideoLookup.has(photoStemKey(photo.path))) {
    attachLiveMediaElements(tile);
  }

  const cap = document.createElement('span');
  cap.className = 'mosaic-tile-caption';
  cap.textContent = photo.day;
  tile.appendChild(cap);

  tile.addEventListener('mouseenter', () => {
    if (tile.dataset.hasLive === '1') {
      state.hoveredLiveTile = tile;
      void activateLiveTile(tile);
    }
  });
  tile.addEventListener('mouseleave', () => {
    if (state.hoveredLiveTile === tile) {
      state.hoveredLiveTile = null;
      const wrap = tile.closest('.focus-sections');
      wrap?._pickFocusLiveTile?.();
    }
  });

  tile.addEventListener('click', () => {
    if (tile.dataset.thumbNeedsReconnect === '1' && !hasLivePhotoAccess()) {
      if (state.savedFolderHandle) handleReconnectFolder();
      else handleOpenFolder();
      return;
    }
    openLightbox(photo.path, captionText);
  });
  state.mosaicObserver?.observe(tile);
  return tile;
}

function updatePagerUI() {
  // Top-nav pager was removed; arrow-key navigation remains active in keydown handler.
}

function focusTripAt(index, { push = true } = {}) {
  if (state.navLocked || state.visibleTrips.length === 0) return;
  const clamped = Math.max(0, Math.min(state.visibleTrips.length - 1, index));
  state.focusedIndex = clamped;
  state.sidebarActiveSubKey = null;
  state.activeMosaicFilter = null;
  renderFocusedTrip();
  renderTripsIndex();
  syncUrlState({ push });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateNavCaptionForSection(trip, seg = null, dayLabel = null) {
  if (!els.tripHeroCaption || !trip) return;
  const titleEl = els.tripHeroCaption.querySelector('.trip-focus-title');
  const eyebrowEl = els.tripHeroCaption.querySelector('.trip-eyebrow');
  if (!titleEl || !eyebrowEl) return;
  if (!seg) {
    const t = formatCleanTripTitle(trip);
    titleEl.textContent = t;
    titleEl.title = t;
    eyebrowEl.textContent = formatHumanDateRange(trip.startDay, trip.endDay);
    return;
  }
  const stopName = formatCleanSubTripTitle(seg, state.osmCache);
  const label = dayLabel ? `${stopName} · ${dayLabel}` : stopName;
  titleEl.textContent = label;
  titleEl.title = label;
  eyebrowEl.textContent = dayLabel ? '' : formatHumanDateRange(seg.startDay, seg.endDay);
}

function renderFocusedTrip(previewTrip = null) {
  if (state.activeReflectionCleanup) {
    state.activeReflectionCleanup();
    state.activeReflectionCleanup = null;
  }
  state.focusedTripWork?.abort();
  state.focusedTripWork = null;
  if (state.mosaicObserver) {
    state.mosaicObserver.disconnect();
  }
  if (state.scrollSpyObserver) {
    state.scrollSpyObserver.disconnect();
    state.scrollSpyObserver = null;
  }
  if (state.scrollSpyTimer) {
    clearTimeout(state.scrollSpyTimer);
    state.scrollSpyTimer = null;
  }
  state.scrollSpySegIdx = null;

  const trips = state.visibleTrips;
  updatePagerUI();

  if (!previewTrip && trips.length === 0) {
    if (!state.osmResolving) updateTask('osm', 'skipped', 'No focused trip');
    updateTask('llm', 'skipped', 'No focused trip');
    els.tripFocus.hidden = true;
    if (els.tripHeroCaption) {
      els.tripHeroCaption.hidden = true;
      els.tripHeroCaption.replaceChildren();
    }
    updateMapFraming(null);
    return;
  }

  els.tripFocus.hidden = false;
  els.tripFocus.replaceChildren();

  const trip = previewTrip || trips[state.focusedIndex] || trips[0];
  const tripKey = stableTripKey(trip);
  setTheme(els.themeSelect.value, tripKey);
  updateMapFraming(trip);

  const header = document.createElement('header');
  header.className = 'trip-focus-header';

  const eyebrow = document.createElement('p');
  eyebrow.className = 'trip-eyebrow';
  const dateStr = formatHumanDateRange(trip.startDay, trip.endDay);
  eyebrow.textContent = dateStr;
  eyebrow.title = `${dateStr} · ${trip.durationDays} day${trip.durationDays === 1 ? '' : 's'} · ${trip.awayPhotoCount.toLocaleString()} photo${trip.awayPhotoCount === 1 ? '' : 's'}`;

  const title = document.createElement('h1');
  title.className = 'trip-focus-title';
  title.textContent = formatCleanTripTitle(trip);
  title.title = title.textContent;

  const itinerary = document.createElement('p');
  itinerary.className = 'trip-focus-itinerary';
  itinerary.textContent = trip.itinerary || trip.destinationLabel;
  itinerary.title = itinerary.textContent;

  const actions = document.createElement('div');
  actions.className = 'trip-focus-actions';

  const addRefBtn = document.createElement('button');
  addRefBtn.type = 'button';
  addRefBtn.className = 'text-link';
  addRefBtn.textContent = '+ Add reflection';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'text-link';
  copyBtn.textContent = 'Copy Markdown';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(tripToMarkdownDraft(trip));
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy Markdown'; }, 1400);
    } catch {}
  });

  const allTripsLink = document.createElement('button');
  allTripsLink.type = 'button';
  allTripsLink.className = 'text-link';
  allTripsLink.textContent = `All trips (${trips.length})`;
  allTripsLink.addEventListener('click', () => {
    els.tripsDrawer.showModal();
    syncUrlState({ push: false });
  });

  actions.append(addRefBtn, copyBtn, allTripsLink);

  const reflectionCtrl = previewTrip ? null : createReflectionSection(trip, {
    osmCache: state.osmCache,
    allowOnnxDownload: () => state.localFirstMode === 'full',
    onLockNav: (locked) => {
      state.navLocked = locked;
      updatePagerUI();
    },
    onCountChanged: async () => {
      state.reflectionCounts = await loadReflectionCounts().catch(() => new Map());
      renderTripsIndex();
    },
  });
  state.activeReflectionCleanup = reflectionCtrl?.destroy;
  state.activeReflectionCtrl = reflectionCtrl;
  addRefBtn.addEventListener('click', () => reflectionCtrl?.openComposer());

  const row = document.createElement('div');
  row.className = 'trip-hero-row';

  const identity = document.createElement('div');
  identity.className = 'trip-hero-identity';
  identity.append(title, eyebrow);

  row.append(identity);
  header.append(row);
  if (els.tripHeroCaption) {
    els.tripHeroCaption.replaceChildren(header);
    els.tripHeroCaption.hidden = false;
  } else {
    els.tripFocus.appendChild(header);
  }

  const reflectionsCard = document.createElement('section');
  reflectionsCard.className = 'trip-reflections-card';
  reflectionsCard.setAttribute('aria-label', 'Trip narrative and reflections');
  const narrative = document.createElement('p');
  narrative.className = 'trip-narrative';
  narrative.textContent = buildTripPreview(trip, state.osmCache);
  narrative.hidden = !narrative.textContent;
  reflectionsCard.appendChild(narrative);
  if (reflectionCtrl) {
    const footerActions = reflectionCtrl.element.querySelector('.narrative-editor-footer, .reflection-actions');
    if (footerActions) footerActions.appendChild(copyBtn);
    reflectionsCard.appendChild(reflectionCtrl.element);
  }
  els.tripFocus.appendChild(reflectionsCard);

  void synthesizeFocusedTrip(trip, reflectionCtrl, { title, itinerary, narrative });
  if (previewTrip) return;

  // Adaptive color sampling once thumbnails load for this trip
  const loadedImgs = [];
  let themeSampled = false;
  const onTileImageLoaded = (img) => {
    loadedImgs.push(img);
    if (!themeSampled && loadedImgs.length >= 2) {
      themeSampled = true;
      updateAdaptiveThemeForTrip(tripKey, loadedImgs);
    } else if (!themeSampled && loadedImgs.length === 1) {
      setTimeout(() => {
        if (!themeSampled && loadedImgs.length > 0) {
          themeSampled = true;
          updateAdaptiveThemeForTrip(tripKey, loadedImgs);
        }
      }, 600);
    }
  };

  state.activeMosaicFilter = null;
  applyMapDotFilter(null);

  const sectionsWrap = document.createElement('div');
  sectionsWrap.className = 'focus-sections';

  const renderSections = (filter = null) => {
    state.subSectionWork?.abort();
    state.subSectionWork = null;
    computeGraph.setRoute(
      {
        tripKey,
        tripIndex: state.focusedIndex,
        stop: filter ? filter.segIdx : null,
        day: filter?.kind === 'day' ? filter.day : null,
      },
      { cancelStaleTypes: ['sub-synthesis'] },
    );
    if (state.mosaicObserver) state.mosaicObserver.disconnect();
    state.mosaicObserver = createMosaicObserver((p) => getPhotoSource(p), {
      onUnavailable: (_path, err) => {
        if (!hasLivePhotoAccess() || err?.message === 'No file handle' || err?.name === 'NotAllowedError') {
          showReconnectToastIfNeeded();
        }
      },
    });
    sectionsWrap.replaceChildren();

    // Reconnect prompting lives in the floating #reconnect-toast (no inline mosaic banner).

    for (let segIdx = 0; segIdx < trip.segments.length; segIdx++) {
      if (filter && filter.segIdx !== segIdx) continue;
      const seg = trip.segments[segIdx];
      const sec = document.createElement('section');
      sec.className = 'focus-segment';
      sec.dataset.segmentIdx = String(segIdx);

      const head = document.createElement('div');
      head.className = 'focus-segment-head';

      const subKey = filter?.kind === 'day'
        ? `${tripKey}|day|${segIdx}|${filter.day}`
        : `${tripKey}|stop|${segIdx}`;
      const cachedSub = state.subSynthesisCache.get(subKey);

      const segTitle = document.createElement('h2');
      segTitle.className = 'focus-segment-title';
      segTitle.textContent = cachedSub?.title
        || (filter?.kind === 'day'
          ? `${seg.place.shortLabel || seg.place.label} · ${filter.dayLabel}`
          : formatCleanSubTripTitle(seg, state.osmCache));

      const segMeta = document.createElement('span');
      segMeta.className = 'focus-segment-meta';

      const rawPhotos =
        filter?.kind === 'day'
          ? (seg.photos || []).filter(
              (p) => (p.day || (p.timestamp ? String(p.timestamp).slice(0, 10) : seg.startDay)) === filter.day,
            )
          : seg.photos || [];

      const segDates =
        filter?.kind === 'day'
          ? ''
          : formatHumanDateRange(seg.startDay, seg.endDay, { includeYear: false });
      segMeta.textContent = segDates;
      segMeta.title = `${formatHumanDateRange(seg.startDay, seg.endDay)} · ${rawPhotos.length} photo${rawPhotos.length === 1 ? '' : 's'}`;

      if (filter) {
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'text-link';
        resetBtn.textContent = 'Show all';
        resetBtn.style.marginLeft = '12px';
        resetBtn.addEventListener('click', () => {
          state.sidebarActiveSubKey = null;
          state.activeMosaicFilter = null;
          applyMapDotFilter(null);
          renderSections(null);
          if (state.sidebarMode === 'trip-detail') syncSidebarDetailSelection(trip, null);
        });
        segMeta.appendChild(resetBtn);
      }

      head.append(segTitle, segMeta);
      sec.appendChild(head);

      // Apply deterministic per-section OKLCH accent vars from cached worker colors
      const applySectionColor = () => {
        const secColors = rawPhotos.map((p) => getCachedPhotoColor(p.path)).filter(Boolean);
        const allTripPhotos = (trip.segments || []).flatMap((s) => s.photos || []);
        const tripColors = allTripPhotos.map((p) => getCachedPhotoColor(p.path)).filter(Boolean);
        const tripProfile = tripColors.length
          ? aggregateColorProfile(tripColors, { expectedPhotoCount: allTripPhotos.length })
          : getTripColorProfile(tripKey);
        if (tripProfile) {
          trip.colorProfile = tripProfile;
          setTripColorProfile(tripKey, tripProfile);
        }
        const secProfile = secColors.length
          ? aggregateColorProfile(secColors, { expectedPhotoCount: rawPhotos.length })
          : null;
        if (secProfile) sec.dataset.colorProfile = JSON.stringify(secProfile);
        const resolved = resolveSectionColorVars(secProfile, tripProfile);
        if (resolved) {
          sec.style.setProperty('--section-hue', String(resolved.hue));
          sec.style.setProperty('--section-chroma', String(resolved.chroma));
          sec.dataset.sectionThemed = '1';
        } else {
          sec.style.removeProperty('--section-hue');
          sec.style.removeProperty('--section-chroma');
          delete sec.dataset.sectionThemed;
        }
      };
      applySectionColor();

      const segNarration = document.createElement('p');
      segNarration.className = 'focus-segment-narration';
      // Only show section narration when synthesized LLM prose exists (don't restate segment meta)
      const initialNarration =
        cachedSub?.source && cachedSub.source !== 'offline-geo' ? cachedSub.narration : '';
      segNarration.textContent = initialNarration;
      segNarration.hidden = !initialNarration;
      sec.appendChild(segNarration);

      if (filter) {
        void synthesizeFocusedSubSection(trip, seg, segIdx, filter, rawPhotos, {
          subKey,
          segTitle,
          segNarration,
        });
      }

      const availablePhotos = rawPhotos.filter((p) => Boolean(p.path));

      if (availablePhotos.length > 0) {
        const tiledWrap = document.createElement('div');
        tiledWrap.className = 'mosaic-tiled-wrap';

        const appendTiledRows = (photosSlice, rowOffset) => {
          const rows = layoutTiledMosaic(photosSlice, { rowOffset });
          for (const row of rows) {
            const rowEl = document.createElement('div');
            rowEl.className = `mosaic-row is-${row.heightTier}`;
            for (const col of row.columns) {
              const colEl = document.createElement('div');
              colEl.className = 'mosaic-col';
              colEl.style.flex = `${col.weight} 1 0%`;
              for (const p of col.items) {
                const tileEl = buildMosaicTile(
                  p,
                  seg.place.shortLabel,
                  (img) => {
                    onTileImageLoaded(img);
                    applySectionColor();
                  },
                  { isHero: col.isHero },
                );
                colEl.appendChild(tileEl);
                state.liveFocusObserver?.observe(tileEl);
              }
              rowEl.appendChild(colEl);
            }
            tiledWrap.appendChild(rowEl);
          }
          return rows.length;
        };

        const INITIAL_COUNT = filter ? 14 : 9;
        const BATCH_SIZE = 14;
        const shown = new Set();
        const initial = samplePhotosEvenly(availablePhotos, INITIAL_COUNT);
        initial.forEach((p) => shown.add(p.path));
        let renderedRows = appendTiledRows(initial, 0);
        sec.appendChild(tiledWrap);

        const remaining = availablePhotos.filter((p) => !shown.has(p.path));
        if (remaining.length > 0) {
          let cursor = 0;
          const moreRow = document.createElement('div');
          moreRow.className = 'mosaic-more-row';
          const moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'text-link';
          const updateLabel = () => {
            const left = remaining.length - cursor;
            if (left <= 0) {
              moreRow.remove();
              return;
            }
            moreBtn.textContent = 'Show more';
            moreBtn.title = `Show ${Math.min(BATCH_SIZE, left)} more (${left} remaining)`;
          };
          updateLabel();
          moreBtn.addEventListener('click', () => {
            const slice = remaining.slice(cursor, cursor + BATCH_SIZE);
            renderedRows += appendTiledRows(slice, renderedRows);
            cursor += slice.length;
            updateLabel();
          });
          moreRow.appendChild(moreBtn);
          sec.appendChild(moreRow);
        }
      }

      sectionsWrap.appendChild(sec);
    }

    setupLiveFocusObserver(sectionsWrap);

    // Progressive scroll-spy: when viewing the full trip (!filter), scrolling through
    // segments auto-selects the active sidebar stop/days and smoothly zooms/filters the map.
    if (state.scrollSpyObserver) {
      state.scrollSpyObserver.disconnect();
      state.scrollSpyObserver = null;
    }
    if (!filter && typeof IntersectionObserver !== 'undefined' && (trip.segments?.length || 0) > 1) {
      const segEls = [...sectionsWrap.querySelectorAll('.focus-segment[data-segment-idx]')];
      const visibleRatios = new Map();
      const applyScrollSpy = (segIdx) => {
        if (state.activeMosaicFilter) return;
        if (state.scrollSpySegIdx === segIdx) return;
        state.scrollSpySegIdx = segIdx;
        if (state.scrollSpyTimer) clearTimeout(state.scrollSpyTimer);
        state.scrollSpyTimer = setTimeout(() => {
          if (state.activeMosaicFilter) return;
          if (segIdx === null) {
            applyMapDotFilter(null);
            updateNavCaptionForSection(trip, null);
            if (state.sidebarMode === 'trip-detail') syncSidebarDetailSelection(trip, 'trip');
            return;
          }
          const seg = trip.segments?.[segIdx];
          if (!seg) return;
          const segKey = `seg:${segIdx}`;
          if (state.sidebarMode === 'trip-detail') {
            syncSidebarDetailSelection(trip, segKey);
          }
          updateNavCaptionForSection(trip, seg);
          applyMapDotFilter(seg.photos || [], { lat: seg.centroidLat, lon: seg.centroidLon });
        }, 140);
      };

      state.scrollSpyObserver = new IntersectionObserver(
        (entries) => {
          if (state.activeMosaicFilter) return;
          for (const e of entries) {
            const idx = Number(e.target.dataset.segmentIdx);
            if (e.isIntersecting) visibleRatios.set(idx, e.intersectionRatio);
            else visibleRatios.delete(idx);
          }
          if (window.scrollY < 80) {
            applyScrollSpy(null);
            return;
          }
          let bestIdx = null;
          let bestRatio = -1;
          for (const [idx, ratio] of visibleRatios.entries()) {
            if (ratio > bestRatio) {
              bestRatio = ratio;
              bestIdx = idx;
            }
          }
          if (bestIdx !== null) {
            applyScrollSpy(bestIdx);
          }
        },
        { rootMargin: '-340px 0px -35% 0px', threshold: [0, 0.15, 0.4, 0.7] },
      );
      for (const el of segEls) state.scrollSpyObserver.observe(el);
    }
  };

  state.rerenderMosaic = renderSections;
  renderSections(null);
  els.tripFocus.appendChild(sectionsWrap);
}

function renderTripsIndex() {
  const trips = state.visibleTrips;
  els.tripsListIndex.replaceChildren();
  if (trips.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'sheet-sub';
    empty.textContent = 'No trips match this filter.';
    els.tripsListIndex.appendChild(empty);
    return;
  }

  trips.forEach((trip, idx) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'trip-index-row' + (idx === state.focusedIndex ? ' active' : '');

    const title = document.createElement('span');
    title.className = 'trip-index-title';
    title.textContent = formatCleanTripTitle(trip);

    const refCount = state.reflectionCounts.get(stableTripKey(trip)) || 0;
    const refNote = refCount > 0 ? ` · ${refCount} note${refCount === 1 ? '' : 's'}` : '';

    const meta = document.createElement('span');
    meta.className = 'trip-index-meta';
    meta.textContent = `${trip.startDay} · ${trip.durationDays}d · ${trip.awayPhotoCount} photos${refNote}`;

    row.append(title, meta);
    row.addEventListener('click', () => {
      els.tripsDrawer.close();
      focusTripAt(idx);
    });
    els.tripsListIndex.appendChild(row);
  });
  renderSidebarTimeline(state.visibleTrips, {
    interactive: true,
    activeIndex: state.focusedIndex,
  });
}

function renderHome(homeBases, opts) {
  if (homeBases.length === 0 && state.manualHome) {
    const { lat, lon } = state.manualHome;
    const place = lookupPlace(lat, lon, opts.gazetteer, opts.gazetteerRadiusKm, opts.osmCache);
    const coords = formatCoords(lat, lon);
    homeBases = [{
      lat, lon, basis: 'manual',
      label: place?.label ?? coords,
      shortLabel: place?.shortLabel ?? coords,
      startDay: '',
      endDay: '',
    }];
  }

  els.homeMap.toggleAttribute('data-empty', homeBases.length === 0 && state.mapCells.size === 0);
  els.statHomeSub.hidden = homeBases.length === 0;
  els.homeMapMarkers.replaceChildren();
  els.scanMapMarkers?.replaceChildren();
  if (homeBases.length === 0) {
    els.statHome.textContent = 'No home set';
    els.statHomeSub.textContent = '';
    updateNavHomeBase(null);
    return;
  }

  const currentHome = [...homeBases].sort((a, b) => (b.endDay || '').localeCompare(a.endDay || ''))[0];
  const basis = HOME_BASIS_LABELS[currentHome.basis] || currentHome.basis;
  const sinceNote = currentHome.startDay ? ` · since ${currentHome.startDay.slice(0, 7)}` : '';
  const subText = `${currentHome.label} · ${basis}${sinceNote}`;
  els.statHome.textContent = currentHome.shortLabel;
  els.statHomeSub.textContent = subText;
  updateNavHomeBase(currentHome, basis);

  const left = `${((currentHome.lon + 180) / 360) * 100}%`;
  const top = `${((90 - currentHome.lat) / 180) * 100}%`;
  const marker = document.createElement('span');
  marker.className = 'home-map-marker';
  marker.title = currentHome.label;
  marker.style.left = left;
  marker.style.top = top;
  els.homeMapMarkers.append(marker);

  if (els.scanMapMarkers) {
    const scanMarker = document.createElement('span');
    scanMarker.className = 'home-map-marker';
    scanMarker.title = `Home: ${currentHome.label}`;
    scanMarker.style.left = left;
    scanMarker.style.top = top;
    els.scanMapMarkers.append(scanMarker);
    if (!state.busy && state.mapFocusedTrip) {
      renderFocusedTripPins(computeTripBounds(state.mapFocusedTrip));
    }
  }
}

function setLlmPendingDot(el, pending) {
  if (!el) return;
  const existing = el.querySelector('.llm-pending-dot');
  if (pending) {
    if (!existing) {
      const dot = document.createElement('span');
      dot.className = 'llm-pending-dot';
      dot.title = 'Waiting on local LLM title/narration';
      dot.setAttribute('aria-hidden', 'true');
      el.appendChild(dot);
    }
  } else if (existing) {
    existing.remove();
  }
}

async function synthesizeFocusedTrip(trip, reflectionCtrl, { title, itinerary, narrative }) {
  const controller = new AbortController();
  state.focusedTripWork = controller;
  const { signal } = controller;
  if (state.osmResolving) return;
  const online = navigator.onLine;
  const allowOsm = state.localFirstMode !== 'strict' && online;
  const allowOnnxDownload = state.localFirstMode === 'full' && online;

  // Offline-first public landmarks pack: enrich matching stops immediately with 0 network calls
  let offlineLandmarkHits = 0;
  if (state.landmarks.length > 0) {
    for (const seg of trip.segments || []) {
      if (!isValidCoord(seg.centroidLat, seg.centroidLon)) continue;
      const key = geocodeCellKey(seg.centroidLat, seg.centroidLon);
      if (state.osmCache.get(key)?.enriched) continue;
      const lm = lookupOfflineLandmark(seg.centroidLat, seg.centroidLon, state.landmarks);
      if (lm) {
        state.osmCache.set(key, {
          key,
          name: seg.place?.shortLabel || lm.name,
          region: lm.region || seg.place?.region || null,
          country: seg.place?.country || null,
          landmark: lm.name,
          placeKind: lm.kind,
          source: 'offline-landmark',
          enriched: true,
        });
        offlineLandmarkHits += 1;
      }
    }
    if (offlineLandmarkHits > 0) {
      narrative.textContent = buildTripPreview(trip, state.osmCache);
      narrative.hidden = !narrative.textContent;
      reflectionCtrl?.refreshGeoContext(trip, state.osmCache);
      updateSidebarDetailTitlesInPlace(trip);
    }
  }

  const activeStop = state.activeMosaicFilter ? state.activeMosaicFilter.segIdx : null;
  const targets = allowOsm ? collectFocusedTripTargets(trip, state.osmCache, 8, { activeStop }) : [];

  if (targets.length > 0) {
    updateTask('llm', 'pending', 'Waiting for place context');
    updateTask('osm', 'active', `0 / ${targets.length} places`, 0);
    const deadline = AbortSignal.timeout(12000);
    const osmArtifact = await computeGraph.schedule({
      type: 'osm-place',
      scopeId: `${stableTripKey(trip)}:${activeStop ?? 'all'}`,
      scope: {
        tripKey: stableTripKey(trip),
        tripIndex: state.focusedIndex,
        stop: activeStop,
      },
      inputsHash: targets.map((t) => t.key).join('|'),
      modelId: 'nominatim',
      version: 'v69',
      cacheable: false,
      run: ({ signal: dagSignal }) =>
        resolvePlacesWithOsm(targets, state.osmCache, {
          signal: AbortSignal.any([signal, dagSignal, deadline]),
          onProgress: ({ done, total, resolved, entry }) => {
            if (signal.aborted || dagSignal.aborted) return;
            updateTask('osm', 'active', `${done} / ${total} places · ${resolved} resolved`, Math.floor(100 * done / total));
            if (!entry) return;

            let labelChanged = false;
            for (const segment of trip.segments || []) {
              const place = lookupPlace(
                segment.centroidLat, segment.centroidLon, state.gazetteer,
                Number(els.gazRadius?.value || 55), state.osmCache,
              );
              if (!place) continue;
              labelChanged ||= !segment.place?.matched && place.matched;
              segment.place = place;
            }
            if (labelChanged) {
              const stops = trip.segments.filter((segment) => segment.role !== 'transit_or_brief');
              const route = stops.length ? stops : trip.segments;
              const primary = route.find((segment) => segment.role === 'primary_destination') || route[0];
              if (primary?.place?.label) trip.destinationLabel = primary.place.label;
              trip.itinerary = route.map((segment) =>
                `${segment.place?.shortLabel || 'Stop'} (${segment.observedDays || 1}d)`).join(' → ');
              title.title = title.textContent = formatCleanTripTitle(trip);
              itinerary.title = itinerary.textContent = trip.itinerary;
              if (reflectionCtrl && state.sidebarMode !== 'trip-detail') renderTripsIndex();
            }
            updateSidebarDetailTitlesInPlace(trip);
            narrative.textContent = buildTripPreview(trip, state.osmCache);
            narrative.hidden = !narrative.textContent;
            reflectionCtrl?.refreshGeoContext(trip, state.osmCache);
          },
        }),
    }).catch(() => null);
    const result = osmArtifact?.value || null;
    if (signal.aborted) return;
    const outcome = deadline.aborted ? ' · Timed out' : result?.rateLimited ? ' · Rate limited' : '';
    updateTask('osm', result ? 'done' : 'failed', `${result?.resolved ?? 0} / ${targets.length} places resolved${outcome}`);
  } else {
    const osmReason =
      state.localFirstMode === 'strict'
        ? 'Strict offline mode · using bundled gazetteer'
        : online
        ? 'Place context cached locally'
        : 'Offline · using bundled gazetteer';
    updateTask('osm', allowOsm ? 'done' : 'skipped', osmReason);
  }

  if (allowOsm) {
    const { core } = computeTripHotspots(trip);
    if (core.length > 0 && !signal.aborted) {
      const apiDeadline = new AbortController();
      const apiTimer = setTimeout(() => apiDeadline.abort(), 2500);
      signal.addEventListener('abort', () => apiDeadline.abort(), { once: true });
      await computeGraph.schedule({
        id: `hotspot-api:${stableTripKey(trip)}`,
        type: 'hotspot-enrichment',
        recipeVersion: LLM_RECIPE_VERSION,
        inputsHash: core.map((h) => h.key).join(','),
        target: { tripKey: stableTripKey(trip), tripIndex: state.focusedIndex },
        signal: apiDeadline.signal,
        run: (s) => enrichHotspotsWithPublicApis(core, state.osmCache, { signal: s }),
      }).catch(() => null);
      clearTimeout(apiTimer);
      if (signal.aborted) return;
    }
  }

  const key = `${LLM_RECIPE_VERSION}\n${stableTripKey(trip)}\n${buildTripSummary(trip, state.osmCache)}`;
  let synthesis = state.synthesisCache.get(key);
  if (!synthesis) {
    setLlmPendingDot(title, true);
    updateTask('llm', 'active', 'Preparing local synthesis…');
    synthesis = await generateTripSynthesis(trip, {
      osmCache: state.osmCache,
      online,
      allowOnnxDownload,
      signal,
      onProgress: ({ message, progress }) => {
        if (!signal.aborted) updateTask('llm', 'active', message, progress);
      },
    });
    setLlmPendingDot(title, false);
    if (signal.aborted) return;
    if (synthesis.source !== 'offline-geo') {
      if (state.synthesisCache.size >= 30) state.synthesisCache.delete(state.synthesisCache.keys().next().value);
      state.synthesisCache.set(key, synthesis);
    }
  }
  title.title = title.textContent = synthesis.title;
  narrative.textContent = synthesis.draft;
  narrative.hidden = !synthesis.draft;
  updateSidebarDetailTitlesInPlace(trip, synthesis.title);
  reflectionCtrl?.setTripQuestions(synthesis.questions);
  if (synthesis.source === 'offline-geo') {
    updateTask('llm', 'skipped', 'Local geography fallback (no local LLM)', null, {
      modelName: 'offline-geo',
      metrics: { source: synthesis.source, questions: synthesis.questions?.length || 0 },
    });
  } else {
    const modelLabel = synthesis.model || synthesis.source || 'On-device LLM';
    updateTask('llm', 'done', `${modelLabel}`, null, {
      modelName: modelLabel,
      metrics: { source: synthesis.source, questions: synthesis.questions?.length || 0 },
    });
  }
}

async function synthesizeFocusedSubSection(trip, segment, segIdx, filter, photos, { subKey, segTitle, segNarration }) {
  const controller = new AbortController();
  state.subSectionWork = controller;
  const { signal } = controller;

  let result = state.subSynthesisCache.get(subKey);
  if (!result) {
    const online = navigator.onLine;
    const allowOnnxDownload = state.localFirstMode === 'full' && online;
    const label = filter.kind === 'day' ? (filter.dayLabel || filter.day) : (segment.place?.shortLabel || 'stop');
    const sidebarSelector = filter.kind === 'day'
      ? `[data-sub-key="day:${segIdx}:${filter.day}"] .sidebar-trip-title`
      : `[data-sub-key="stop:${segIdx}"] .sidebar-trip-title`;
    const sidebarTitleEl = els.sidebarTimeline?.querySelector(sidebarSelector);
    setLlmPendingDot(segTitle, true);
    setLlmPendingDot(sidebarTitleEl, true);
    updateTask('llm', 'active', `Writing ${label}…`);
    const artifact = await computeGraph.schedule({
      type: 'sub-synthesis',
      scopeId: subKey,
      scope: {
        tripKey: stableTripKey(trip),
        tripIndex: state.focusedIndex,
        stop: segIdx,
        day: filter.kind === 'day' ? filter.day : null,
      },
      inputsHash: `${photos.length}:${state.localFirstMode}:${online ? 1 : 0}`,
      modelId: allowOnnxDownload ? 'local-llm' : 'offline-geo',
      version: 'v65',
      run: async ({ signal: dagSignal }) => {
        const combined = AbortSignal.any([signal, dagSignal]);
        const out = await generateSubSectionSynthesis(trip, segment, {
          day: filter.kind === 'day' ? filter.day : null,
          dayLabel: filter.kind === 'day' ? filter.dayLabel : null,
          photos,
          osmCache: state.osmCache,
          online,
          allowOnnxDownload,
          signal: combined,
          onProgress: ({ message, progress }) => {
            if (!combined.aborted) updateTask('llm', 'active', message, progress);
          },
        });
        if (combined.aborted) {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          throw err;
        }
        return out;
      },
    }).catch((err) => {
      if (signal.aborted || err?.name === 'AbortError') return null;
      updateTask('llm', 'failed', err?.message || 'Sub-section synthesis failed');
      return null;
    });
    setLlmPendingDot(segTitle, false);
    setLlmPendingDot(sidebarTitleEl, false);
    result = artifact?.value || null;
    if (signal.aborted) {
      if (state.subSectionWork === controller || !state.subSectionWork) {
        updateTask('llm', 'skipped', 'Cancelled on navigation');
      }
      return;
    }
    if (!result) return;
    if (state.subSynthesisCache.size >= 60) {
      state.subSynthesisCache.delete(state.subSynthesisCache.keys().next().value);
    }
    state.subSynthesisCache.set(subKey, result);
  }

  if (signal.aborted) return;
  if (result.title) {
    segTitle.textContent = result.title;
    const sidebarSelector = filter.kind === 'day'
      ? `[data-sub-key="day:${segIdx}:${filter.day}"] .sidebar-trip-title`
      : `[data-sub-key="stop:${segIdx}"] .sidebar-trip-title`;
    const sidebarTitleEl = els.sidebarTimeline?.querySelector(sidebarSelector);
    if (sidebarTitleEl && result.source !== 'offline-geo') {
      sidebarTitleEl.textContent = result.title;
    }
  }
  if (result.narration && result.source !== 'offline-geo') {
    segNarration.textContent = result.narration;
    segNarration.hidden = false;
  }

  if (result.source === 'offline-geo') {
    updateTask('llm', 'skipped', 'Local geography fallback (no local LLM)', null, {
      modelName: 'offline-geo',
      metrics: { source: result.source, scope: filter.kind },
    });
  } else {
    const modelLabel = result.model || result.source || 'On-device LLM';
    updateTask('llm', 'done', `${modelLabel} · ${filter.kind === 'day' ? filter.dayLabel : segment.place?.shortLabel || 'stop'}`, null, {
      modelName: modelLabel,
      metrics: { source: result.source, scope: filter.kind },
    });
  }
}

function updateOsmControls(trips, homeBases) {
  const unmatched = collectUnmatchedTargets(trips, homeBases, state.osmCache);
  if (state.osmResolving) {
    els.resolveOsmBtn.hidden = false;
    els.resolveOsmBtn.disabled = true;
    return;
  }
  if (unmatched.length === 0) {
    els.resolveOsmBtn.hidden = true;
    els.osmStatus.textContent =
      state.osmCache.size > 0
        ? `All places resolved (${state.osmCache.size} cached via OpenStreetMap).`
        : 'All places resolved offline via GeoNames.';
    return;
  }
  els.resolveOsmBtn.hidden = false;
  els.resolveOsmBtn.disabled = !navigator.onLine;
  els.resolveOsmBtn.textContent = `Resolve ${unmatched.length} unnamed place${unmatched.length === 1 ? '' : 's'} (OpenStreetMap)`;
  els.osmStatus.textContent = `${unmatched.length} remote stop${unmatched.length === 1 ? '' : 's'} outside offline gazetteer.`;
}

async function handleResolveOsm() {
  if (state.osmResolving || !state.lastClusterResult) return;
  const { trips, homeBases } = state.lastClusterResult;
  const targets = collectUnmatchedTargets(trips, homeBases, state.osmCache);
  if (targets.length === 0) return;

  state.focusedTripWork?.abort();
  state.osmResolving = true;
  updateTask('llm', 'pending', 'Waiting for place context');
  updateTask('osm', 'active', `0 / ${targets.length} places`, 0);
  els.resolveOsmBtn.disabled = true;
  els.osmStatus.textContent = `Resolving trip titles (0/${targets.length})…`;

  try {
    const res = await resolvePlacesWithOsm(targets, state.osmCache, {
      onProgress: ({ done, total, resolved, phase }) => {
        const label = phase === 'trip_title' ? 'trip titles' : phase === 'sub_stop' ? 'sub-stops' : 'home bases';
        els.osmStatus.textContent = `Resolving ${label} (${done}/${total} · ${resolved} cached)…`;
        updateTask('osm', 'active', `${done} / ${total} places · ${resolved} resolved`, Math.floor(100 * done / total));
      },
    });
    updateTask('osm', 'done', `${res.resolved} / ${res.total} places resolved`);
    els.osmStatus.textContent = res.rateLimited
      ? `Rate-limited after ${res.resolved}/${res.total}; cached progress saved.`
      : `Resolved ${res.resolved} place${res.resolved === 1 ? '' : 's'} (cached locally).`;
  } catch {
    updateTask('osm', 'failed', 'Place lookup failed');
    els.osmStatus.textContent = 'Place lookup failed.';
  } finally {
    state.osmResolving = false;
    renderClustering();
  }
}

function setTripFilter(filter) {
  state.tripFilter = filter;
  state.focusedIndex = 0;
  state.sidebarMode = 'trips';
  state.sidebarActiveSubKey = null;
  state.activeMosaicFilter = null;
  for (const btn of [els.filterDistinct, els.filterLongStays, els.filterAll]) {
    const active = btn.dataset.filter === filter;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  if (state.lastClusterResult) applyFilteredTrips(state.lastClusterResult);
  syncUrlState({ push: true });
}

function applyFilteredTrips(result, focusedKey = null) {
  const { trips, homeBases, days } = result;
  const distinctTrips = trips.filter((t) => t.category === 'distinct_trip');
  const longStays = trips.filter((t) => t.category === 'long_stay');

  els.filterDistinct.textContent = `Distinct trips (${distinctTrips.length})`;
  els.filterLongStays.textContent = `Long stays (${longStays.length})`;
  els.filterAll.textContent = `All (${trips.length})`;

  const dateRange =
    days.length > 0 ? `${days[0].day.slice(0, 7)} → ${days[days.length - 1].day.slice(0, 7)}` : '';
  els.tripsSubtitle.textContent = `${state.sourceLabel}${dateRange ? ` · ${dateRange}` : ''} · ${distinctTrips.length} distinct trips`;

  state.visibleTrips =
    state.tripFilter === 'distinct_trip'
      ? distinctTrips.length > 0
        ? distinctTrips
        : trips
      : state.tripFilter === 'long_stay'
      ? longStays
      : trips;

  const pending = state.pendingUrlState;
  state.pendingUrlState = null;

  if (pending) {
    if (pending.trip) {
      const idx = state.visibleTrips.findIndex((t) => stableTripKey(t) === pending.trip);
      if (idx >= 0) state.focusedIndex = idx;
    }
    state.sidebarMode = pending.view === 'detail' ? 'trip-detail' : 'trips';
    state.sidebarActiveSubKey = null;
    state.activeMosaicFilter = null;
  }

  if (focusedKey && !pending?.trip) {
    const index = state.visibleTrips.findIndex((trip) => stableTripKey(trip) === focusedKey);
    if (index >= 0) state.focusedIndex = index;
  }

  if (state.focusedIndex >= state.visibleTrips.length) {
    state.focusedIndex = 0;
  }

  updateOsmControls(trips, homeBases);
  renderTripsIndex();
  renderFocusedTrip();

  const activeTrip = state.visibleTrips[state.focusedIndex] || null;
  if (pending && activeTrip && (pending.stop !== null || pending.day)) {
    applySubSelection(activeTrip, { stop: pending.stop, day: pending.day });
  }
  syncUrlState({ push: false });
}

function applyOfflineLandmarksToTrips(trips) {
  if (!Array.isArray(trips) || !state.landmarks.length) return;
  for (const trip of trips) {
    let promoted = false;
    for (const seg of trip.segments || []) {
      if (!isValidCoord(seg.centroidLat, seg.centroidLon)) continue;
      const lm = lookupOfflineLandmark(seg.centroidLat, seg.centroidLon, state.landmarks);
      if (!lm) continue;
      const key = geocodeCellKey(seg.centroidLat, seg.centroidLon);
      const existing = state.osmCache.get(key);
      // Merge bundled landmark even if an older Nominatim entry already cached the trailhead village
      state.osmCache.set(key, {
        ...(existing || {}),
        key,
        name: existing?.name || seg.place?.shortLabel || lm.name,
        region: existing?.region || lm.region || seg.place?.region || null,
        country: existing?.country || seg.place?.country || null,
        landmark: lm.name,
        placeKind: lm.kind,
        source: existing?.source || 'offline-landmark',
        enriched: true,
      });
      // Promote iconic mountain & national park landmarks over trailhead villages (e.g. Tarakea -> Mount Kilimanjaro)
      if ((lm.kind === 'mountain' || lm.kind === 'national_park') && seg.place) {
        seg.place.landmark = lm.name;
        seg.place.shortLabel = lm.name;
        promoted = true;
      }
    }
    if (promoted) {
      trip.destinationLabel = formatCleanTripTitle(trip);
    }
  }
}

function renderClustering(focusedKey = null) {
  const opts = readClusteringOptions();
  const result = clusterPhotos(state.records, opts);
  applyOfflineLandmarksToTrips(result.trips);
  state.lastClusterResult = result;

  const { summary, trips, homeBases } = result;
  const distinctCount = trips.filter((t) => t.category === 'distinct_trip').length;
  els.libraryStats.textContent = `${state.sourceLabel} · ${summary.validPhotos.toLocaleString()} geotagged photos · ${summary.observedDays} days · ${distinctCount} distinct trips (${trips.length} total)`;

  renderHome(homeBases, opts);
  if (pipeline.exif.state !== 'active') {
    updateTask('home', 'done', els.navHomeBase.hidden ? 'No Home Base inferred' : els.navHomeLabel.textContent);
    updateTask('trips', 'done', `${trips.length} trips`);
  }
  applyFilteredTrips(result, focusedKey);
}

function resetOptions() {
  els.optAwayKm.value = String(DEFAULT_OPTIONS.awayRadiusKm);
  els.optGapDays.value = String(DEFAULT_OPTIONS.maxGapDays);
  els.optSegmentKm.value = String(DEFAULT_OPTIONS.segmentRadiusKm);
  els.optWindowDays.value = String(DEFAULT_OPTIONS.windowDays);
  els.optMinHome.value = String(DEFAULT_OPTIONS.minHomeDays);
  els.optGazKm.value = String(DEFAULT_OPTIONS.gazetteerRadiusKm);
  if (state.records.length > 0) renderClustering();
}

async function init() {
  setBusy(true);

  // Client migration: invalidate stale LLM synthesis caches when landmark/prompt recipes roll
  try {
    const prevMigration = Number(localStorage.getItem(STORAGE_MIGRATION_KEY) || 0);
    if (prevMigration < STORAGE_MIGRATION_VERSION) {
      computeGraph.clearCache();
      state.synthesisCache.clear();
      state.subSynthesisCache.clear();
      localStorage.setItem(STORAGE_MIGRATION_KEY, String(STORAGE_MIGRATION_VERSION));
    }
  } catch {}

  const initialUrlState = parseUrlState(window.location.search);
  state.pendingUrlState = initialUrlState;
  state.tripFilter = initialUrlState.filter;
  for (const btn of [els.filterDistinct, els.filterLongStays, els.filterAll]) {
    const active = btn.dataset.filter === initialUrlState.filter;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  setLocalFirstMode(readLocalFirstMode());
  for (const btn of document.querySelectorAll('.lf-pill[data-local-first]')) {
    btn.addEventListener('click', () => {
      setLocalFirstMode(btn.dataset.localFirst);
      if (btn.dataset.localFirst === 'full') {
        startOnboardingModelPrefetch();
      }
      const activeTrip = state.visibleTrips[state.focusedIndex];
      if (activeTrip && !state.busy) renderFocusedTrip();
    });
  }
  syncConnectivityUI();
  window.addEventListener('online', () => {
    syncConnectivityUI();
    updateMapFraming();
  });
  window.addEventListener('offline', () => {
    syncConnectivityUI();
    updateMapFraming();
  });

  // MapLibre Topo / Satellite / 3D controls
  try {
    const savedMode = localStorage.getItem('chronograph.mapMode');
    if (savedMode === 'topo' || savedMode === 'satellite') state.mapMode = savedMode;
    state.map3d = localStorage.getItem('chronograph.map3d') === '1';
  } catch {}
  for (const btn of document.querySelectorAll('.map-mode-btn[data-map-mode]')) {
    btn.classList.toggle('active', btn.dataset.mapMode === state.mapMode);
    btn.addEventListener('click', () => {
      state.mapMode = btn.dataset.mapMode;
      try { localStorage.setItem('chronograph.mapMode', state.mapMode); } catch {}
      for (const b of document.querySelectorAll('.map-mode-btn[data-map-mode]')) {
        b.classList.toggle('active', b.dataset.mapMode === state.mapMode);
      }
      if (els.scanMap) els.scanMap.dataset.mapMode = state.mapMode;
      state.mapLibreCtrl?.setMode(state.mapMode);
    });
  }
  if (els.map3dBtn) {
    els.map3dBtn.setAttribute('aria-pressed', String(state.map3d));
    els.map3dBtn.addEventListener('click', () => {
      state.map3d = !state.map3d;
      try { localStorage.setItem('chronograph.map3d', state.map3d ? '1' : '0'); } catch {}
      els.map3dBtn.setAttribute('aria-pressed', String(state.map3d));
      state.mapLibreCtrl?.setTerrain3d(state.map3d);
    });
  }

  const initialTheme = getSavedTheme();
  els.themeSelect.value = initialTheme;
  setTheme(initialTheme);

  els.themeSelect.addEventListener('change', () => {
    const trip = state.visibleTrips[state.focusedIndex];
    setTheme(els.themeSelect.value, trip ? stableTripKey(trip) : null);
    if (els.themeSelect.value === 'adaptive' && trip) {
      const imgs = [...els.tripFocus.querySelectorAll('.mosaic-tile-loaded img')];
      updateAdaptiveThemeForTrip(stableTripKey(trip), imgs);
    }
  });

  els.heroOpenBtn?.addEventListener('click', () => {
    if (state.localFirstMode === 'full') startOnboardingModelPrefetch();
    if (state.savedFolderHandle && state.savedFolderPerm !== 'granted') {
      handleReconnectFolder();
    } else {
      handleOpenFolder();
    }
  });
  els.onboardingPrivacyToggle?.addEventListener('click', () => {
    if (!els.onboardingPrivacyTray) return;
    const nextHidden = !els.onboardingPrivacyTray.hidden;
    els.onboardingPrivacyTray.hidden = nextHidden;
    els.onboardingPrivacyToggle.setAttribute('aria-expanded', String(!nextHidden));
  });
  els.onboardingDismissBtn?.addEventListener('click', () => {
    state.onboardingDismissed = true;
    setOnboardingStage('hidden');
  });
  els.onboardingOpenSettingsBtn?.addEventListener('click', () => {
    els.libraryDrawer.showModal();
    syncIntroOnboarding();
    syncUrlState({ push: false });
  });
  els.onboardingHomeConfirmBtn?.addEventListener('click', () => {
    markHomeConfirmedForArchive(state.sourceLabel || 'confirmed');
    setOnboardingStage('hidden');
  });
  els.onboardingHomeSkipBtn?.addEventListener('click', () => {
    markHomeConfirmedForArchive(state.sourceLabel || 'confirmed');
    setOnboardingStage('hidden');
  });
  els.onboardingHomeAdjustBtn?.addEventListener('click', () => {
    if (els.onboardingHomeAdjust) {
      els.onboardingHomeAdjust.hidden = !els.onboardingHomeAdjust.hidden;
    }
  });
  els.onboardingUseLocationBtn?.addEventListener('click', useCurrentLocation);
  els.onboardingOpenHomeSettingsBtn?.addEventListener('click', () => {
    els.libraryDrawer.showModal();
    syncUrlState({ push: false });
  });
  els.emptyResumeOnboardingBtn?.addEventListener('click', () => {
    state.onboardingDismissed = false;
    setOnboardingStage('connect');
  });
  els.pickDirBtn?.addEventListener('click', handleOpenFolder);
  els.heroReconnectBtn?.addEventListener('click', () => {
    if (state.savedFolderHandle) handleReconnectFolder();
    else handleOpenFolder();
  });
  els.reconnectFolderBtn?.addEventListener('click', handleReconnectFolder);
  els.navHomeBase?.addEventListener('click', () => {
    els.libraryDrawer.showModal();
    syncUrlState({ push: false });
  });
  els.fallbackInput.addEventListener('change', handleFallbackFiles);
  els.forgetScanBtn.addEventListener('click', forgetSavedScan);

  els.closeTripsBtn.addEventListener('click', () => els.tripsDrawer.close());
  els.openLibraryBtn.addEventListener('click', () => {
    els.libraryDrawer.showModal();
    syncIntroOnboarding();
    syncUrlState({ push: false });
  });
  els.emptyOpenSettingsBtn?.addEventListener('click', () => {
    els.libraryDrawer.showModal();
    syncIntroOnboarding();
    syncUrlState({ push: false });
  });
  els.closeLibraryBtn.addEventListener('click', () => els.libraryDrawer.close());
  els.lightboxClose.addEventListener('click', () => els.photoLightbox.close());
  els.photoLightbox.addEventListener('close', () => {
    if (els.lightboxVideo) {
      els.lightboxVideo.pause();
      els.lightboxVideo.removeAttribute('src');
      els.lightboxVideo.hidden = true;
    }
    els.lightboxImg.hidden = false;
  });

  for (const dlg of [els.tripsDrawer, els.libraryDrawer]) {
    dlg.addEventListener('close', () => {
      syncIntroOnboarding();
      syncUrlState({ push: false });
    });
  }

  for (const dlg of [els.tripsDrawer, els.libraryDrawer, els.photoLightbox]) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  }

  window.addEventListener('popstate', applyUrlStateFromLocation);

  if (initialUrlState.drawer === 'settings') {
    els.libraryDrawer.showModal();
  } else if (initialUrlState.drawer === 'trips') {
    els.tripsDrawer.showModal();
  }

  for (const btn of [els.filterDistinct, els.filterLongStays, els.filterAll]) {
    btn.addEventListener('click', () => setTripFilter(btn.dataset.filter));
  }

  els.homeForm.addEventListener('submit', updateManualHome);
  els.useLocationBtn.addEventListener('click', useCurrentLocation);
  els.clearHomeBtn.addEventListener('click', () => {
    els.homeForm.reset();
    saveManualHome(null, 'Inferring home from your photos.');
  });
  els.resolveOsmBtn.addEventListener('click', handleResolveOsm);
  els.resetOptsBtn.addEventListener('click', resetOptions);
  els.reconnectToastDismiss?.addEventListener('click', () => {
    state.reconnectToastDismissed = true;
    if (els.reconnectToast) els.reconnectToast.hidden = true;
  });
  els.navJourneysBtn?.addEventListener('click', () => {
    if (state.sidebarMode === 'trip-detail') {
      exitTripDrilldown();
    } else if (state.visibleTrips.length > 0) {
      els.tripsDrawer.showModal();
    }
  });

  // Opt-in RustFS / static JSON lineage manifest watcher (ETag / If-None-Match)
  const MANIFEST_URL_KEY = 'chronograph.manifestUrl';
  const MANIFEST_POLL_KEY = 'chronograph.manifestDevPoll';
  try {
    if (els.manifestUrlInput) els.manifestUrlInput.value = localStorage.getItem(MANIFEST_URL_KEY) || '';
    if (els.manifestDevPoll) els.manifestDevPoll.checked = localStorage.getItem(MANIFEST_POLL_KEY) === '1';
  } catch {}

  const manifestWatcher = createManifestWatcher({
    getUrl: () => els.manifestUrlInput?.value?.trim() || '',
    isEnabled: () => navigator.onLine && state.localFirstMode !== 'strict',
    isDevPoll: () => Boolean(els.manifestDevPoll?.checked),
    intervalMs: 15000,
    onStatus: (msg) => {
      if (els.manifestStatus) els.manifestStatus.textContent = msg;
    },
    onDelta: (delta, manifest) => {
      atifRecorder.recordStep({
        stage: 'dag:manifest-delta',
        state: 'done',
        message: `Manifest delta: app=${delta.appVersionChanged ? manifest.appVersion : 'same'} · recipes=${delta.changedRecipes.join(',') || 'none'} · trips=${delta.changedTrips.length}`,
        extra: delta,
      });
      scheduleAtifPersist();

      if (delta.appVersionChanged && 'serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration?.().then((reg) => reg?.update?.()).catch(() => {});
      }

      const activeTrip = state.visibleTrips[state.focusedIndex];
      const activeKey = activeTrip ? stableTripKey(activeTrip) : null;
      const needsReEnrich =
        delta.changedRecipes.includes('llm') ||
        delta.changedRecipes.includes('color') ||
        (activeKey && delta.changedTrips.includes(activeKey));

      if (needsReEnrich && activeTrip) {
        computeGraph.clearCache();
        for (const k of [...state.synthesisCache.keys()]) {
          if (!activeKey || k.startsWith(activeKey)) state.synthesisCache.delete(k);
        }
        for (const k of [...state.subSynthesisCache.keys()]) {
          if (!activeKey || k.startsWith(activeKey)) state.subSynthesisCache.delete(k);
        }
        if (state.activeMosaicFilter) {
          state.rerenderMosaic?.(state.activeMosaicFilter);
        } else {
          renderFocusedTrip();
        }
      }
    },
  });

  els.manifestUrlInput?.addEventListener('change', () => {
    try { localStorage.setItem(MANIFEST_URL_KEY, els.manifestUrlInput.value.trim()); } catch {}
    manifestWatcher.syncTimer();
    void manifestWatcher.checkNow({ force: true });
  });
  els.manifestDevPoll?.addEventListener('change', () => {
    try { localStorage.setItem(MANIFEST_POLL_KEY, els.manifestDevPoll.checked ? '1' : '0'); } catch {}
    manifestWatcher.syncTimer();
  });
  els.manifestCheckBtn?.addEventListener('click', () => {
    void manifestWatcher.checkNow({ force: true });
  });
  manifestWatcher.start();

  for (const input of [
    els.optAwayKm,
    els.optGapDays,
    els.optSegmentKm,
    els.optWindowDays,
    els.optMinHome,
    els.optGazKm,
  ]) {
    input.addEventListener('change', () => {
      if (state.records.length > 0) renderClustering();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || state.navLocked) return;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (els.tripsDrawer.open || els.libraryDrawer.open || els.photoLightbox.open) return;
    if (e.key === 'ArrowLeft') focusTripAt(state.focusedIndex - 1);
    else if (e.key === 'ArrowRight') focusTripAt(state.focusedIndex + 1);
    else if (e.key === 'Escape' && state.sidebarMode === 'trip-detail') exitTripDrilldown();
  });

  const savedHome = readSavedHome();
  if (savedHome) {
    els.homeLat.value = String(savedHome.lat);
    els.homeLon.value = String(savedHome.lon);
    setManualHome(savedHome, 'Using saved home base.');
  }

  setPwaInitProgress(15, 'Initializing offline cache & vector map…');
  updateMapFraming();
  window.addEventListener('resize', () => updateMapFraming());
  let autoResumeHandle = null;
  let initDoneCount = 0;
  const markInitStep = (label) => {
    initDoneCount += 1;
    setPwaInitProgress(15 + Math.round((initDoneCount / 4) * 80), label);
  };
  try {
    const [scan, progress, geocodeCache, savedHandle, refCounts, savedAtif, savedColdAtif] = await Promise.all([
      readScan().catch(() => null),
      readScanProgress().catch(() => null),
      loadGeocodeCache().catch(() => new Map()),
      readFolderHandle().catch(() => null),
      loadReflectionCounts().catch(() => new Map()),
      readAtifTrace('latest').catch(() => null),
      readAtifTrace('cold').catch(() => null),
      loadGazetteer().then(() => markInitStep('Loaded offline place gazetteer…')),
      fetch('./data/landmarks.json').then((r) => (r.ok ? r.json() : [])).then((d) => {
        state.landmarks = Array.isArray(d) ? d : [];
        markInitStep('Loaded offline parks & landmarks…');
      }).catch(() => markInitStep('Offline landmarks ready…')),
      fetch('./data/countries-50m.json').then((r) => (r.ok ? r.json() : null)).then((topo) => {
        if (topo) {
          state.vectorMapRings = extractTopoPolygons(topo, 'countries');
          updateMapFraming();
        }
        markInitStep('Natural Earth vector map ready…');
      }).catch(() => markInitStep('Basemap ready…')),
      registerServiceWorker().then(() => markInitStep('Offline PWA cache ready')),
    ]);
    if (savedAtif) lastSavedAtif = savedAtif;
    if (savedColdAtif) lastSavedColdAtif = savedColdAtif;
    if ((savedAtif || savedColdAtif) && els.exportAtifBtn) els.exportAtifBtn.hidden = false;
    if (geocodeCache instanceof Map) state.osmCache = geocodeCache;
    if (refCounts instanceof Map) state.reflectionCounts = refCounts;

    const hasNewerProgress =
      progress &&
      progress.sourceLabel &&
      progress.scanned > 0 &&
      (!scan || (progress.updatedAt || 0) > (scan.savedAt || 0));

    await updateReconnectButton(savedHandle, hasNewerProgress ? progress : null);

    if (scan) {
      updateTask('connect', 'skipped', 'Using saved archive');
      updateTask('walk', 'skipped', 'Using saved archive');
      updateTask('exif', 'done', `${(scan.scanMeta?.scanned ?? scan.records.length).toLocaleString()} files cached`);
    }

    if (hasNewerProgress) {
      const partial = await loadPartialScanFromCache(progress.sourceLabel).catch(() => null);
      if (partial) showFolderScan(partial);
      els.forgetScanBtn.hidden = false;
      els.cacheStatus.textContent = `Partial scan saved (${progress.scanned.toLocaleString()} of ${(progress.total || progress.scanned).toLocaleString()} files).`;
      if (savedHandle && state.savedFolderPerm === 'granted') {
        autoResumeHandle = savedHandle;
      }
    } else if (scan) {
      showFolderScan(scan);
      els.forgetScanBtn.hidden = false;
      els.cacheStatus.textContent = `Saved in this browser · ${new Date(scan.savedAt).toLocaleString()}`;
    } else {
      const cachedFallback = await loadLatestCachedScan(savedHandle?.name || null).catch(() => null);
      if (cachedFallback && cachedFallback.records.length > 0) {
        showFolderScan(cachedFallback);
        els.forgetScanBtn.hidden = false;
        els.cacheStatus.textContent = `Loaded ${cachedFallback.records.length.toLocaleString()} geotagged photos from IndexedDB cache.`;
        if (savedHandle && state.savedFolderPerm === 'granted') {
          autoResumeHandle = savedHandle;
        }
      } else if (state.manualHome) {
        renderHome([], readClusteringOptions());
      }
    }
  } finally {
    setPwaInitProgress(100, 'Offline archive ready');
    if (els.pipelineProgress) els.pipelineProgress.hidden = true;
    setBusy(false);
    if (state.records.length === 0) {
      setOnboardingStage('connect');
    } else {
      setOnboardingStage('hidden');
    }
    updateMapFraming();
  }
  if (autoResumeHandle) {
    try {
      await scanDirectoryHandle(autoResumeHandle, { background: state.records.length > 0 });
    } catch (err) {
      setBusy(false);
      finishScanProgress();
      els.cacheStatus.textContent = `Could not resume folder: ${err?.message || err}`;
    }
  }
}

init();

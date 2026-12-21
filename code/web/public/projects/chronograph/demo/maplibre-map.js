/**
 * Progressive, offline-safe MapLibre GL JS controller for Chronograph.
 *
 * - Lazy-loads MapLibre GL JS + CSS only when online and `localFirstMode !== 'strict'`.
 * - Falls back silently to the bundled Natural Earth `<canvas>` when offline,
 *   in Strict offline mode, or when WebGL is unavailable.
 * - Supports three quiet modes:
 *     - `topo`      : OpenFreeMap `liberty` vector map (cities, streets, parks,
 *                     peaks, trails) + subtle AWS Terrarium hillshade relief.
 *     - `satellite` : Esri World Imagery + crisp place/boundary labels overlay.
 *     - `3d` toggle : AWS Open Data Terrarium DEM terrain extrusion + tilted camera
 *                     (ideal for Kilimanjaro, Colorado Rockies, Mt. Fuji).
 */

const MAPLIBRE_JS_URL = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.1.0/dist/maplibre-gl.js';
const MAPLIBRE_CSS_URL = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.1.0/dist/maplibre-gl.css';
const OPENFREEMAP_LIBERTY_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const TERRARIUM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
const ESRI_SATELLITE_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];
const ESRI_LABELS_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
];

let maplibreLoadPromise = null;

function ensureMapLibreLoaded() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (maplibreLoadPromise) return maplibreLoadPromise;

  maplibreLoadPromise = new Promise((resolve) => {
    if (!document.querySelector(`link[href="${MAPLIBRE_CSS_URL}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS_URL;
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = MAPLIBRE_JS_URL;
    script.async = true;
    script.onload = () => resolve(window.maplibregl || null);
    script.onerror = () => {
      maplibreLoadPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return maplibreLoadPromise;
}

function buildSatelliteStyle() {
  return {
    version: 8,
    sources: {
      'esri-satellite': {
        type: 'raster',
        tiles: ESRI_SATELLITE_TILES,
        tileSize: 256,
        maxzoom: 18,
        attribution: 'Imagery © Esri',
      },
      'esri-labels': {
        type: 'raster',
        tiles: ESRI_LABELS_TILES,
        tileSize: 256,
        maxzoom: 18,
      },
    },
    layers: [
      { id: 'satellite-base', type: 'raster', source: 'esri-satellite' },
      {
        id: 'satellite-labels',
        type: 'raster',
        source: 'esri-labels',
        paint: { 'raster-opacity': 0.88 },
      },
    ],
  };
}

function buildEmptyGeoJson() {
  return { type: 'FeatureCollection', features: [] };
}

export function buildTripGeoJson(trip, { activeFilter = null, home = null } = {}) {
  const routeFeatures = [];
  const pointFeatures = [];
  const homeFeatures = [];

  if (home && Number.isFinite(home.lat) && Number.isFinite(home.lon)) {
    homeFeatures.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [home.lon, home.lat] },
      properties: { label: home.shortLabel || home.label || 'Home' },
    });
  }

  if (trip?.segments?.length) {
    const destSegs = trip.segments.filter((s) => s.role !== 'transit_or_brief');
    const routeSet = new Set(destSegs.length > 0 ? destSegs : trip.segments);
    const routeCoords = [];
    trip.segments.forEach((seg, segIdx) => {
      if (routeSet.has(seg) && Number.isFinite(seg.centroid?.lon) && Number.isFinite(seg.centroid?.lat)) {
        routeCoords.push([seg.centroid.lon, seg.centroid.lat]);
      }
      const photos = seg.photos || [];
      // Deduplicate closely spaced GPS points (~150m grid) so dense trips render cleanly
      const seen = new Set();
      for (const p of photos) {
        if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
        const day = p.day || (p.timestamp ? String(p.timestamp).slice(0, 10) : seg.startDay);
        const isActive = !activeFilter
          || (activeFilter.kind === 'stop' && activeFilter.segIdx === segIdx)
          || (activeFilter.kind === 'day' && activeFilter.segIdx === segIdx && day === activeFilter.day);
        const cell = `${Math.round(p.lat * 700)}:${Math.round(p.lon * 700)}:${isActive ? 1 : 0}`;
        if (seen.has(cell)) continue;
        seen.add(cell);
        pointFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
          properties: {
            active: isActive ? 1 : 0,
            day: day || '',
            segIdx,
          },
        });
      }
    });

    if (routeCoords.length >= 2) {
      routeFeatures.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: routeCoords },
        properties: {},
      });
    }
  }

  return {
    route: { type: 'FeatureCollection', features: routeFeatures },
    points: { type: 'FeatureCollection', features: pointFeatures },
    home: { type: 'FeatureCollection', features: homeFeatures },
  };
}

export function createMapLibreController(container, { onReady, onUnavailable } = {}) {
  let map = null;
  let initializing = false;
  let styleReady = false;
  let mode = 'topo'; // 'topo' | 'satellite'
  let terrain3d = false;
  let pendingData = null;
  let pendingBounds = null;
  let destroyed = false;

  const ensureLayers = () => {
    if (!map || !styleReady) return;

    // 1. AWS Terrarium DEM source for hillshade + 3D terrain
    if (!map.getSource('terrarium-dem')) {
      try {
        map.addSource('terrarium-dem', {
          type: 'raster-dem',
          tiles: TERRARIUM_TILES,
          tileSize: 256,
          encoding: 'terrarium',
          maxzoom: 15,
        });
      } catch {}
    }

    if (mode === 'topo' && map.getSource('terrarium-dem') && !map.getLayer('chrono-hillshade')) {
      try {
        // Insert hillshade below labels if possible
        const firstSymbol = map.getStyle()?.layers?.find((l) => l.type === 'symbol')?.id;
        map.addLayer(
          {
            id: 'chrono-hillshade',
            type: 'hillshade',
            source: 'terrarium-dem',
            paint: {
              'hillshade-exaggeration': 0.32,
              'hillshade-shadow-color': '#1e2b3a',
              'hillshade-highlight-color': '#ffffff',
              'hillshade-accent-color': '#5c6b7a',
            },
          },
          firstSymbol,
        );
      } catch {}
    }

    // 2. Apply or remove 3D terrain
    try {
      if (terrain3d && map.getSource('terrarium-dem')) {
        map.setTerrain({ source: 'terrarium-dem', exaggeration: 1.45 });
      } else {
        map.setTerrain(null);
      }
    } catch {}

    // 3. Trip route + photo dots + home base GeoJSON sources/layers
    if (!map.getSource('chrono-route')) {
      map.addSource('chrono-route', { type: 'geojson', data: buildEmptyGeoJson() });
      map.addLayer({
        id: 'chrono-route-line',
        type: 'line',
        source: 'chrono-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#b84a39',
          'line-width': 2.2,
          'line-opacity': 0.78,
          'line-dasharray': [2.2, 2.2],
        },
      });
    }

    if (!map.getSource('chrono-points')) {
      map.addSource('chrono-points', { type: 'geojson', data: buildEmptyGeoJson() });
      map.addLayer({
        id: 'chrono-points-dim',
        type: 'circle',
        source: 'chrono-points',
        filter: ['==', ['get', 'active'], 0],
        paint: {
          'circle-radius': 3.5,
          'circle-color': '#64748b',
          'circle-opacity': 0.45,
          'circle-stroke-width': 1,
          'circle-stroke-color': 'rgba(255,255,255,0.6)',
        },
      });
      map.addLayer({
        id: 'chrono-points-active',
        type: 'circle',
        source: 'chrono-points',
        filter: ['==', ['get', 'active'], 1],
        paint: {
          'circle-radius': 5,
          'circle-color': '#b84a39',
          'circle-opacity': 0.94,
          'circle-stroke-width': 1.8,
          'circle-stroke-color': '#ffffff',
        },
      });
    }

    if (!map.getSource('chrono-home')) {
      map.addSource('chrono-home', { type: 'geojson', data: buildEmptyGeoJson() });
      map.addLayer({
        id: 'chrono-home-dot',
        type: 'circle',
        source: 'chrono-home',
        paint: {
          'circle-radius': 5.5,
          'circle-color': '#1e293b',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });
    }

    if (pendingData) applyData(pendingData);
    if (pendingBounds) applyBounds(pendingBounds, { instant: true });
  };

  const applyData = (data) => {
    if (!map || !styleReady) return;
    map.getSource('chrono-route')?.setData(data.route);
    map.getSource('chrono-points')?.setData(data.points);
    map.getSource('chrono-home')?.setData(data.home);
  };

  const applyBounds = (bounds, { instant = false } = {}) => {
    if (!map || !styleReady || !bounds) return;
    const { minLat, maxLat, minLon, maxLon, isSubFocus } = bounds;
    if (![minLat, maxLat, minLon, maxLon].every(Number.isFinite)) return;
    const pad = isSubFocus ? 42 : 48;
    const maxZoom = isSubFocus ? 13.5 : 11.5;
    const sw = [minLon, minLat];
    const ne = [maxLon, maxLat];
    const samePoint = Math.abs(maxLat - minLat) < 0.005 && Math.abs(maxLon - minLon) < 0.005;
    const pitch = terrain3d ? 52 : 0;
    const bearing = terrain3d ? -18 : 0;

    if (samePoint) {
      const target = { center: sw, zoom: isSubFocus ? 12.5 : 10.5, pitch, bearing };
      if (instant) map.jumpTo(target);
      else map.easeTo({ ...target, duration: 650 });
    } else {
      map.fitBounds([sw, ne], {
        padding: pad,
        maxZoom,
        pitch,
        bearing,
        duration: instant ? 0 : 650,
      });
    }
  };

  const mount = async () => {
    if (destroyed || map || initializing || !container) return Boolean(map);
    initializing = true;
    try {
      const maplibregl = await ensureMapLibreLoaded();
      if (destroyed || !maplibregl) {
        onUnavailable?.();
        return false;
      }
      map = new maplibregl.Map({
        container,
        style: mode === 'satellite' ? buildSatelliteStyle() : OPENFREEMAP_LIBERTY_STYLE,
        center: [0, 22],
        zoom: 1.4,
        attributionControl: false,
        dragRotate: true,
        pitchWithRotate: true,
        maxPitch: 70,
      });
      map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

      map.on('style.load', () => {
        styleReady = true;
        ensureLayers();
      });
      map.on('load', () => {
        styleReady = true;
        ensureLayers();
        map.resize();
        onReady?.();
      });
      map.on('error', () => {
        // Non-fatal tile errors should never throw uncaught page errors
      });
      return true;
    } catch {
      map = null;
      onUnavailable?.();
      return false;
    } finally {
      initializing = false;
    }
  };

  return {
    isActive: () => Boolean(map && styleReady),
    mount,
    setMode(nextMode) {
      if (nextMode !== 'topo' && nextMode !== 'satellite') return;
      if (mode === nextMode) return;
      mode = nextMode;
      if (!map) return;
      styleReady = false;
      map.setStyle(mode === 'satellite' ? buildSatelliteStyle() : OPENFREEMAP_LIBERTY_STYLE);
    },
    setTerrain3d(enabled) {
      terrain3d = Boolean(enabled);
      if (!map || !styleReady) return;
      try {
        if (terrain3d && map.getSource('terrarium-dem')) {
          map.setTerrain({ source: 'terrarium-dem', exaggeration: 1.45 });
          map.easeTo({ pitch: 52, bearing: -18, duration: 550 });
        } else {
          map.setTerrain(null);
          map.easeTo({ pitch: 0, bearing: 0, duration: 450 });
        }
      } catch {}
    },
    update({ trip, activeFilter = null, home = null, bounds = null } = {}) {
      pendingData = buildTripGeoJson(trip, { activeFilter, home });
      pendingBounds = bounds;
      if (map && styleReady) {
        applyData(pendingData);
        if (bounds) applyBounds(bounds);
      }
    },
    resize() {
      map?.resize();
    },
    destroy() {
      destroyed = true;
      styleReady = false;
      map?.remove();
      map = null;
    },
  };
}

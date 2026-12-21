const VALID_FILTERS = new Set(['distinct_trip', 'long_stay', 'all']);
const VALID_DRAWERS = new Set(['settings', 'trips']);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parse URL query parameters into normalized Chronograph SPA state.
 * @param {string} search - e.g. window.location.search
 */
export function parseUrlState(search = '') {
  const params = new URLSearchParams(search || '');
  const trip = (params.get('trip') || '').trim() || null;

  const rawStop = params.get('stop');
  const stopNum = rawStop !== null && rawStop !== '' ? Number(rawStop) : NaN;
  const stop = Number.isInteger(stopNum) && stopNum >= 0 ? stopNum : null;

  const rawDay = (params.get('day') || '').trim();
  const day = DAY_RE.test(rawDay) ? rawDay : null;

  const rawView = (params.get('view') || '').trim();
  const view = rawView === 'detail' || stop !== null || day !== null ? 'detail' : 'trips';

  const rawFilter = (params.get('filter') || '').trim();
  const filter = VALID_FILTERS.has(rawFilter) ? rawFilter : 'distinct_trip';

  const rawDrawer = (params.get('drawer') || '').trim();
  const drawer = VALID_DRAWERS.has(rawDrawer) ? rawDrawer : null;

  return { trip, view, stop, day, filter, drawer };
}

/**
 * Serialize normalized Chronograph SPA state into a clean query string ("" or "?...").
 * Omits default values so URLs stay short and readable.
 */
export function serializeUrlState({
  trip = null,
  view = 'trips',
  stop = null,
  day = null,
  filter = 'distinct_trip',
  drawer = null,
} = {}) {
  const params = new URLSearchParams();
  if (trip) params.set('trip', String(trip));
  if (stop !== null && Number.isInteger(stop) && stop >= 0) {
    params.set('stop', String(stop));
  }
  if (day && DAY_RE.test(day)) {
    params.set('day', day);
  }
  if (view === 'detail' && !params.has('stop') && !params.has('day')) {
    params.set('view', 'detail');
  }
  if (filter && filter !== 'distinct_trip' && VALID_FILTERS.has(filter)) {
    params.set('filter', filter);
  }
  if (drawer && VALID_DRAWERS.has(drawer)) {
    params.set('drawer', drawer);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

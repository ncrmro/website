export interface TripIndexSectionSummary {
	id: string;
	slug: string;
	title: string;
	dates: string;
	photoCount: number;
}

export interface TripIndexEntry {
	slug: string;
	title: string;
	region: string;
	summary: string;
	startDate: string;
	endDate: string;
	dayCount: number;
	photoCount: number;
	sectionCount: number;
	transactionCount?: number;
	hasBiometrics?: boolean;
	hasGates?: boolean;
	countries: string[];
	cities: string[];
	coverThumb?: { sectionSlug: string; file: string };
	previewThumbs?: Array<{ sectionSlug: string; file: string; isFavorite?: boolean }>;
	lat?: number;
	lon?: number;
	sections: TripIndexSectionSummary[];
}

export interface TripsIndexPayload {
	schemaVersion?: string;
	generatedAt?: string;
	tripCount: number;
	trips: TripIndexEntry[];
}

export interface TripWindow {
	start: string;
	end: string;
}

export interface TripRoutePoint {
	day?: string;
	lat: number;
	lon: number;
	city?: string;
	label?: string;
}

export interface TripGateOrCamp {
	id: string;
	name: string;
	type?: string;
	elevationM?: number;
	elevationFt?: number;
	lat: number;
	lon: number;
	dayId?: string;
	passedAtLocal?: string;
	hrAtPoint?: number;
	hrWindowAvg?: number;
	hrWindowMax?: number;
	spo2AtPoint?: number;
	spo2WindowMin?: number;
}

export interface TripArrivalWaypoint {
	label: string;
	dates?: string;
	source?: string;
	lat: number;
	lon: number;
	leg?: string;
}

export interface TripHealthDay {
	day: string;
	hrAvg?: number;
	hrMin?: number;
	hrMax?: number;
	restingHr?: number;
	spo2Avg?: number;
	spo2Min?: number;
	hrvMs?: number;
	flightsClimbed?: number;
	elevGainFtApprox?: number;
	distanceMi?: number;
	steps?: number;
	activeCal?: number;
	exerciseMin?: number;
	highHrAlerts?: number;
	devices?: string[];
}

export interface TripSectionHealth {
	days?: TripHealthDay[];
	hrAvg?: number;
	hrMax?: number;
	restingHr?: number;
	spo2Avg?: number;
	spo2Min?: number;
	hrvMs?: number;
	flightsClimbed?: number;
	elevGainFtApprox?: number;
	distanceMi?: number;
	steps?: number;
	activeCal?: number;
	exerciseMin?: number;
}

export interface TripDeviceCamera {
	name: string;
	count: number;
}

export interface TripDeviceBiometric {
	source?: string;
	label: string;
	hasSpO2?: boolean;
	hasHR?: boolean;
	metrics?: string[];
}

export interface TripSectionDevices {
	cameras?: TripDeviceCamera[];
	biometrics?: TripDeviceBiometric[];
	highHrEvents?: number;
}

export interface TripFinanceItem {
	id?: string;
	date: string;
	account: string;
	merchant: string;
	amount: string;
	currency?: string;
}

export interface TripPhoto {
	id?: string;
	date?: string;
	time?: string;
	city?: string;
	lat?: number;
	lon?: number;
	hasNicholas?: boolean;
	camera?: string;
	hrBpm?: number;
	hrDevice?: string;
	hrDeltaMin?: number;
	spo2Pct?: number;
	spo2Device?: string;
	thumbFile?: string;
	liveVideoFile?: string;
	stackId?: string;
	isStackDefault?: boolean;
	isFavorite?: boolean;
	width?: number;
	height?: number;
	focusX?: number;
	focusY?: number;
	immichUrl?: string;
}

export interface TripSubStory {
	slug: string;
	title: string;
	category?: string;
	neighborhood?: string;
	date?: string;
	startTime?: string;
	endTime?: string;
	lat?: number | null;
	lon?: number | null;
	photoFiles: string[];
}

export interface TripSection {
	id: string;
	slug: string;
	title: string;
	dates: string;
	elevation?: string;
	window?: TripWindow;
	prompt?: string;
	coverThumbFile?: string;
	immichAlbumId?: string;
	immichAlbumName?: string;
	immichAlbumUrl?: string;
	gates?: TripGateOrCamp[];
	routePoints?: TripRoutePoint[];
	routeTrack?: Array<[number, number]>;
	health?: TripSectionHealth | null;
	devices?: TripSectionDevices | null;
	finance?: TripFinanceItem[];
	financeCount?: number;
	photoCount: number;
	nicholasCount?: number;
	stops?: TripSubStory[];
	photos: TripPhoto[];
}

export interface TripVegaSpecs {
	gatesElevation?: Record<string, unknown>;
	biometrics?: Record<string, unknown>;
	activity?: Record<string, unknown>;
	[key: string]: Record<string, unknown> | undefined;
}

export interface TripDetail {
	schemaVersion?: string;
	slug: string;
	title: string;
	region: string;
	summary: string;
	window?: TripWindow;
	startDate: string;
	endDate: string;
	dayCount: number;
	photoCount: number;
	transactionCount?: number;
	countries: string[];
	cities: string[];
	routePoints?: TripRoutePoint[];
	gatesAndCamps?: TripGateOrCamp[];
	climbTrack?: Array<[number, number] | { lat: number; lon: number }>;
	arrivalWaypoints?: TripArrivalWaypoint[];
	dailyHealth?: TripHealthDay[];
	vegaSpecs?: TripVegaSpecs;
	sections: TripSection[];
	generatedAt?: string;
}

export interface TripAudioRecording {
	file: string;
	size: number;
	uploaded: string;
	url: string;
}

const SLUG_RE = /^[a-z0-9-]+$/;
const SAFE_AUDIO_FILE_RE = /^[a-zA-Z0-9._-]+\.(webm|ogg|mp4|m4a|wav)$/;
const SAFE_MEDIA_FILE_RE = /^[0-9]{2,4}\.(webp|jpg|jpeg|mp4)$/;
const SAFE_STACK_ID_RE = /^s[0-9]{2,4}$/;
const IMMICH_ORIGIN = 'https://photos.ncrmro.com';
const HOME_AREA = { lat: 29.787, lon: -95.408, delta: 0.05 };

export function isValidTripSlug(value: string | undefined): value is string {
	return typeof value === 'string' && SLUG_RE.test(value);
}

export function isValidAudioFilename(value: string | undefined): value is string {
	return typeof value === 'string' && SAFE_AUDIO_FILE_RE.test(value);
}

export function isValidMediaFilename(value: string | undefined): value is string {
	return typeof value === 'string' && SAFE_MEDIA_FILE_RE.test(value);
}

export function isValidStackId(value: string | undefined): value is string {
	return typeof value === 'string' && SAFE_STACK_ID_RE.test(value);
}

export interface TripSectionLikes {
	liked: string[];
	unliked: string[];
	hidden: string[];
	stackDefaults?: Record<string, string>;
}

export const EMPTY_SECTION_LIKES: TripSectionLikes = {
	liked: [],
	unliked: [],
	hidden: [],
	stackDefaults: {},
};

export function isPhotoFileHidden(file: string, hiddenFiles: ReadonlySet<string>): boolean {
	if (hiddenFiles.size === 0) return false;
	if (hiddenFiles.has(file)) return true;
	const stem = stripFileExt(file);
	for (const h of hiddenFiles) {
		if (stripFileExt(h) === stem) return true;
	}
	return false;
}

export function tripLikesKey(slug: string, section: string): string {
	return `likes/${slug}/${section}.json`;
}

export const TRIPS_VISIBILITY_KEY = 'trips/visibility.json';

export interface TripsVisibilityConfig {
	publicSlugs: string[];
}

export const EMPTY_TRIPS_VISIBILITY: TripsVisibilityConfig = {
	publicSlugs: [],
};

export function tripMediaKey(slug: string, section: string, file: string): string {
	return `media/${slug}/${section}/${file}`;
}

export function tripMediaUrl(slug: string, section: string, file: string): string {
	return `/api/trips/${encodeURIComponent(slug)}/${encodeURIComponent(section)}/media/${encodeURIComponent(file)}`;
}

export function isSafeImmichUrl(value: string | undefined): value is string {
	if (!value) return false;
	const parsed = URL.parse(value);
	return parsed !== null && parsed.origin === IMMICH_ORIGIN;
}

export function isNearHomeCoord(lat: number, lon: number): boolean {
	return (
		Math.abs(lat - HOME_AREA.lat) < HOME_AREA.delta &&
		Math.abs(lon - HOME_AREA.lon) < HOME_AREA.delta
	);
}

function toPublicPhoto(photo: TripPhoto): TripPhoto {
	const hasSafeGps =
		typeof photo.lat === 'number' &&
		typeof photo.lon === 'number' &&
		Number.isFinite(photo.lat) &&
		Number.isFinite(photo.lon) &&
		!isNearHomeCoord(photo.lat, photo.lon);
	return {
		...(photo.date !== undefined ? { date: photo.date } : {}),
		...(photo.time !== undefined ? { time: photo.time } : {}),
		...(photo.city !== undefined ? { city: photo.city } : {}),
		...(hasSafeGps
			? { lat: Number(photo.lat!.toFixed(4)), lon: Number(photo.lon!.toFixed(4)) }
			: {}),
		...(photo.hasNicholas !== undefined ? { hasNicholas: photo.hasNicholas } : {}),
		...(photo.camera !== undefined ? { camera: photo.camera } : {}),
		...(photo.hrBpm !== undefined ? { hrBpm: photo.hrBpm } : {}),
		...(photo.hrDevice !== undefined ? { hrDevice: photo.hrDevice } : {}),
		...(photo.hrDeltaMin !== undefined ? { hrDeltaMin: photo.hrDeltaMin } : {}),
		...(photo.spo2Pct !== undefined ? { spo2Pct: photo.spo2Pct } : {}),
		...(photo.spo2Device !== undefined ? { spo2Device: photo.spo2Device } : {}),
		...(isValidMediaFilename(photo.thumbFile) ? { thumbFile: photo.thumbFile } : {}),
		...(isValidMediaFilename(photo.liveVideoFile) ? { liveVideoFile: photo.liveVideoFile } : {}),
		...(isValidStackId(photo.stackId) ? { stackId: photo.stackId } : {}),
		...(typeof photo.isStackDefault === 'boolean' ? { isStackDefault: photo.isStackDefault } : {}),
		...(photo.isFavorite ? { isFavorite: true } : {}),
		...(typeof photo.width === 'number' && photo.width > 0 ? { width: Math.round(photo.width) } : {}),
		...(typeof photo.height === 'number' && photo.height > 0 ? { height: Math.round(photo.height) } : {}),
		...(typeof photo.focusX === 'number' && Number.isFinite(photo.focusX)
			? { focusX: Math.max(0, Math.min(100, Math.round(photo.focusX))) }
			: {}),
		...(typeof photo.focusY === 'number' && Number.isFinite(photo.focusY)
			? { focusY: Math.max(0, Math.min(100, Math.round(photo.focusY))) }
			: {}),
	};
}

export function toPublicSection(section: TripSection): TripSection {
	return {
		id: section.id,
		slug: section.slug,
		title: section.title,
		dates: section.dates,
		...(section.elevation !== undefined ? { elevation: section.elevation } : {}),
		...(section.window !== undefined ? { window: section.window } : {}),
		...(section.prompt !== undefined ? { prompt: section.prompt } : {}),
		...(isValidMediaFilename(section.coverThumbFile)
			? { coverThumbFile: section.coverThumbFile }
			: {}),
		...(section.gates !== undefined ? { gates: section.gates } : {}),
		...(Array.isArray(section.routePoints)
			? {
					routePoints: section.routePoints.filter(
						(p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !isNearHomeCoord(p.lat, p.lon),
					),
				}
			: {}),
		...(Array.isArray(section.routeTrack)
			? {
					routeTrack: section.routeTrack.filter(
						(pt) =>
							Array.isArray(pt) &&
							Number.isFinite(pt[0]) &&
							Number.isFinite(pt[1]) &&
							!isNearHomeCoord(pt[0], pt[1]),
					),
				}
			: {}),
		...(section.health !== undefined ? { health: section.health } : {}),
		...(section.devices !== undefined ? { devices: section.devices } : {}),
		financeCount: section.finance?.length ?? section.financeCount ?? 0,
		photoCount: section.photoCount,
		...(section.nicholasCount !== undefined ? { nicholasCount: section.nicholasCount } : {}),
		...(Array.isArray(section.stops)
			? {
					stops: section.stops
						.filter(
							(st) =>
								!(
									typeof st.lat === 'number' &&
									typeof st.lon === 'number' &&
									isNearHomeCoord(st.lat, st.lon)
								),
						)
						.map((st) => ({
							...st,
							...(typeof st.lat === 'number' && typeof st.lon === 'number'
								? { lat: Number(st.lat.toFixed(4)), lon: Number(st.lon.toFixed(4)) }
								: { lat: null, lon: null }),
							photoFiles: (st.photoFiles ?? []).filter(isValidMediaFilename),
						})),
				}
			: {}),
		photos: (section.photos ?? []).map(toPublicPhoto),
	};
}

export function sanitizeTripForAudience(trip: TripDetail, isAdmin: boolean): TripDetail {
	if (isAdmin) return trip;
	return {
		...(trip.schemaVersion !== undefined ? { schemaVersion: trip.schemaVersion } : {}),
		slug: trip.slug,
		title: trip.title,
		region: trip.region,
		summary: trip.summary,
		...(trip.window !== undefined ? { window: trip.window } : {}),
		startDate: trip.startDate,
		endDate: trip.endDate,
		dayCount: trip.dayCount,
		photoCount: trip.photoCount,
		countries: Array.isArray(trip.countries) ? trip.countries : [],
		cities: Array.isArray(trip.cities) ? trip.cities : [],
		routePoints: Array.isArray(trip.routePoints)
			? trip.routePoints.filter(
					(p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !isNearHomeCoord(p.lat, p.lon),
				)
			: [],
		gatesAndCamps: Array.isArray(trip.gatesAndCamps) ? trip.gatesAndCamps : [],
		climbTrack: Array.isArray(trip.climbTrack) ? trip.climbTrack : [],
		arrivalWaypoints: Array.isArray(trip.arrivalWaypoints)
			? trip.arrivalWaypoints.filter(
					(p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !isNearHomeCoord(p.lat, p.lon),
				)
			: [],
		dailyHealth: Array.isArray(trip.dailyHealth) ? trip.dailyHealth : [],
		...(trip.vegaSpecs !== undefined ? { vegaSpecs: trip.vegaSpecs } : {}),
		sections: Array.isArray(trip.sections) ? trip.sections.map(toPublicSection) : [],
		...(trip.generatedAt !== undefined ? { generatedAt: trip.generatedAt } : {}),
	};
}

export function audioRecordingPrefix(slug: string, section: string): string {
	return `recordings/${slug}/${section}/`;
}

export function audioRecordingKey(slug: string, section: string, file: string): string {
	return `${audioRecordingPrefix(slug, section)}${file}`;
}

export function audioRecordingUrl(slug: string, section: string, file: string): string {
	return `/api/trips/${encodeURIComponent(slug)}/${encodeURIComponent(section)}/audio/${encodeURIComponent(file)}`;
}

const TRAILING_ISO_DATE_RE = /\s*\(\d{4}-\d{2}-\d{2}(?:\s*(?:→|–|-)\s*\d{4}-\d{2}-\d{2})?\)\s*$/;
const GENERATED_PROMPT_RE = /^What happened in .*\(\d{4}-\d{2}-\d{2}(?:\s*(?:→|–|-)\s*\d{4}-\d{2}-\d{2})?\)\??\s*$/;

export function cleanSectionTitle(title: string): string {
	return title.replace(TRAILING_ISO_DATE_RE, '').trim();
}

export function cleanSectionPrompt(prompt: string | undefined): string {
	if (!prompt) return '';
	const trimmed = prompt.trim();
	if (GENERATED_PROMPT_RE.test(trimmed)) return '';
	return trimmed;
}

export function formatTripDateRange(
	startDate: string,
	endDate: string,
	opts: { includeYear?: boolean } = {},
): string {
	const { includeYear = true } = opts;
	if (!startDate) return '';
	const start = new Date(`${startDate}T00:00:00Z`);
	const end = endDate ? new Date(`${endDate}T00:00:00Z`) : start;
	if (Number.isNaN(start.valueOf())) return `${startDate}${endDate ? ` – ${endDate}` : ''}`;
	const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
	const sameMonth = sameYear && start.getUTCMonth() === end.getUTCMonth();
	const fmtMonthDay = (d: Date) =>
		d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
	if (startDate === endDate) {
		return includeYear ? `${fmtMonthDay(start)}, ${start.getUTCFullYear()}` : fmtMonthDay(start);
	}
	if (sameMonth) {
		const range = `${fmtMonthDay(start)}–${end.getUTCDate()}`;
		return includeYear ? `${range}, ${start.getUTCFullYear()}` : range;
	}
	if (sameYear) {
		const range = `${fmtMonthDay(start)} – ${fmtMonthDay(end)}`;
		return includeYear ? `${range}, ${start.getUTCFullYear()}` : range;
	}
	return `${fmtMonthDay(start)}, ${start.getUTCFullYear()} – ${fmtMonthDay(end)}, ${end.getUTCFullYear()}`;
}

export function formatSectionDates(
	section: Pick<TripSection, 'dates' | 'window'>,
	opts: { includeYear?: boolean } = {},
): string {
	const start = section.window?.start?.slice(0, 10);
	const end = section.window?.end?.slice(0, 10);
	if (start && /^\d{4}-\d{2}-\d{2}$/.test(start)) {
		return formatTripDateRange(start, end && /^\d{4}-\d{2}-\d{2}$/.test(end) ? end : start, opts);
	}
	return section.dates ?? '';
}

export function isNum(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v);
}

export function isValidCoord(lat: unknown, lon: unknown): boolean {
	return isNum(lat) && isNum(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

export function stripFileExt(file: string): string {
	return file.replace(/\.[^.]+$/, '');
}

export function sortPhotosChronologically<T extends TripPhoto>(photos: T[]): T[] {
	return [...photos].sort((a, b) => {
		const ka = `${a.date ?? ''}T${a.time ?? ''}`;
		const kb = `${b.date ?? ''}T${b.time ?? ''}`;
		if (ka !== kb) return ka.localeCompare(kb);
		return (a.thumbFile ?? '').localeCompare(b.thumbFile ?? '');
	});
}

export function hasSectionHealthStats(health: TripSectionHealth | null | undefined): boolean {
	return Boolean(
		health &&
			(isNum(health.hrAvg) ||
				isNum(health.restingHr) ||
				isNum(health.spo2Avg) ||
				isNum(health.distanceMi) ||
				isNum(health.steps) ||
				isNum(health.activeCal)),
	);
}

export function resolveSectionRoutePoints(
	trip: Pick<TripDetail, 'routePoints'>,
	section: Pick<TripSection, 'routePoints' | 'window'>,
): TripRoutePoint[] {
	if (Array.isArray(section.routePoints) && section.routePoints.length > 0) {
		return section.routePoints.filter((p) => isValidCoord(p?.lat, p?.lon));
	}
	const winStart = section.window?.start?.slice(0, 10) ?? '';
	const winEnd = section.window?.end?.slice(0, 10) ?? winStart;
	return (trip.routePoints ?? []).filter(
		(p) => isValidCoord(p?.lat, p?.lon) && (!winStart || !p.day || (p.day >= winStart && p.day <= winEnd)),
	);
}

export interface WorldMapTrip {
	slug: string;
	title: string;
	region: string;
	year: string;
	dates: string;
	lat: number;
	lon: number;
	photoCount: number;
}

export interface ChapterMapSlice {
	slug: string;
	title: string;
	points: Array<[number, number]>;
}

export type TripsMapConfig =
	| {
			mode: 'world';
			trips: WorldMapTrip[];
	  }
	| {
			mode: 'route';
			routePoints: TripRoutePoint[];
			gatesAndCamps: TripGateOrCamp[];
			climbTrack: Array<[number, number]>;
			arrivalWaypoints: TripArrivalWaypoint[];
			chapters: ChapterMapSlice[];
	  };

export function normalizeRouteMapConfig(input: {
	routePoints?: TripRoutePoint[] | null;
	gatesAndCamps?: TripGateOrCamp[] | null;
	climbTrack?: Array<[number, number] | { lat: number; lon: number }> | null;
	arrivalWaypoints?: TripArrivalWaypoint[] | null;
	chapters?: ChapterMapSlice[];
}): TripsMapConfig | null {
	const routePoints = (Array.isArray(input.routePoints) ? input.routePoints : []).filter((p) =>
		isValidCoord(p?.lat, p?.lon),
	);
	const gatesAndCamps = (Array.isArray(input.gatesAndCamps) ? input.gatesAndCamps : []).filter((g) =>
		isValidCoord(g?.lat, g?.lon),
	);
	const climbTrack = (Array.isArray(input.climbTrack) ? input.climbTrack : [])
		.map((pt): [number, number] | null => {
			const lat = Array.isArray(pt) ? pt[0] : pt?.lat;
			const lon = Array.isArray(pt) ? pt[1] : pt?.lon;
			return isValidCoord(lat, lon) ? [lat, lon] : null;
		})
		.filter((pt): pt is [number, number] => pt !== null);
	const arrivalWaypoints = (
		Array.isArray(input.arrivalWaypoints) ? input.arrivalWaypoints : []
	).filter((w) => isValidCoord(w?.lat, w?.lon));
	const chapters = (input.chapters ?? [])
		.map((ch) => ({
			slug: ch.slug,
			title: ch.title,
			points: (ch.points ?? []).filter((pt) => isValidCoord(pt?.[0], pt?.[1])),
		}))
		.filter((ch) => ch.points.length > 0);

	const hasAny =
		routePoints.length > 0 ||
		gatesAndCamps.length > 0 ||
		climbTrack.length > 0 ||
		arrivalWaypoints.length > 0 ||
		chapters.length > 0;
	if (!hasAny) return null;

	return {
		mode: 'route',
		routePoints,
		gatesAndCamps,
		climbTrack,
		arrivalWaypoints,
		chapters,
	};
}

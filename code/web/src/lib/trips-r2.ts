import { env } from 'cloudflare:workers';
import { hasAdminSession } from '../writing/auth';
import {
	EMPTY_SECTION_LIKES,
	EMPTY_TRIPS_VISIBILITY,
	isValidMediaFilename,
	isValidStackId,
	isValidTripSlug,
	sanitizeTripForAudience,
	tripLikesKey,
	TRIPS_VISIBILITY_KEY,
	type TripDetail,
	type TripSectionLikes,
	type TripsIndexPayload,
	type TripsVisibilityConfig,
} from './trips-types';

export * from './trips-types';

export const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export function applyTripsCacheHeaders(headers: Headers): void {
	headers.set('Cache-Control', NO_STORE['Cache-Control']);
}

export type TripLoadResult<T> =
	| { status: 'ok'; data: T }
	| { status: 'not_found' }
	| { status: 'unavailable'; reason: string };

export function getTripsBucket(): R2Bucket | undefined {
	return (env as unknown as { TRIPS_R2?: R2Bucket }).TRIPS_R2;
}

export async function isTripsAdmin(request: Request): Promise<boolean> {
	if (import.meta.env.DEV) return true;
	try {
		return await hasAdminSession(request);
	} catch {
		return false;
	}
}

export async function guardTripSectionAdmin(
	params: Record<string, string | undefined>,
	request: Request,
): Promise<{ slug: string; section: string; bucket: R2Bucket } | Response> {
	if (!(await isTripsAdmin(request))) {
		return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
	}
	const { slug, section } = params;
	if (!isValidTripSlug(slug) || !isValidTripSlug(section)) {
		return Response.json({ error: 'Invalid trip or section slug' }, { status: 400, headers: NO_STORE });
	}
	const bucket = getTripsBucket();
	if (!bucket) {
		return Response.json({ error: 'TRIPS_R2 bucket binding unavailable' }, { status: 503, headers: NO_STORE });
	}
	return { slug, section, bucket };
}

async function readR2Json<T>(key: string): Promise<TripLoadResult<T>> {
	const bucket = getTripsBucket();
	if (!bucket) {
		console.error('[trips-r2] missing TRIPS_R2 binding', { key });
		return { status: 'unavailable', reason: 'Trips storage is not configured.' };
	}
	try {
		const obj = await bucket.get(key);
		if (!obj) {
			return { status: 'not_found' };
		}
		const data = (await obj.json()) as T;
		return { status: 'ok', data };
	} catch (err) {
		const failureClass = err instanceof SyntaxError ? 'malformed_json' : 'r2_read_error';
		console.error('[trips-r2] failed to load object', { key, failureClass });
		return { status: 'unavailable', reason: 'Trips data is temporarily unavailable.' };
	}
}

export async function loadTripsIndex(): Promise<TripLoadResult<TripsIndexPayload>> {
	const res = await readR2Json<TripsIndexPayload>('trips/index.json');
	if (res.status !== 'ok') {
		if (res.status === 'not_found') {
			console.error('[trips-r2] index object missing', { key: 'trips/index.json' });
			return { status: 'unavailable', reason: 'Trips archive index is missing.' };
		}
		return res;
	}
	if (!res.data || !Array.isArray(res.data.trips)) {
		console.error('[trips-r2] invalid index schema', { key: 'trips/index.json' });
		return { status: 'unavailable', reason: 'Trips archive index has an invalid schema.' };
	}
	return { status: 'ok', data: res.data };
}

export async function loadTripDetail(
	slug: string,
	isAdmin: boolean,
): Promise<TripLoadResult<TripDetail>> {
	if (!isValidTripSlug(slug)) return { status: 'not_found' };
	const key = `trips/${slug}.json`;
	const res = await readR2Json<TripDetail>(key);
	if (res.status !== 'ok') return res;
	const raw = res.data;
	if (!raw || typeof raw.slug !== 'string' || typeof raw.title !== 'string' || !Array.isArray(raw.sections)) {
		console.error('[trips-r2] invalid trip detail schema', { key });
		return { status: 'unavailable', reason: 'Trip export has an invalid schema.' };
	}
	return { status: 'ok', data: sanitizeTripForAudience(raw, isAdmin) };
}

export type SectionLikesLoadResult =
	| { status: 'ok'; data: TripSectionLikes; etag: string | null }
	| { status: 'unavailable'; reason: string };

export async function loadSectionLikesStrict(
	slug: string,
	section: string,
): Promise<SectionLikesLoadResult> {
	if (!isValidTripSlug(slug) || !isValidTripSlug(section)) {
		return { status: 'ok', data: EMPTY_SECTION_LIKES, etag: null };
	}
	const bucket = getTripsBucket();
	if (!bucket) {
		return { status: 'unavailable', reason: 'Trips storage is not configured.' };
	}
	try {
		const obj = await bucket.get(tripLikesKey(slug, section));
		if (!obj) return { status: 'ok', data: EMPTY_SECTION_LIKES, etag: null };
		const raw = (await obj.json()) as Partial<TripSectionLikes>;
		const stackDefaults: Record<string, string> = {};
		if (raw.stackDefaults && typeof raw.stackDefaults === 'object') {
			for (const [k, v] of Object.entries(raw.stackDefaults)) {
				if (isValidStackId(k) && typeof v === 'string' && isValidMediaFilename(v)) {
					stackDefaults[k] = v;
				}
			}
		}
		return {
			status: 'ok',
			etag: obj.etag ?? null,
			data: {
				liked: Array.isArray(raw.liked) ? raw.liked.filter((f) => isValidMediaFilename(f)) : [],
				unliked: Array.isArray(raw.unliked) ? raw.unliked.filter((f) => isValidMediaFilename(f)) : [],
				hidden: Array.isArray(raw.hidden) ? raw.hidden.filter((f) => isValidMediaFilename(f)) : [],
				stackDefaults,
			},
		};
	} catch (err) {
		console.error('[trips-r2] failed to load section likes', {
			slug,
			section,
			failureClass: err instanceof SyntaxError ? 'malformed_json' : 'r2_read_error',
		});
		return { status: 'unavailable', reason: 'Section curation state is temporarily unavailable.' };
	}
}

export async function loadSectionLikes(slug: string, section: string): Promise<TripSectionLikes> {
	const res = await loadSectionLikesStrict(slug, section);
	return res.status === 'ok' ? res.data : EMPTY_SECTION_LIKES;
}

export type TripsVisibilityLoadResult =
	| { status: 'ok'; data: TripsVisibilityConfig; etag: string | null }
	| { status: 'unavailable'; reason: string };

export async function loadTripsVisibilityStrict(): Promise<TripsVisibilityLoadResult> {
	const bucket = getTripsBucket();
	if (!bucket) {
		return { status: 'unavailable', reason: 'Trips storage is not configured.' };
	}
	try {
		const obj = await bucket.get(TRIPS_VISIBILITY_KEY);
		if (!obj) return { status: 'ok', data: EMPTY_TRIPS_VISIBILITY, etag: null };
		const raw = (await obj.json()) as Partial<TripsVisibilityConfig>;
		return {
			status: 'ok',
			etag: obj.etag ?? null,
			data: {
				publicSlugs: Array.isArray(raw.publicSlugs)
					? [...new Set(raw.publicSlugs.filter((s) => isValidTripSlug(s)))].sort()
					: [],
			},
		};
	} catch (err) {
		console.error('[trips-r2] failed to load trips visibility', {
			failureClass: err instanceof SyntaxError ? 'malformed_json' : 'r2_read_error',
		});
		return { status: 'unavailable', reason: 'Trips visibility state is temporarily unavailable.' };
	}
}

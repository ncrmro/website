/**
 * Client-side Kanidm OAuth2 Authorization Code + PKCE (S256) helper for
 * updating Tailnet Immich photo metadata directly from /trips (ncrmro/website#7).
 *
 * Security properties:
 * - Zero secrets in Cloudflare Workers or client JS.
 * - Zero background network probing on page load (only runs on explicit admin click).
 * - Short-lived JWT stored in sessionStorage only; sent with credentials: 'omit'
 *   and a short AbortSignal.timeout(2500) so off-Tailnet clicks never hang.
 */

const KANIDM_AUTH_URL = 'https://idm.ncrmro.com/ui/oauth2';
const KANIDM_TOKEN_URL = 'https://idm.ncrmro.com/oauth2/token';
const IMMICH_TRIPS_API_BASE = 'https://photos.ncrmro.com/trips-api';
const CLIENT_ID = 'trips-immich';
const CALLBACK_PATH = '/trips/immich-callback';
const SESSION_TOKEN_KEY = 'trips_immich_token_v1';
const SESSION_PKCE_KEY = 'trips_immich_pkce_v1';

interface StoredToken {
	accessToken: string;
	expiresAt: number;
}

interface StoredPkce {
	verifier: string;
	state: string;
	returnTo: string;
	redirectUri: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomBase64Url(byteLen = 32): string {
	const buf = new Uint8Array(byteLen);
	crypto.getRandomValues(buf);
	return base64UrlEncode(buf);
}

async function sha256Base64Url(input: string): Promise<string> {
	const data = new TextEncoder().encode(input);
	const hash = await crypto.subtle.digest('SHA-256', data);
	return base64UrlEncode(new Uint8Array(hash));
}

function sanitizeReturnTo(raw: string | null | undefined): string {
	if (!raw || !raw.startsWith('/trips')) return '/trips';
	if (raw.startsWith('//')) return '/trips';
	return raw;
}

function notifyAuthChange() {
	window.dispatchEvent(new CustomEvent('trips:immich-auth-change'));
}

export function getImmichToken(): string | null {
	try {
		const raw = sessionStorage.getItem(SESSION_TOKEN_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as StoredToken;
		if (!parsed?.accessToken || typeof parsed.expiresAt !== 'number') {
			sessionStorage.removeItem(SESSION_TOKEN_KEY);
			return null;
		}
		if (Date.now() >= parsed.expiresAt - 15_000) {
			sessionStorage.removeItem(SESSION_TOKEN_KEY);
			return null;
		}
		return parsed.accessToken;
	} catch {
		return null;
	}
}

export function isImmichConnected(): boolean {
	return getImmichToken() !== null;
}

export function disconnectImmich(): void {
	try {
		sessionStorage.removeItem(SESSION_TOKEN_KEY);
		sessionStorage.removeItem(SESSION_PKCE_KEY);
	} catch {
		// ignore storage restrictions
	}
	notifyAuthChange();
}

export async function startImmichConnect(returnTo?: string): Promise<void> {
	if (!window.crypto?.subtle) {
		throw new Error('PKCE requires a secure context (https://ncrmro.com or http://localhost:4321).');
	}
	const verifier = randomBase64Url(32);
	const challenge = await sha256Base64Url(verifier);
	const state = randomBase64Url(16);
	const redirectUri = `${window.location.origin}${CALLBACK_PATH}`;
	const safeReturn = sanitizeReturnTo(
		returnTo ?? `${window.location.pathname}${window.location.search}${window.location.hash}`,
	);

	const pkceState: StoredPkce = {
		verifier,
		state,
		returnTo: safeReturn,
		redirectUri,
	};
	sessionStorage.setItem(SESSION_PKCE_KEY, JSON.stringify(pkceState));

	const authUrl = new URL(KANIDM_AUTH_URL);
	authUrl.searchParams.set('response_type', 'code');
	authUrl.searchParams.set('client_id', CLIENT_ID);
	authUrl.searchParams.set('redirect_uri', redirectUri);
	authUrl.searchParams.set('scope', 'openid');
	authUrl.searchParams.set('code_challenge', challenge);
	authUrl.searchParams.set('code_challenge_method', 'S256');
	authUrl.searchParams.set('state', state);

	window.location.assign(authUrl.toString());
}

export async function completeImmichCallback(
	params: URLSearchParams,
): Promise<{ ok: true; returnTo: string } | { ok: false; error: string; returnTo: string }> {
	const rawPkce = sessionStorage.getItem(SESSION_PKCE_KEY);
	if (!rawPkce) {
		return { ok: false, error: 'Missing PKCE session state. Please try connecting again.', returnTo: '/trips' };
	}

	let pkce: StoredPkce;
	try {
		pkce = JSON.parse(rawPkce) as StoredPkce;
	} catch {
		sessionStorage.removeItem(SESSION_PKCE_KEY);
		return { ok: false, error: 'Invalid PKCE session state.', returnTo: '/trips' };
	}

	const returnTo = sanitizeReturnTo(pkce.returnTo);
	const state = params.get('state');
	if (!state || state !== pkce.state) {
		// Do not clear pending PKCE state on mismatched state so a stray callback cannot break an active login.
		return { ok: false, error: 'Invalid or mismatched OAuth state parameter.', returnTo };
	}

	sessionStorage.removeItem(SESSION_PKCE_KEY);

	const oauthError = params.get('error');
	if (oauthError) {
		const desc = params.get('error_description') || oauthError;
		return { ok: false, error: `Kanidm denied authorization: ${desc}`, returnTo };
	}

	const code = params.get('code');
	if (!code) {
		return { ok: false, error: 'Missing OAuth authorization code.', returnTo };
	}

	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		client_id: CLIENT_ID,
		code,
		redirect_uri: pkce.redirectUri,
		code_verifier: pkce.verifier,
	});

	try {
		const res = await fetch(KANIDM_TOKEN_URL, {
			method: 'POST',
			credentials: 'omit',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: body.toString(),
			signal: AbortSignal.timeout(5000),
		});
		if (!res.ok) {
			return { ok: false, error: `Token exchange failed (HTTP ${res.status}).`, returnTo };
		}
		const payload = (await res.json()) as {
			access_token?: string;
			expires_in?: number;
		};
		const token = payload.access_token;
		if (!token) {
			return { ok: false, error: 'Kanidm token response did not include an access_token.', returnTo };
		}
		const ttlSec = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
		const stored: StoredToken = {
			accessToken: token,
			expiresAt: Date.now() + ttlSec * 1000,
		};
		sessionStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify(stored));
		notifyAuthChange();
		return { ok: true, returnTo };
	} catch (err) {
		const msg = err instanceof Error ? err.message : 'Network error reaching idm.ncrmro.com';
		return { ok: false, error: `Could not reach Kanidm over Tailscale: ${msg}`, returnTo };
	}
}

export async function updateImmichAsset(
	assetId: string,
	patch: { isFavorite?: boolean; visibility?: 'archive' | 'timeline'; description?: string },
): Promise<{ synced: boolean; status?: number }> {
	const token = getImmichToken();
	if (!token || !assetId) return { synced: false };

	try {
		const res = await fetch(`${IMMICH_TRIPS_API_BASE}/assets/${encodeURIComponent(assetId)}`, {
			method: 'PUT',
			credentials: 'omit',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(patch),
			signal: AbortSignal.timeout(2500),
		});
		if (res.status === 401) {
			disconnectImmich();
		}
		if (!res.ok) {
			console.warn('[trips-immich] asset update failed', { assetId, status: res.status });
		}
		return { synced: res.ok, status: res.status };
	} catch (err) {
		console.warn('[trips-immich] asset update unreachable', {
			assetId,
			error: err instanceof Error ? err.message : 'network error',
		});
		return { synced: false };
	}
}

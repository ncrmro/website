import { SITE_DESCRIPTION, SITE_TITLE, SITE_URL } from "../consts.ts";

import { SPACECRAFT_EDITION_PATH, SPACECRAFT_EDITION_SLUG } from "./spacecraft-edition.ts";

export const NOINDEX_ROBOTS_VALUE = "noindex, nofollow";

const PRODUCTION_HOSTS = new Set(["ncrmro.com", "www.ncrmro.com"]);
const LOCAL_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const NOINDEX_PREFIXES = [
	"/admin",
	"/connect",
	"/lab/aiaa",
	SPACECRAFT_EDITION_PATH,
	"/lab/preview",
	"/lab/movement",
	"/web/lab",
	"/drafts",
	"/api",
	"/mcp",
	"/_server-islands",
];
const NOINDEX_EXACT = new Set(["/lab", "/lab/"]);

const DEFAULT_FALLBACK_LASTMOD = "2026-12-26T00:00:00.000Z";
const XML_1_0_INVALID_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const LAB_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const RESERVED_LAB_SLUGS = new Set(["aiaa", "preview", "movement", SPACECRAFT_EDITION_SLUG]);

export interface DiscoveryPostInput {
	slug: string;
	title: string;
	description: string;
	publishDate: Date | string;
	updatedDate?: Date | string;
	tags?: string[];
}

export interface DiscoveryResearchInput {
	slug: string;
	title: string;
	description: string;
	abstract?: string;
	rqId?: string;
	roBundle?: string;
	status?: string;
	publishDate: Date | string;
	updatedDate?: Date | string;
	tags?: string[];
}

export interface DiscoveryProjectInput {
	slug: string;
	title: string;
	description: string;
	url: string;
	updatedDate?: Date | string;
}

export interface DiscoveryLabAppInput {
	slug: string;
	title?: string;
	description?: string;
	lastmod?: Date | string;
}

export interface BuildDiscoveryOptions {
	siteUrl?: string;
	posts?: DiscoveryPostInput[];
	research?: DiscoveryResearchInput[];
	projects?: DiscoveryProjectInput[];
	labApps?: DiscoveryLabAppInput[];
	includePostsRoutes?: boolean;
	includeTripsRoute?: boolean;
	tripsLastmod?: Date | string;
	fallbackLastmod?: Date | string;
}

export type DiscoverySection = "core" | "posts" | "research" | "projects" | "trips" | "lab";

export interface DiscoveryEntry {
	path: string;
	url: string;
	title: string;
	description: string;
	section: DiscoverySection;
	lastmod: string;
	publishedAt?: string;
	tags?: string[];
	markdownUrl?: string;
	rqId?: string;
	roBundle?: string;
	roBundleUrl?: string;
	externalUrl?: string;
}

export interface DiscoveryRegistry {
	site: string;
	title: string;
	description: string;
	updatedAt: string;
	entries: DiscoveryEntry[];
}

export interface RssFeedItem {
	title: string;
	description: string;
	pubDate: Date;
	link: string;
	categories?: string[];
}

export interface SiteIndexPayload {
	schema: "foundry.site-index.v1";
	site: string;
	title: string;
	description: string;
	updated_at: string;
	count: number;
	items: Array<{
		path: string;
		url: string;
		title: string;
		description: string;
		section: DiscoverySection;
		lastmod: string;
		published_at?: string;
		tags?: string[];
		markdown_url?: string;
		rq_id?: string;
		ro_bundle?: string;
		ro_bundle_url?: string;
	}>;
}

export interface BuildVersionMeta {
	site?: string;
	releaseId?: string;
	commitSha?: string;
	deployedAt?: string;
}

export interface VersionPayload {
	site: string;
	release_id: string;
	commit_sha: string;
	deployed_at: string;
}

export interface JsonLdOptions {
	title: string;
	description: string;
	canonicalUrl: string;
	pathname: string;
	imageUrl?: string;
	type?: "website" | "article";
	publishedTime?: string;
	modifiedTime?: string;
	siteUrl?: string;
	siteTitle?: string;
	authorName?: string;
}

function normalizeSiteOrigin(site?: string | URL): string {
	const raw = site ? String(site).trim() : SITE_URL;
	return raw.replace(/\/+$/, "") || SITE_URL;
}

export function canonicalizePath(pathname: string): string {
	const clean = String(pathname || "/").split(/[?#]/)[0] || "/";
	const prefixed = clean.startsWith("/") ? clean : `/${clean}`;
	if (prefixed === "/") return "/";
	const trimmed = prefixed.replace(/\/+$/, "");
	if (/\.[a-z0-9]+$/i.test(trimmed)) return trimmed;
	return `${trimmed}/`;
}

export function canonicalizeSiteUrl(pathname: string, site?: string | URL): string {
	const origin = normalizeSiteOrigin(site);
	return `${origin}${canonicalizePath(pathname)}`;
}

export function isNoindexPath(pathname: string): boolean {
	const clean = (String(pathname || "/").split(/[?#]/)[0] || "/").toLowerCase();
	if (NOINDEX_EXACT.has(clean)) return true;
	return NOINDEX_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

export function isNonProductionHost(hostname: string): boolean {
	const host = String(hostname || "").trim().toLowerCase();
	if (!host) return false;
	if (PRODUCTION_HOSTS.has(host) || LOCAL_DEV_HOSTS.has(host)) return false;
	return true;
}

export function shouldSendNoindexHeader(pathname: string, hostname: string): boolean {
	return isNoindexPath(pathname) || isNonProductionHost(hostname);
}

function toIsoDate(value: Date | string | undefined): string | null {
	if (!value) return null;
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.valueOf())) return null;
	return parsed.toISOString();
}

function maxIsoDate(dates: Array<string | null | undefined>, fallback: string): string {
	let bestMs = -Infinity;
	let bestIso: string | null = null;
	for (const candidate of dates) {
		if (!candidate) continue;
		const ms = Date.parse(candidate);
		if (!Number.isNaN(ms) && ms > bestMs) {
			bestMs = ms;
			bestIso = new Date(ms).toISOString();
		}
	}
	return bestIso ?? fallback;
}

function escapeXml(value: string): string {
	return String(value)
		.replace(XML_1_0_INVALID_CHARS_RE, "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");
}

function formatLabSlugTitle(slug: string): string {
	return slug
		.split("-")
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

function sanitizeSingleLine(value: string): string {
	return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function buildDiscoveryRegistry(options: BuildDiscoveryOptions = {}): DiscoveryRegistry {
	const site = normalizeSiteOrigin(options.siteUrl);
	const fallbackLastmod = toIsoDate(options.fallbackLastmod) ?? DEFAULT_FALLBACK_LASTMOD;
	const includePostsRoutes = options.includePostsRoutes ?? true;
	const includeTripsRoute = options.includeTripsRoute ?? false;

	const posts = (options.posts ?? [])
		.filter((post) => Boolean(post.slug?.trim()))
		.map((post) => {
			const publishedAt = toIsoDate(post.publishDate) ?? fallbackLastmod;
			const updatedAt = toIsoDate(post.updatedDate);
			const lastmod = maxIsoDate([publishedAt, updatedAt], publishedAt);
			const encodedSlug = encodeURIComponent(post.slug.trim());
			const path = `/posts/${encodedSlug}/`;
			return {
				path,
				url: `${site}${path}`,
				title: sanitizeSingleLine(post.title || post.slug),
				description: sanitizeSingleLine(post.description || post.title || ""),
				section: "posts" as const,
				lastmod,
				publishedAt,
				tags: (post.tags ?? []).map((t) => String(t).trim()).filter(Boolean),
				markdownUrl: `${site}/posts/${encodedSlug}.md`,
			} satisfies DiscoveryEntry;
		})
		.sort((a, b) => Date.parse(b.publishedAt ?? b.lastmod) - Date.parse(a.publishedAt ?? a.lastmod) || a.path.localeCompare(b.path));

	const research = (options.research ?? [])
		.filter((paper) => Boolean(paper.slug?.trim()))
		.map((paper) => {
			const publishedAt = toIsoDate(paper.publishDate) ?? fallbackLastmod;
			const updatedAt = toIsoDate(paper.updatedDate);
			const lastmod = maxIsoDate([publishedAt, updatedAt], publishedAt);
			const encodedSlug = encodeURIComponent(paper.slug.trim());
			const path = `/research/${encodedSlug}/`;
			return {
				path,
				url: `${site}${path}`,
				title: sanitizeSingleLine(paper.title || paper.slug),
				description: sanitizeSingleLine(paper.description || paper.abstract || paper.title || ""),
				section: "research" as const,
				lastmod,
				publishedAt,
				tags: (paper.tags ?? []).map((t) => String(t).trim()).filter(Boolean),
				markdownUrl: `${site}/research/${encodedSlug}.md`,
				...(paper.rqId ? { rqId: paper.rqId } : {}),
				...(paper.roBundle
					? {
							roBundle: paper.roBundle,
							roBundleUrl: `${site}/research/bundles/${encodeURIComponent(paper.roBundle)}/`,
						}
					: {}),
			} satisfies DiscoveryEntry;
		})
		.sort((a, b) => Date.parse(b.lastmod) - Date.parse(a.lastmod) || a.path.localeCompare(b.path));

	const latestPostDate = maxIsoDate(
		posts.map((p) => p.lastmod),
		fallbackLastmod,
	);
	const latestResearchDate = maxIsoDate(
		research.map((p) => p.lastmod),
		fallbackLastmod,
	);
	const validLabApps = (options.labApps ?? []).filter((app) => {
		const slug = app.slug?.trim().toLowerCase();
		return Boolean(slug && LAB_SLUG_RE.test(slug) && !RESERVED_LAB_SLUGS.has(slug));
	});

	const latestContentDate = maxIsoDate(
		[
			...posts.map((p) => p.lastmod),
			...research.map((p) => p.lastmod),
			...(options.projects ?? []).map((p) => toIsoDate(p.updatedDate)),
			...validLabApps.map((a) => toIsoDate(a.lastmod)),
			toIsoDate(options.tripsLastmod),
		],
		fallbackLastmod,
	);

	const latestTagDate = (tag: string): string =>
		maxIsoDate(
			posts.filter((p) => (p.tags ?? []).includes(tag)).map((p) => p.lastmod),
			posts.length > 0 ? latestPostDate : latestContentDate,
		);

	const labEntries: DiscoveryEntry[] = validLabApps
		.map((app) => {
			const slug = app.slug.trim().toLowerCase();
			const encodedSlug = encodeURIComponent(slug);
			const path = `/lab/${encodedSlug}/`;
			const title = sanitizeSingleLine(app.title || formatLabSlugTitle(slug));
			const description = sanitizeSingleLine(app.description || `${title} interactive lab app`);
			const lastmod = toIsoDate(app.lastmod) ?? latestContentDate;
			return {
				path,
				url: `${site}${path}`,
				title,
				description,
				section: "lab" as const,
				lastmod,
			};
		})
		.sort((a, b) => a.path.localeCompare(b.path));

	const projectEntries: DiscoveryEntry[] = (options.projects ?? [])
		.filter((project) => Boolean(project.slug?.trim()))
		.map((project) => {
			const encodedSlug = encodeURIComponent(project.slug.trim());
			const path = `/projects/${encodedSlug}/`;
			const lastmod = toIsoDate(project.updatedDate) ?? latestContentDate;
			return {
				path,
				url: `${site}${path}`,
				title: sanitizeSingleLine(project.title || project.slug),
				description: sanitizeSingleLine(project.description || project.title || ""),
				section: "projects" as const,
				lastmod,
				externalUrl: project.url,
			};
		});

	const coreEntries: DiscoveryEntry[] = [];
	if (includePostsRoutes) {
		coreEntries.push({
			path: "/",
			url: `${site}/`,
			title: SITE_TITLE,
			description: SITE_DESCRIPTION,
			section: "core",
			lastmod: latestContentDate,
		});
	}
	coreEntries.push(
		{
			path: "/about/",
			url: `${site}/about/`,
			title: "About",
			description: "About Nicholas Romero",
			section: "core",
			lastmod: latestContentDate,
		},
		{
			path: "/resume/",
			url: `${site}/resume/`,
			title: "Resume",
			description: "Resume of Nicholas Romero",
			section: "core",
			lastmod: latestContentDate,
		},
	);
	if (includePostsRoutes) {
		coreEntries.push(
			{
				path: "/posts/",
				url: `${site}/posts/`,
				title: "Posts",
				description: "Blog posts by Nicholas Romero",
				section: "core",
				lastmod: posts.length > 0 ? latestPostDate : latestContentDate,
			},
			{
				path: "/posts/food/",
				url: `${site}/posts/food/`,
				title: "Food",
				description: "Food-related posts by Nicholas Romero",
				section: "core",
				lastmod: latestTagDate("food"),
			},
			{
				path: "/posts/tech/",
				url: `${site}/posts/tech/`,
				title: "Tech",
				description: "Tech-related posts by Nicholas Romero",
				section: "core",
				lastmod: latestTagDate("tech"),
			},
			{
				path: "/posts/travel/",
				url: `${site}/posts/travel/`,
				title: "Travel",
				description: "Travel-related posts by Nicholas Romero",
				section: "core",
				lastmod: latestTagDate("travel"),
			},
		);
	}
	coreEntries.push({
		path: "/research/",
		url: `${site}/research/`,
		title: "Research",
		description: "Technical whitepapers, preprints, and research reports by Nicholas Romero.",
		section: "core",
		lastmod: research.length > 0 ? latestResearchDate : latestContentDate,
	});
	if (includeTripsRoute) {
		coreEntries.push({
			path: "/trips/",
			url: `${site}/trips/`,
			title: "Trips",
			description: "Chronological photo mosaics of personal expeditions and overland trips.",
			section: "trips",
			lastmod: toIsoDate(options.tripsLastmod) ?? latestContentDate,
		});
	}
	coreEntries.push({
		path: "/projects/",
		url: `${site}/projects/`,
		title: "Projects",
		description: "Projects by Nicholas Romero",
		section: "core",
		lastmod: maxIsoDate(
			projectEntries.map((p) => p.lastmod),
			latestContentDate,
		),
	});

	const ordered = [...coreEntries, ...research, ...projectEntries, ...labEntries, ...posts];
	const deduped = new Map<string, DiscoveryEntry>();
	for (const entry of ordered) {
		const existing = deduped.get(entry.path);
		if (!existing || Date.parse(entry.lastmod) > Date.parse(existing.lastmod)) {
			deduped.set(entry.path, entry);
		}
	}

	const entries = [...deduped.values()];
	const updatedAt = maxIsoDate(
		entries.map((entry) => entry.lastmod),
		latestContentDate,
	);

	return {
		site,
		title: SITE_TITLE,
		description: SITE_DESCRIPTION,
		updatedAt,
		entries,
	};
}

export function renderSitemapXml(registry: DiscoveryRegistry): string {
	const siteOrigin = new URL(registry.site).origin;
	const urls = registry.entries
		.filter((entry) => {
			try {
				return new URL(entry.url).origin === siteOrigin;
			} catch {
				return false;
			}
		})
		.map((entry) => {
			const isoLastmod = toIsoDate(entry.lastmod) ?? registry.updatedAt;
			return `<url><loc>${escapeXml(entry.url)}</loc><lastmod>${escapeXml(isoLastmod)}</lastmod></url>`;
		})
		.join("");
	return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}

export function renderSitemapIndexXml(registry: DiscoveryRegistry): string {
	const childLoc = `${registry.site}/sitemap-0.xml`;
	return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${escapeXml(childLoc)}</loc><lastmod>${escapeXml(registry.updatedAt)}</lastmod></sitemap></sitemapindex>`;
}

export function buildRssFeedItems(registry: DiscoveryRegistry): RssFeedItem[] {
	return registry.entries
		.filter((entry) => entry.section === "posts" || entry.section === "research")
		.sort((a, b) => {
			const aTime = Date.parse(a.publishedAt ?? a.lastmod);
			const bTime = Date.parse(b.publishedAt ?? b.lastmod);
			return bTime - aTime || a.path.localeCompare(b.path);
		})
		.map((entry) => ({
			title: entry.title,
			description: entry.description,
			pubDate: new Date(entry.publishedAt ?? entry.lastmod),
			link: entry.path,
			...(entry.tags && entry.tags.length > 0 ? { categories: entry.tags } : {}),
		}));
}

export function renderLlmsTxt(registry: DiscoveryRegistry): string {
	const core = registry.entries.filter((e) => e.section === "core" || e.section === "trips");
	const research = registry.entries.filter((e) => e.section === "research");
	const projects = registry.entries.filter((e) => e.section === "projects");
	const lab = registry.entries.filter((e) => e.section === "lab");
	const posts = registry.entries.filter((e) => e.section === "posts");

	const formatLine = (entry: DiscoveryEntry): string => {
		const prefix = entry.rqId ? `[${entry.rqId}] ` : "";
		const desc = entry.description ? `: ${entry.description}` : "";
		return `- [${prefix}${entry.title}](${entry.url})${desc}`;
	};

	const lines: string[] = [
		`# ${registry.title} (${new URL(registry.site).host})`,
		"",
		`> ${registry.description}`,
		"",
		`Updated: ${registry.updatedAt}`,
		"",
		"## Core Pages",
		...core.map(formatLine),
		"",
	];

	if (research.length > 0) {
		lines.push("## Research Papers", ...research.map(formatLine), "");
	}

	if (projects.length > 0) {
		lines.push("## Projects", ...projects.map(formatLine), "");
	}

	if (lab.length > 0) {
		lines.push("## Lab Apps", ...lab.map(formatLine), "");
	}

	if (posts.length > 0) {
		lines.push("## Blog Posts", ...posts.map(formatLine), "");
	}

	lines.push(
		"## Machine-Readable Discovery",
		`- [Sitemap XML](${registry.site}/sitemap.xml): Canonical URLs with ISO-8601 lastmod dates`,
		`- [RSS Feed](${registry.site}/rss.xml): Syndicated posts and research papers`,
		`- [Site Index JSON](${registry.site}/index.json): Structured JSON catalog of all public pages`,
		`- [Quiescent Onto Manifest](${registry.site}/onto.json): Markdown-negotiable publishing manifest`,
		`- [Version Metadata](${registry.site}/version.json): Active release and commit attribution`,
		"",
	);

	return lines.join("\n");
}

export function renderIndexJson(registry: DiscoveryRegistry): SiteIndexPayload {
	return {
		schema: "foundry.site-index.v1",
		site: registry.site,
		title: registry.title,
		description: registry.description,
		updated_at: registry.updatedAt,
		count: registry.entries.length,
		items: registry.entries.map((entry) => ({
			path: entry.path,
			url: entry.url,
			title: entry.title,
			description: entry.description,
			section: entry.section,
			lastmod: entry.lastmod,
			...(entry.publishedAt ? { published_at: entry.publishedAt } : {}),
			...(entry.tags && entry.tags.length > 0 ? { tags: entry.tags } : {}),
			...(entry.markdownUrl ? { markdown_url: entry.markdownUrl } : {}),
			...(entry.rqId ? { rq_id: entry.rqId } : {}),
			...(entry.roBundle ? { ro_bundle: entry.roBundle } : {}),
			...(entry.roBundleUrl ? { ro_bundle_url: entry.roBundleUrl } : {}),
		})),
	};
}

function readString(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

export function buildVersionPayload(
	runtimeEnv: Record<string, unknown> = {},
	buildMeta: BuildVersionMeta = {},
): VersionPayload {
	const site = normalizeSiteOrigin(buildMeta.site ?? SITE_URL);
	const cfVersion =
		runtimeEnv.CF_VERSION_METADATA && typeof runtimeEnv.CF_VERSION_METADATA === "object"
			? (runtimeEnv.CF_VERSION_METADATA as Record<string, unknown>)
			: undefined;

	const commitSha =
		readString(runtimeEnv.COMMIT_SHA) ||
		readString(runtimeEnv.GITHUB_SHA) ||
		readString(runtimeEnv.CF_PAGES_COMMIT_SHA) ||
		readString(buildMeta.commitSha) ||
		"dev";

	const releaseId =
		readString(runtimeEnv.RELEASE_ID) ||
		readString(cfVersion?.id) ||
		readString(cfVersion?.tag) ||
		readString(buildMeta.releaseId) ||
		commitSha;

	const deployedAt =
		toIsoDate(readString(runtimeEnv.DEPLOYED_AT)) ||
		toIsoDate(readString(cfVersion?.timestamp)) ||
		toIsoDate(readString(buildMeta.deployedAt)) ||
		DEFAULT_FALLBACK_LASTMOD;

	return {
		site,
		release_id: releaseId,
		commit_sha: commitSha,
		deployed_at: deployedAt,
	};
}

export function buildJsonLd(options: JsonLdOptions): Record<string, unknown> {
	const site = normalizeSiteOrigin(options.siteUrl);
	const siteTitle = options.siteTitle ?? SITE_TITLE;
	const authorName = options.authorName ?? "Nicholas Romero";
	const canonicalUrl = options.canonicalUrl;
	const normalizedPath = canonicalizePath(options.pathname);
	const author = {
		"@type": "Person",
		name: authorName,
		url: `${site}/`,
	};

	if (normalizedPath === "/") {
		return {
			"@context": "https://schema.org",
			"@type": "WebSite",
			name: siteTitle,
			url: `${site}/`,
			description: options.description,
			author,
		};
	}

	if (options.type === "article") {
		return {
			"@context": "https://schema.org",
			"@type": "Article",
			headline: options.title,
			description: options.description,
			url: canonicalUrl,
			mainEntityOfPage: {
				"@type": "WebPage",
				"@id": canonicalUrl,
			},
			...(options.imageUrl ? { image: options.imageUrl } : {}),
			...(options.publishedTime ? { datePublished: options.publishedTime } : {}),
			...(options.modifiedTime ? { dateModified: options.modifiedTime } : {}),
			author,
			publisher: author,
		};
	}

	return {
		"@context": "https://schema.org",
		"@type": "WebPage",
		name: options.title,
		description: options.description,
		url: canonicalUrl,
		isPartOf: {
			"@type": "WebSite",
			name: siteTitle,
			url: `${site}/`,
		},
	};
}

export function serializeJsonLd(payload: Record<string, unknown>): string {
	return JSON.stringify(payload).replaceAll("<", "\\u003c");
}
